"""Route reliability and resilience scoring combining Members 1, 2, and energy fallback."""

from typing import Optional

from app.schemas.fleet import (
    EnergySource,
    FleetVehicle,
    ResilienceBreakdown,
    RouteReliabilityEvaluation,
)
from app.schemas.route_match import AlongRouteRequest, VehicleSpec
from app.schemas.routes import ResolvedLocation, RouteProfile
from app.services.energy_adapter import get_energy_estimator
from app.services.feasibility import evaluate_battery_feasibility
from app.services.ors_client import ors_client
from app.services.route_charging import analyze_route_chargers


def _score_resilience(
    *,
    arrival_soc_pct: float,
    reserve_soc_pct: float,
    backup_count: int,
    primary_present: bool,
    extra_detour_km: float,
    total_trip_min: float,
    deadline_min: Optional[float],
    primary_operational: bool,
    primary_live_verified: bool,
) -> tuple[float, ResilienceBreakdown]:
    # 1. Battery margin (30 pts): 0 at or below 0%, full 30 when >= 25% above reserve
    soc_margin = arrival_soc_pct - reserve_soc_pct
    battery_pts = 30.0 * max(0.0, min((soc_margin + 10.0) / 35.0, 1.0))

    # 2. Backup diversity (25 pts)
    if not primary_present:
        backup_pts = 0.0
    elif backup_count >= 2:
        backup_pts = 25.0
    elif backup_count == 1:
        backup_pts = 16.0
    else:
        backup_pts = 6.0

    # 3. Detour efficiency (20 pts): full 20 at 0 km detour, linear decay to 0 at 15 km
    detour_pts = 20.0 * max(0.0, 1.0 - (extra_detour_km / 15.0))

    # 4. Deadline buffer (15 pts)
    if deadline_min is None:
        deadline_pts = 12.0
    elif total_trip_min <= deadline_min:
        slack_ratio = min((deadline_min - total_trip_min) / max(deadline_min, 1.0), 0.5) / 0.5
        deadline_pts = 8.0 + 7.0 * slack_ratio
    else:
        deadline_pts = 0.0

    # 5. Station operational confidence (10 pts)
    if not primary_present:
        op_pts = 0.0
    elif primary_live_verified:
        op_pts = 10.0
    elif primary_operational:
        op_pts = 7.5
    else:
        op_pts = 2.0

    breakdown = ResilienceBreakdown(
        battery_margin=round(battery_pts, 2),
        backup_diversity=round(backup_pts, 2),
        detour_efficiency=round(detour_pts, 2),
        deadline_buffer=round(deadline_pts, 2),
        operational_confidence=round(op_pts, 2),
    )
    total = round(
        min(
            100.0,
            battery_pts + backup_pts + detour_pts + deadline_pts + op_pts,
        ),
        2,
    )
    return total, breakdown


