"""Conflict-free multi-bay EV charging slot scheduler using Pandas for utilization stats."""

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Optional

import pandas as pd

from app.schemas.charger import Charger, ConnectorInfo
from app.schemas.schedule import (
    ChargingJob,
    ScheduledSession,
    ScheduleRequest,
    ScheduleResponse,
    StationUtilization,
    UnscheduledJob,
)
from app.services.duration_model import compute_effective_power_kw, estimate_charge_duration
from app.services.normalizer import filter_compatible_connectors


@dataclass
class _BookedInterval:
    start: datetime
    end_with_buffer: datetime


def _find_earliest_slot_start(
    intervals: list[_BookedInterval],
    earliest_start: datetime,
    duration: timedelta,
    latest_end: datetime,
    buffer: timedelta,
) -> Optional[datetime]:
    """
    Find the earliest start >= earliest_start where [start, start + duration + buffer)
    does not overlap any existing interval and start + duration <= latest_end.
    """
    candidate = earliest_start
    ordered = sorted(intervals, key=lambda iv: iv.start)
    for iv in ordered:
        if candidate + duration + buffer <= iv.start:
            break
        if candidate < iv.end_with_buffer:
            candidate = iv.end_with_buffer

    if candidate + duration <= latest_end:
        return candidate
    return None


def _pick_best_connector(
    connectors: list[ConnectorInfo],
    max_dc_power_kw: float,
    max_ac_power_kw: float,
) -> ConnectorInfo:
    return max(
        connectors,
        key=lambda c: compute_effective_power_kw(c, max_dc_power_kw, max_ac_power_kw),
    )


def _compute_peak_concurrency(group_df: pd.DataFrame) -> int:
    events: list[tuple[datetime, int]] = []
    for row in group_df.itertuples(index=False):
        events.append((row.start_time, 1))
        events.append((row.end_time, -1))
    # Process end events (-1) before start events (+1) at identical timestamps
    events.sort(key=lambda ev: (ev[0], ev[1]))
    current = 0
    peak = 0
    for _, delta in events:
        current += delta
        peak = max(peak, current)
    return peak


def _build_utilization_summary(sessions: list[ScheduledSession]) -> list[StationUtilization]:
    if not sessions:
        return []

    df = pd.DataFrame([s.model_dump() for s in sessions])
    summaries: list[StationUtilization] = []
    for station_id, grp in df.groupby("station_id", sort=True):
        summaries.append(
            StationUtilization(
                station_id=str(station_id),
                station_name=str(grp["station_name"].iloc[0]),
                sessions_count=int(len(grp)),
                total_kwh_scheduled=round(float(grp["energy_delivered_kwh"].sum()), 2),
                total_busy_minutes=round(float(grp["duration_min"].sum()), 1),
                peak_concurrent_connectors=_compute_peak_concurrency(grp),
            )
        )
    return summaries


