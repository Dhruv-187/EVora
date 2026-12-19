"""Primary charging station outage simulation and dynamic fleet replanning."""

from datetime import datetime, timedelta, timezone

from app.schemas.fleet import (
    AffectedAssignmentImpact,
    FleetAssignment,
    FleetReplanRequest,
    FleetReplanResponse,
    FleetVehicle,
    ReplannedAssignment,
    ResilienceSimulateRequest,
    ResilienceSimulateResponse,
    UnresolvedAssignment,
)
from app.schemas.schedule import ChargingJob, ScheduleRequest
from app.services.geocoder import geocoder
from app.services.ocm_client import ocm_client
from app.services.reliability import evaluate_candidate_routes
from app.services.scheduler import build_charging_schedule


async def simulate_outage(payload: ResilienceSimulateRequest) -> ResilienceSimulateResponse:
    """Assess which active fleet assignments are affected when charging stations go offline."""
    failed = set(payload.failed_station_ids)
    vehicle_map: dict[str, FleetVehicle] = {v.vehicle_id: v for v in payload.vehicles}

    affected: list[AffectedAssignmentImpact] = []
    unaffected_count = 0
    rerouted_count = 0
    stranded_count = 0

    for a in payload.assignments:
        if not a.primary_station_id or a.primary_station_id not in failed:
            unaffected_count += 1
            continue

        vehicle = vehicle_map.get(a.vehicle_id)
        if vehicle is None:
            stranded_count += 1
            affected.append(
                AffectedAssignmentImpact(
                    order_id=a.order_id,
                    vehicle_id=a.vehicle_id,
                    old_station_id=a.primary_station_id,
                    backup_reachable=False,
                    impact_status="stranded",
                    explanation="Vehicle specification missing; cannot evaluate backup charger.",
                )
            )
            continue

        orig, _ = await geocoder.resolve(a.origin)
        dest, _ = await geocoder.resolve(a.destination)
        evals, _, _, _ = await evaluate_candidate_routes(
            vehicle=vehicle,
            origin=orig,
            destination=dest,
            payload_kg=a.payload_kg,
            deadline_min=a.deadline_min,
            profile=payload.profile,
            corridor_km=payload.corridor_km,
            exclude_station_ids=payload.failed_station_ids,
        )

        feasible_with_backup = [
            e for e in evals if e.is_battery_feasible and e.primary_charger_id is not None
        ]
        if feasible_with_backup:
            best = feasible_with_backup[0]
            rerouted_count += 1
            drop = round(max(0.0, a.resilience_score - best.resilience_score), 2)
            affected.append(
                AffectedAssignmentImpact(
                    order_id=a.order_id,
                    vehicle_id=a.vehicle_id,
                    old_station_id=a.primary_station_id,
                    backup_reachable=True,
                    recommended_backup_id=best.primary_charger_id,
                    extra_detour_km=best.extra_detour_km,
                    extra_duration_min=best.extra_detour_min,
                    resilience_drop=drop,
                    impact_status="rerouted_to_backup",
                    explanation=(
                        f"Primary station {a.primary_station_id} failed; "
                        f"backup {best.primary_charger_id} is reachable (+{best.extra_detour_km:.1f} km detour)."
                    ),
                )
            )
        else:
            stranded_count += 1
            affected.append(
                AffectedAssignmentImpact(
                    order_id=a.order_id,
                    vehicle_id=a.vehicle_id,
                    old_station_id=a.primary_station_id,
                    backup_reachable=False,
                    resilience_drop=round(a.resilience_score, 2),
                    impact_status="stranded",
                    explanation=(
                        f"Primary station {a.primary_station_id} failed and no compatible "
                        f"operational backup charger was found within {payload.corridor_km:.1f} km."
                    ),
                )
            )

    summary = (
        f"Outage of {len(payload.failed_station_ids)} station(s): "
        f"{unaffected_count} unaffected, {rerouted_count} reroutable to backup, "
        f"{stranded_count} stranded."
    )
    return ResilienceSimulateResponse(
        failed_station_ids=payload.failed_station_ids,
        affected_assignments=affected,
        unaffected_count=unaffected_count,
        rerouted_count=rerouted_count,
        stranded_count=stranded_count,
        summary_explanation=summary,
    )