async def evaluate_candidate_routes(
    *,
    vehicle: FleetVehicle,
    origin: ResolvedLocation,
    destination: ResolvedLocation,
    payload_kg: float = 0.0,
    deadline_min: Optional[float] = None,
    traffic_factor: float = 1.0,
    profile: RouteProfile = "driving-car",
    max_alternatives: int = 3,
    corridor_km: float = 5.0,
    exclude_station_ids: Optional[list[str]] = None,
) -> tuple[list[RouteReliabilityEvaluation], Optional[str], EnergySource, list[str]]:
    """Evaluate all candidate routes for one vehicle-order pair."""
    excluded = set(exclude_station_ids or [])
    estimator = get_energy_estimator()
    warnings: list[str] = []

    routes, _, dir_warns = await ors_client.get_directions(
        coords=[[origin.lon, origin.lat], [destination.lon, destination.lat]],
        profile=profile,
        max_alternatives=max_alternatives,
    )
    warnings.extend(dir_warns)

    v_spec = VehicleSpec(
        vehicle_id=vehicle.vehicle_id,
        battery_capacity_kwh=vehicle.battery_capacity_kwh,
        max_dc_power_kw=vehicle.max_dc_power_kw,
        max_ac_power_kw=vehicle.max_ac_power_kw,
        supported_connectors=vehicle.supported_connectors,
        current_soc_pct=vehicle.current_soc_pct,
        target_soc_pct=vehicle.target_charge_soc_pct,
    )

    evaluations: list[RouteReliabilityEvaluation] = []
    for route in routes:
        energy_est = estimator.estimate_kwh(
            vehicle=vehicle,
            distance_km=route.distance_km,
            payload_kg=payload_kg,
            traffic_factor=traffic_factor,
        )

        along_res = await analyze_route_chargers(
            AlongRouteRequest(
                route_id=route.route_id,
                geometry=route.geometry,
                corridor_km=corridor_km,
                vehicle=v_spec,
                max_backups_per_primary=3,
                include_road_detours=True,
                profile=profile,
            ),
            origin_resolved=origin,
            destination_resolved=destination,
        )
        warnings.extend(along_res.warnings)

        # Exclude stations marked offline/failed during outage simulation or replanning
        available_candidates = [
            item
            for item in ([along_res.primary_station] if along_res.primary_station else [])
            + list(along_res.backup_stations)
            + list(along_res.stations)
            if item.charger.id not in excluded
        ]
        # Deduplicate while preserving order
        seen: set[str] = set()
        unique_candidates = []
        for item in available_candidates:
            if item.charger.id not in seen:
                seen.add(item.charger.id)
                unique_candidates.append(item)

        primary = unique_candidates[0] if unique_candidates else None
        backups = unique_candidates[1:3] if len(unique_candidates) > 1 else []

        feas = evaluate_battery_feasibility(
            vehicle=vehicle,
            energy_kwh=energy_est.energy_kwh,
            has_reachable_charger=(primary is not None),
        )

        extra_detour_km = 0.0
        extra_detour_min = 0.0
        charge_min = 0.0
        if primary is not None:
            if primary.road_detour is not None:
                extra_detour_km = primary.road_detour.extra_distance_km
                extra_detour_min = primary.road_detour.extra_duration_min
            if feas.needs_mandatory_charging or feas.needs_preventive_charging:
                charge_min = primary.estimated_charge_duration_min

        total_trip_min = round(route.duration_min + extra_detour_min + charge_min, 1)
        is_deadline_feasible = (
            True if deadline_min is None else total_trip_min <= deadline_min
        )

        score, breakdown = _score_resilience(
            arrival_soc_pct=feas.arrival_soc_without_charge_pct,
            reserve_soc_pct=vehicle.min_reserve_soc_pct,
            backup_count=len(backups),
            primary_present=(primary is not None),
            extra_detour_km=extra_detour_km,
            total_trip_min=total_trip_min,
            deadline_min=deadline_min,
            primary_operational=(
                primary is not None and primary.charger.operational_status == "operational"
            ),
            primary_live_verified=(primary is not None and primary.is_live_verified),
        )

        parts = [
            f"Estimated {energy_est.energy_kwh:.1f} kWh over {route.distance_km:.1f} km",
            f"arrival SOC {feas.arrival_soc_without_charge_pct:.1f}%",
        ]
        if primary is not None:
            parts.append(
                f"primary charger {primary.charger.id} (+{extra_detour_km:.1f} km detour) "
                f"with {len(backups)} backup(s)"
            )
        else:
            parts.append("no compatible operational charger found along corridor")
        if feas.needs_mandatory_charging:
            parts.append("mandatory charging stop required")
        elif feas.needs_preventive_charging:
            parts.append("preventive charging recommended")
        if not is_deadline_feasible:
            parts.append(f"exceeds deadline ({total_trip_min:.1f} > {deadline_min:.1f} min)")

        evaluations.append(
            RouteReliabilityEvaluation(
                route_id=route.route_id,
                distance_km=route.distance_km,
                duration_min=route.duration_min,
                estimated_energy_kwh=energy_est.energy_kwh,
                arrival_soc_without_charge_pct=feas.arrival_soc_without_charge_pct,
                is_battery_feasible=feas.is_battery_feasible,
                is_deadline_feasible=is_deadline_feasible,
                needs_mandatory_charging=feas.needs_mandatory_charging,
                needs_preventive_charging=feas.needs_preventive_charging,
                preventive_charge_reason=feas.preventive_charge_reason,
                primary_charger_id=primary.charger.id if primary else None,
                reachable_backup_ids=[b.charger.id for b in backups],
                extra_detour_km=extra_detour_km,
                extra_detour_min=extra_detour_min,
                estimated_charge_duration_min=charge_min,
                total_trip_duration_min=total_trip_min,
                resilience_score=score,
                score_breakdown=breakdown,
                geometry=route.geometry,
                explanation="; ".join(parts) + ".",
            )
        )

    # Sort best feasible routes first
    evaluations.sort(
        key=lambda e: (
            0 if e.is_battery_feasible else 1,
            0 if e.is_deadline_feasible else 1,
            -e.resilience_score,
            e.total_trip_duration_min,
        )
    )
    recommended_id = evaluations[0].route_id if evaluations else None

    if estimator.source == "mathematical_fallback":
        warnings.append(
            "Energy predictions use mathematical_fallback until Member 3's ML endpoint is integrated."
        )

    return evaluations, recommended_id, estimator.source, list(dict.fromkeys(warnings))