def build_charging_schedule(
    request: ScheduleRequest,
    station_lookup: dict[str, Charger],
) -> ScheduleResponse:
    """
    Assign charging jobs to compatible station bays without overlapping time intervals.

    Jobs are ordered by (priority ASC, latest_departure_time ASC, arrival_time ASC).
    """
    buffer = timedelta(minutes=request.turnaround_buffer_min)
    # Key: (station_id, connector_type, slot_index) -> list of booked intervals
    bay_calendar: dict[tuple[str, str, int], list[_BookedInterval]] = {}

    sorted_jobs = sorted(
        request.jobs,
        key=lambda j: (j.priority, j.latest_departure_time, j.arrival_time),
    )

    scheduled: list[ScheduledSession] = []
    unscheduled: list[UnscheduledJob] = []
    conflict_notes: list[str] = []
    warnings: list[str] = []
    conflicts_prevented = 0

    for job in sorted_jobs:
        if job.latest_departure_time <= job.arrival_time:
            unscheduled.append(
                UnscheduledJob(
                    job_id=job.job_id,
                    vehicle_id=job.vehicle_id,
                    reason="invalid_time_window",
                    detail="latest_departure_time must be after arrival_time.",
                )
            )
            continue

        candidates = (
            job.candidate_station_ids
            if request.allow_backup_reassignment
            else job.candidate_station_ids[:1]
        )

        best_choice: Optional[dict] = None
        saw_compatible_station = False
        saw_long_enough_window = False
        primary_station_id = job.candidate_station_ids[0]

        for rank_idx, station_id in enumerate(candidates):
            charger = station_lookup.get(station_id)
            if charger is None:
                continue
            if charger.operational_status in {"decommissioned", "temporarily_unavailable"}:
                continue

            compat = filter_compatible_connectors(charger, job.supported_connectors)
            if not compat:
                continue

            saw_compatible_station = True
            best_conn = _pick_best_connector(compat, job.max_dc_power_kw, job.max_ac_power_kw)
            estimate = estimate_charge_duration(
                battery_capacity_kwh=job.battery_capacity_kwh,
                current_soc_pct=job.current_soc_pct,
                target_soc_pct=job.target_soc_pct,
                connector=best_conn,
                max_dc_power_kw=job.max_dc_power_kw,
                max_ac_power_kw=job.max_ac_power_kw,
                energy_required_kwh=job.energy_needed_kwh,
                charger_efficiency=request.charger_efficiency,
            )

            duration = timedelta(minutes=estimate.estimated_duration_min)
            if job.arrival_time + duration <= job.latest_departure_time:
                saw_long_enough_window = True
            else:
                continue

            bay_count = max(1, best_conn.quantity)
            for slot_idx in range(bay_count):
                key = (charger.id, best_conn.type, slot_idx)
                intervals = bay_calendar.get(key, [])
                start_time = _find_earliest_slot_start(
                    intervals=intervals,
                    earliest_start=job.arrival_time,
                    duration=duration,
                    latest_end=job.latest_departure_time,
                    buffer=buffer,
                )
                if start_time is None:
                    continue

                end_time = start_time + duration
                delay_min = (start_time - job.arrival_time).total_seconds() / 60.0
                used_backup = rank_idx > 0
                choice_rank = (1 if used_backup else 0, end_time, delay_min, slot_idx)

                if best_choice is None or choice_rank < best_choice["rank"]:
                    best_choice = {
                        "rank": choice_rank,
                        "key": key,
                        "charger": charger,
                        "connector": best_conn,
                        "slot_idx": slot_idx,
                        "start_time": start_time,
                        "end_time": end_time,
                        "delay_min": delay_min,
                        "used_backup": used_backup,
                        "estimate": estimate,
                    }

        if best_choice is None:
            if not saw_compatible_station:
                reason = "no_compatible_station"
                detail = "No operational station with a matching connector was found."
            elif not saw_long_enough_window:
                reason = "window_too_short"
                detail = "Charging duration exceeds the arrival-to-departure window."
            else:
                reason = "all_slots_occupied"
                detail = "All compatible bays were occupied before latest_departure_time."
            unscheduled.append(
                UnscheduledJob(
                    job_id=job.job_id,
                    vehicle_id=job.vehicle_id,
                    reason=reason,
                    detail=detail,
                )
            )
            continue

        # Commit interval to bay calendar
        key = best_choice["key"]
        bay_calendar.setdefault(key, []).append(
            _BookedInterval(
                start=best_choice["start_time"],
                end_with_buffer=best_choice["end_time"] + buffer,
            )
        )

        if best_choice["delay_min"] > 0.01 or best_choice["used_backup"]:
            conflicts_prevented += 1
            if best_choice["used_backup"]:
                conflict_notes.append(
                    f"Job {job.job_id} ({job.vehicle_id}) shifted from {primary_station_id} "
                    f"to backup {best_choice['charger'].id}."
                )
            else:
                conflict_notes.append(
                    f"Job {job.job_id} ({job.vehicle_id}) delayed by "
                    f"{best_choice['delay_min']:.1f} min at {best_choice['charger'].id} "
                    f"to avoid bay overlap."
                )

        est = best_choice["estimate"]
        scheduled.append(
            ScheduledSession(
                job_id=job.job_id,
                vehicle_id=job.vehicle_id,
                route_id=job.route_id,
                station_id=best_choice["charger"].id,
                station_name=best_choice["charger"].name,
                connector_type=best_choice["connector"].type,
                slot_index=best_choice["slot_idx"],
                start_time=best_choice["start_time"],
                end_time=best_choice["end_time"],
                duration_min=est.estimated_duration_min,
                energy_delivered_kwh=est.energy_to_deliver_kwh,
                estimated_end_soc_pct=est.estimated_end_soc_pct,
                effective_power_kw=est.effective_power_kw,
                was_delayed_min=round(best_choice["delay_min"], 1),
                used_backup_station=best_choice["used_backup"],
                availability_source=best_choice["charger"].availability_source,
            )
        )

    if any(s.availability_source != "ocpi_live" for s in scheduled):
        warnings.append(
            "Some scheduled stations rely on static OCM listings rather than live OCPI availability."
        )

    return ScheduleResponse(
        scheduled_sessions=scheduled,
        unscheduled_jobs=unscheduled,
        conflicts_prevented=conflicts_prevented,
        conflict_notes=conflict_notes,
        station_utilization=_build_utilization_summary(scheduled),
        warnings=warnings,
    )