async def replan_fleet_after_outage(payload: FleetReplanRequest) -> FleetReplanResponse:
    """Dynamically replan only the assignments affected by failed charging stations."""
    failed = set(payload.failed_station_ids)
    vehicle_map: dict[str, FleetVehicle] = {v.vehicle_id: v for v in payload.vehicles}
    warnings: list[str] = []
    energy_source = "mathematical_fallback"

    replanned: list[ReplannedAssignment] = []
    unresolved: list[UnresolvedAssignment] = []
    charging_jobs: list[ChargingJob] = []
    needed_station_ids: list[str] = []
    now_utc = datetime.now(timezone.utc).replace(second=0, microsecond=0)

    for a in payload.assignments:
        affected = a.primary_station_id in failed if a.primary_station_id else False
        if not affected:
            clean_backups = [sid for sid in a.backup_station_ids if sid not in failed]
            kept = a.model_copy(update={"backup_station_ids": clean_backups})
            replanned.append(
                ReplannedAssignment(
                    assignment=kept,
                    was_replanned=False,
                    previous_station_id=a.primary_station_id,
                    new_station_id=a.primary_station_id,
                    resilience_delta=0.0,
                    replan_explanation="Primary station unaffected by outage; original plan retained.",
                )
            )
            active = kept
        else:
            vehicle = vehicle_map.get(a.vehicle_id)
            if vehicle is None:
                unresolved.append(
                    UnresolvedAssignment(
                        order_id=a.order_id,
                        vehicle_id=a.vehicle_id,
                        reason="Vehicle spec missing from replan request.",
                    )
                )
                continue

            orig, w1 = await geocoder.resolve(a.origin)
            dest, w2 = await geocoder.resolve(a.destination)
            warnings.extend(w1)
            warnings.extend(w2)

            evals, _, src, ev_warns = await evaluate_candidate_routes(
                vehicle=vehicle,
                origin=orig,
                destination=dest,
                payload_kg=a.payload_kg,
                deadline_min=a.deadline_min,
                traffic_factor=payload.traffic_factor,
                profile=payload.profile,
                corridor_km=payload.corridor_km,
                exclude_station_ids=payload.failed_station_ids,
            )
            energy_source = src
            warnings.extend(ev_warns)

            feasible = [
                e for e in evals if e.is_battery_feasible and e.primary_charger_id is not None
            ]
            if not feasible:
                unresolved.append(
                    UnresolvedAssignment(
                        order_id=a.order_id,
                        vehicle_id=a.vehicle_id,
                        reason=(
                            f"No reachable operational backup charger after outage of "
                            f"{a.primary_station_id}."
                        ),
                    )
                )
                continue

            best = feasible[0]
            delta = round(best.resilience_score - a.resilience_score, 2)
            updated = FleetAssignment(
                order_id=a.order_id,
                vehicle_id=a.vehicle_id,
                route_id=best.route_id,
                origin=a.origin,
                destination=a.destination,
                payload_kg=a.payload_kg,
                deadline_min=a.deadline_min,
                route_geometry=best.geometry,
                distance_km=best.distance_km,
                duration_min=best.duration_min,
                estimated_energy_kwh=best.estimated_energy_kwh,
                predicted_arrival_soc_pct=best.arrival_soc_without_charge_pct,
                needs_mandatory_charging=best.needs_mandatory_charging,
                needs_preventive_charging=best.needs_preventive_charging,
                primary_station_id=best.primary_charger_id,
                backup_station_ids=best.reachable_backup_ids,
                extra_detour_km=best.extra_detour_km,
                extra_detour_min=best.extra_detour_min,
                estimated_charge_duration_min=best.estimated_charge_duration_min,
                total_trip_duration_min=best.total_trip_duration_min,
                resilience_score=best.resilience_score,
                selection_explanation=best.explanation,
            )
            replanned.append(
                ReplannedAssignment(
                    assignment=updated,
                    was_replanned=True,
                    previous_station_id=a.primary_station_id,
                    new_station_id=best.primary_charger_id,
                    resilience_delta=delta,
                    replan_explanation=(
                        f"Replanned from failed station {a.primary_station_id} to "
                        f"{best.primary_charger_id} on {best.route_id} "
                        f"(resilience delta {delta:+.1f})."
                    ),
                )
            )
            active = updated

        vehicle = vehicle_map.get(active.vehicle_id)
        if (
            vehicle is not None
            and active.primary_station_id is not None
            and (active.needs_mandatory_charging or active.needs_preventive_charging)
        ):
            cand_ids = [active.primary_station_id, *active.backup_station_ids]
            needed_station_ids.extend(cand_ids)
            charging_jobs.append(
                ChargingJob(
                    job_id=f"replan-{active.order_id}-{active.vehicle_id}",
                    vehicle_id=active.vehicle_id,
                    route_id=active.route_id,
                    arrival_time=now_utc,
                    latest_departure_time=now_utc
                    + timedelta(minutes=max(120, int(active.estimated_charge_duration_min) + 60)),
                    current_soc_pct=vehicle.current_soc_pct,
                    target_soc_pct=vehicle.target_charge_soc_pct,
                    battery_capacity_kwh=vehicle.battery_capacity_kwh,
                    max_dc_power_kw=vehicle.max_dc_power_kw,
                    max_ac_power_kw=vehicle.max_ac_power_kw,
                    supported_connectors=vehicle.supported_connectors,
                    priority=1,
                    candidate_station_ids=cand_ids,
                )
            )

    updated_schedule = None
    if charging_jobs:
        lookup = ocm_client.get_cached_stations_by_ids(list(dict.fromkeys(needed_station_ids)))
        updated_schedule = build_charging_schedule(
            ScheduleRequest(
                jobs=charging_jobs,
                turnaround_buffer_min=payload.turnaround_buffer_min,
            ),
            lookup,
        )
        warnings.extend(updated_schedule.warnings)

    return FleetReplanResponse(
        failed_station_ids=payload.failed_station_ids,
        energy_source=energy_source,
        replanned_assignments=replanned,
        unresolved_assignments=unresolved,
        updated_charging_schedule=updated_schedule,
        warnings=list(dict.fromkeys(warnings)),
    )
