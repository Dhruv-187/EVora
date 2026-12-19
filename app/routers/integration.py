from datetime import timedelta

from fastapi import APIRouter, HTTPException

from app.schemas.charger import Charger
from app.schemas.integration import (
    IntegratedRoutePlan,
    PlanWithChargingRequest,
    PlanWithChargingResponse,
)
from app.schemas.route_match import AlongRouteRequest
from app.schemas.routes import LocationInput, ResolvedLocation
from app.schemas.schedule import ChargingJob, ScheduleRequest
from app.services.geocoder import GeocoderError, geocoder
from app.services.ors_client import ors_client
from app.services.route_charging import analyze_route_chargers
from app.services.route_graph import compute_tsp_stop_order
from app.services.scheduler import build_charging_schedule

router = APIRouter(prefix="/routes", tags=["Integrated (Member 1 + Member 2)"])


async def _resolve_or_400(loc: LocationInput) -> tuple[ResolvedLocation, list[str]]:
    try:
        return await geocoder.resolve(loc)
    except GeocoderError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/plan-with-charging", response_model=PlanWithChargingResponse)
async def plan_with_charging(payload: PlanWithChargingRequest) -> PlanWithChargingResponse:
    """
    End-to-end Member 1 + Member 2 workflow:
    1. Geocode origin/destination/waypoints and fetch candidate routes (Member 1).
    2. Match compatible stations, compute durations & rank primary/backups per route (Member 2).
    3. Optionally attach road detours for primary/backup stations (Member 1).
    4. Optionally produce a conflict-free charging schedule for the recommended route (Member 2).
    """
    warnings: list[str] = []

    origin, w_orig = await _resolve_or_400(payload.origin)
    destination, w_dest = await _resolve_or_400(payload.destination)
    warnings.extend(w_orig)
    warnings.extend(w_dest)

    waypoints: list[ResolvedLocation] = []
    for wp in payload.waypoints:
        resolved_wp, w_wp = await _resolve_or_400(wp)
        waypoints.append(resolved_wp)
        warnings.extend(w_wp)

    all_stops = [origin, *waypoints, destination]
    ordered_indices: list[int] = list(range(len(waypoints)))
    if payload.optimize_waypoint_order and len(waypoints) >= 2:
        dist_m, dur_m, _, mat_warns = await ors_client.get_matrix(
            coords=[[s.lon, s.lat] for s in all_stops],
            profile=payload.profile,
        )
        warnings.extend(mat_warns)
        tsp = compute_tsp_stop_order(all_stops, dist_m, dur_m, fixed_end=True)
        if tsp is not None:
            all_stops = [all_stops[i] for i in tsp.order_indices]
            ordered_indices = [i - 1 for i in tsp.order_indices[1:-1]]

    routes, route_source, dir_warns = await ors_client.get_directions(
        coords=[[s.lon, s.lat] for s in all_stops],
        profile=payload.profile,
        max_alternatives=payload.max_alternatives,
    )
    warnings.extend(dir_warns)

    plans: list[IntegratedRoutePlan] = []
    for r in routes:
        if waypoints:
            r.waypoint_order = ordered_indices

        along_req = AlongRouteRequest(
            route_id=r.route_id,
            geometry=r.geometry,
            corridor_km=payload.corridor_km,
            vehicle=payload.vehicle,
            energy_required_kwh=payload.energy_required_kwh,
            max_backups_per_primary=payload.max_backups_per_primary,
            charger_efficiency=payload.charger_efficiency,
            operational_only=payload.operational_only,
            min_power_kw=payload.min_power_kw,
            include_road_detours=payload.include_road_detours,
            profile=payload.profile,
        )
        charging_res = await analyze_route_chargers(
            along_req,
            origin_resolved=origin,
            destination_resolved=destination,
        )
        warnings.extend(charging_res.warnings)

        primary = charging_res.primary_station
        detour_extra = primary.road_detour.extra_duration_min if (primary and primary.road_detour) else 0.0
        charge_min = primary.estimated_charge_duration_min if primary else 0.0
        total_min = round(r.duration_min + detour_extra + charge_min, 1)

        plans.append(
            IntegratedRoutePlan(
                route=r,
                charging=charging_res,
                estimated_total_duration_min=total_min,
                has_compatible_charger=(primary is not None),
                has_backup_charger=(len(charging_res.backup_stations) > 0),
            )
        )

    # Prefer routes with a compatible charger (and backup), then lowest total trip duration
    best_plan = min(
        plans,
        key=lambda p: (
            0 if p.has_compatible_charger else 1,
            0 if p.has_backup_charger else 1,
            p.estimated_total_duration_min,
        ),
    )

    proposed_schedule = None
    if payload.include_schedule:
        if best_plan.has_compatible_charger and best_plan.charging.primary_station is not None:
            primary = best_plan.charging.primary_station
            backups = best_plan.charging.backup_stations
            candidate_ranked = [primary, *backups]
            catalog: list[Charger] = [item.charger for item in candidate_ranked]
            lookup: dict[str, Charger] = {ch.id: ch for ch in catalog}

            if payload.arrival_time is not None and payload.latest_departure_time is not None:
                arr = payload.arrival_time
                dep = payload.latest_departure_time
            else:
                from datetime import datetime, timezone

                arr = datetime.now(timezone.utc).replace(second=0, microsecond=0)
                dep = arr + timedelta(
                    minutes=max(120, int(primary.estimated_charge_duration_min) + 60)
                )
                warnings.append(
                    "arrival_time/latest_departure_time not provided; generated a default 2h+ scheduling window."
                )

            sched_req = ScheduleRequest(
                jobs=[
                    ChargingJob(
                        job_id=f"job-{payload.vehicle.vehicle_id}",
                        vehicle_id=payload.vehicle.vehicle_id,
                        route_id=best_plan.route.route_id,
                        arrival_time=arr,
                        latest_departure_time=dep,
                        current_soc_pct=payload.vehicle.current_soc_pct,
                        target_soc_pct=payload.vehicle.target_soc_pct,
                        battery_capacity_kwh=payload.vehicle.battery_capacity_kwh,
                        max_dc_power_kw=payload.vehicle.max_dc_power_kw,
                        max_ac_power_kw=payload.vehicle.max_ac_power_kw,
                        supported_connectors=payload.vehicle.supported_connectors,
                        energy_needed_kwh=payload.energy_required_kwh,
                        priority=1,
                        candidate_station_ids=[c.id for c in catalog],
                    )
                ],
                station_catalog=catalog,
                turnaround_buffer_min=payload.turnaround_buffer_min,
                charger_efficiency=payload.charger_efficiency,
            )
            proposed_schedule = build_charging_schedule(sched_req, lookup)
            warnings.extend(proposed_schedule.warnings)
        else:
            warnings.append(
                "include_schedule=true was requested, but no compatible charger was found on any candidate route."
            )

    return PlanWithChargingResponse(
        origin_resolved=origin,
        destination_resolved=destination,
        waypoints_resolved=waypoints,
        profile=payload.profile,
        route_data_source=route_source,
        recommended_route_id=best_plan.route.route_id,
        plans=plans,
        proposed_schedule=proposed_schedule,
        warnings=list(dict.fromkeys(warnings)),
    )
