"""Fleet vehicle-to-order optimizer using OR-Tools CP-SAT with clean greedy fallback."""

from datetime import datetime, timedelta, timezone
from typing import Optional

from app.schemas.fleet import (
    DeliveryOrder,
    FleetAssignment,
    FleetOptimizeRequest,
    FleetOptimizeResponse,
    FleetSummary,
    FleetVehicle,
    RouteReliabilityEvaluation,
    SolverStatus,
    UnassignedOrder,
)
from app.schemas.routes import ResolvedLocation
from app.schemas.schedule import ChargingJob, ScheduleRequest
from app.services.geocoder import geocoder
from app.services.ocm_client import ocm_client
from app.services.reliability import evaluate_candidate_routes
from app.services.scheduler import build_charging_schedule


def _pair_utility(order: DeliveryOrder, ev: RouteReliabilityEvaluation) -> float:
    """Higher score = better assignment (prioritizes high-priority orders and resilience)."""
    priority_bonus = (6 - order.priority) * 40.0
    resilience_pts = ev.resilience_score
    energy_penalty = ev.estimated_energy_kwh * 0.4
    detour_penalty = ev.extra_detour_km * 0.8
    return priority_bonus + resilience_pts - energy_penalty - detour_penalty


def _solve_assignment(
    num_vehicles: int,
    num_orders: int,
    candidates: dict[tuple[int, int], float],
    max_orders_per_vehicle: int,
) -> tuple[list[tuple[int, int]], SolverStatus]:
    """
    Solve max-utility assignment using OR-Tools CP-SAT when installed.
    Falls back cleanly to deterministic greedy selection if OR-Tools is unavailable.
    """
    if not candidates:
        return [], "OPTIMAL"

    try:
        from ortools.sat.python import cp_model  # type: ignore[import-not-found]

        model = cp_model.CpModel()
        x = {
            pair: model.NewBoolVar(f"x_{v}_{o}")
            for pair in candidates
            for v, o in [pair]
        }

        # Each order assigned to at most one vehicle
        for o in range(num_orders):
            vars_o = [x[(v, oo)] for (v, oo) in x if oo == o]
            if vars_o:
                model.Add(sum(vars_o) <= 1)

        # Each vehicle handles at most max_orders_per_vehicle in this dispatch wave
        for v in range(num_vehicles):
            vars_v = [x[(vv, o)] for (vv, o) in x if vv == v]
            if vars_v:
                model.Add(sum(vars_v) <= max_orders_per_vehicle)

        # Scale floats to integers for CP-SAT
        model.Maximize(sum(int(round(score * 100)) * var for (pair, var) in x.items() for score in [candidates[pair]]))

        solver = cp_model.CpSolver()
        solver.parameters.max_time_in_seconds = 5.0
        status_code = solver.Solve(model)
        if status_code in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            chosen = [pair for pair, var in x.items() if solver.Value(var) == 1]
            status: SolverStatus = "OPTIMAL" if status_code == cp_model.OPTIMAL else "FEASIBLE"
            return chosen, status
    except Exception:
        pass

    # Deterministic greedy fallback
    chosen_pairs: list[tuple[int, int]] = []
    used_orders: set[int] = set()
    vehicle_loads: dict[int, int] = {}

    for (v, o), _score in sorted(candidates.items(), key=lambda kv: kv[1], reverse=True):
        if o in used_orders:
            continue
        if vehicle_loads.get(v, 0) >= max_orders_per_vehicle:
            continue
        chosen_pairs.append((v, o))
        used_orders.add(o)
        vehicle_loads[v] = vehicle_loads.get(v, 0) + 1

    return chosen_pairs, "GREEDY_FALLBACK"


async def optimize_fleet(payload: FleetOptimizeRequest) -> FleetOptimizeResponse:
    """Assign delivery orders to optimal feasible EVs and generate a conflict-free charging schedule."""
    warnings: list[str] = []
    energy_source = "mathematical_fallback"

    # Pre-resolve order locations once
    resolved_orders: dict[int, tuple[ResolvedLocation, ResolvedLocation]] = {}
    for o_idx, order in enumerate(payload.orders):
        orig, w1 = await geocoder.resolve(order.origin)
        dest, w2 = await geocoder.resolve(order.destination)
        resolved_orders[o_idx] = (orig, dest)
        warnings.extend(w1)
        warnings.extend(w2)

    best_eval: dict[tuple[int, int], RouteReliabilityEvaluation] = {}
    utility_scores: dict[tuple[int, int], float] = {}
    order_failure_reasons: dict[int, list[str]] = {i: [] for i in range(len(payload.orders))}

    for o_idx, order in enumerate(payload.orders):
        orig, dest = resolved_orders[o_idx]
        for v_idx, vehicle in enumerate(payload.vehicles):
            if order.payload_kg > vehicle.max_payload_kg:
                order_failure_reasons[o_idx].append("payload_exceeded")
                continue

            evals, _, src, ev_warns = await evaluate_candidate_routes(
                vehicle=vehicle,
                origin=orig,
                destination=dest,
                payload_kg=order.payload_kg,
                deadline_min=order.deadline_min,
                traffic_factor=payload.traffic_factor,
                profile=payload.profile,
                max_alternatives=payload.max_alternatives,
                corridor_km=payload.corridor_km,
            )
            energy_source = src
            warnings.extend(ev_warns)

            feasible_evals = [
                e for e in evals if e.is_battery_feasible and e.is_deadline_feasible
            ]
            if not feasible_evals:
                if any(not e.is_battery_feasible for e in evals):
                    order_failure_reasons[o_idx].append("insufficient_battery")
                elif any(not e.is_deadline_feasible for e in evals):
                    order_failure_reasons[o_idx].append("deadline_infeasible")
                continue

            if not payload.allow_preventive_charging:
                non_prev = [e for e in feasible_evals if not e.needs_preventive_charging]
                if non_prev:
                    feasible_evals = non_prev

            top = feasible_evals[0]
            best_eval[(v_idx, o_idx)] = top
            utility_scores[(v_idx, o_idx)] = _pair_utility(order, top)

    chosen, solver_status = _solve_assignment(
        num_vehicles=len(payload.vehicles),
        num_orders=len(payload.orders),
        candidates=utility_scores,
        max_orders_per_vehicle=payload.max_orders_per_vehicle,
    )

    if solver_status == "GREEDY_FALLBACK":
        warnings.append(
            "OR-Tools is not installed; used deterministic greedy assignment fallback."
        )

    assigned_order_idxs = {o_idx for _, o_idx in chosen}
    assignments: list[FleetAssignment] = []
    charging_jobs: list[ChargingJob] = []
    needed_station_ids: list[str] = []

    now_utc = datetime.now(timezone.utc).replace(second=0, microsecond=0)

    for v_idx, o_idx in sorted(chosen, key=lambda pair: payload.orders[pair[1]].priority):
        vehicle = payload.vehicles[v_idx]
        order = payload.orders[o_idx]
        ev = best_eval[(v_idx, o_idx)]

        explanation = (
            f"Assigned {vehicle.vehicle_id} to {order.order_id} on {ev.route_id} "
            f"(payload {order.payload_kg:.0f}/{vehicle.max_payload_kg:.0f} kg, "
            f"resilience {ev.resilience_score:.1f}/100). {ev.explanation}"
        )

        assignments.append(
            FleetAssignment(
                order_id=order.order_id,
                vehicle_id=vehicle.vehicle_id,
                route_id=ev.route_id,
                origin=order.origin,
                destination=order.destination,
                payload_kg=order.payload_kg,
                deadline_min=order.deadline_min,
                route_geometry=ev.geometry,
                distance_km=ev.distance_km,
                duration_min=ev.duration_min,
                estimated_energy_kwh=ev.estimated_energy_kwh,
                predicted_arrival_soc_pct=ev.arrival_soc_without_charge_pct,
                needs_mandatory_charging=ev.needs_mandatory_charging,
                needs_preventive_charging=ev.needs_preventive_charging,
                primary_station_id=ev.primary_charger_id,
                backup_station_ids=ev.reachable_backup_ids,
                extra_detour_km=ev.extra_detour_km,
                extra_detour_min=ev.extra_detour_min,
                estimated_charge_duration_min=ev.estimated_charge_duration_min,
                total_trip_duration_min=ev.total_trip_duration_min,
                resilience_score=ev.resilience_score,
                selection_explanation=explanation,
            )
        )

        should_schedule = (
            ev.primary_charger_id is not None
            and (
                ev.needs_mandatory_charging
                or (payload.allow_preventive_charging and ev.needs_preventive_charging)
            )
        )
        if should_schedule and ev.primary_charger_id is not None:
            candidate_ids = [ev.primary_charger_id, *ev.reachable_backup_ids]
            needed_station_ids.extend(candidate_ids)
            arr = order.arrival_time or now_utc
            dep = order.latest_departure_time or (
                arr + timedelta(minutes=max(120, int(ev.estimated_charge_duration_min) + 60))
            )
            charging_jobs.append(
                ChargingJob(
                    job_id=f"job-{order.order_id}-{vehicle.vehicle_id}",
                    vehicle_id=vehicle.vehicle_id,
                    route_id=ev.route_id,
                    arrival_time=arr,
                    latest_departure_time=dep,
                    current_soc_pct=vehicle.current_soc_pct,
                    target_soc_pct=vehicle.target_charge_soc_pct,
                    battery_capacity_kwh=vehicle.battery_capacity_kwh,
                    max_dc_power_kw=vehicle.max_dc_power_kw,
                    max_ac_power_kw=vehicle.max_ac_power_kw,
                    supported_connectors=vehicle.supported_connectors,
                    priority=order.priority,
                    candidate_station_ids=candidate_ids,
                )
            )

    unassigned: list[UnassignedOrder] = []
    for o_idx, order in enumerate(payload.orders):
        if o_idx in assigned_order_idxs:
            continue
        reasons = order_failure_reasons[o_idx]
        if reasons and all(r == "payload_exceeded" for r in reasons):
            reason = "payload_exceeded"
            detail = f"Order payload ({order.payload_kg} kg) exceeds all vehicles' max_payload_kg."
        elif "insufficient_battery" in reasons:
            reason = "insufficient_battery"
            detail = "No available vehicle could complete this route within battery reserve limits."
        elif "deadline_infeasible" in reasons:
            reason = "deadline_infeasible"
            detail = "No available vehicle could meet the requested delivery deadline."
        else:
            reason = "no_vehicle_available"
            detail = "All suitable vehicles were assigned to higher-utility orders."
        unassigned.append(UnassignedOrder(order_id=order.order_id, reason=reason, detail=detail))

    charging_schedule = None
    if charging_jobs:
        lookup = ocm_client.get_cached_stations_by_ids(list(dict.fromkeys(needed_station_ids)))
        charging_schedule = build_charging_schedule(
            ScheduleRequest(
                jobs=charging_jobs,
                turnaround_buffer_min=payload.turnaround_buffer_min,
            ),
            lookup,
        )
        warnings.extend(charging_schedule.warnings)

    total_km = round(sum(a.distance_km for a in assignments), 2)
    total_kwh = round(sum(a.estimated_energy_kwh for a in assignments), 2)
    avg_res = (
        round(sum(a.resilience_score for a in assignments) / len(assignments), 2)
        if assignments
        else 0.0
    )
    prev_count = sum(1 for a in assignments if a.needs_preventive_charging)

    return FleetOptimizeResponse(
        energy_source=energy_source,
        assignments=assignments,
        unassigned_orders=unassigned,
        charging_schedule=charging_schedule,
        fleet_summary=FleetSummary(
            total_orders=len(payload.orders),
            assigned_count=len(assignments),
            unassigned_count=len(unassigned),
            total_distance_km=total_km,
            total_energy_kwh=total_kwh,
            average_resilience_score=avg_res,
            preventive_charges_recommended=prev_count,
            solver_status=solver_status,
        ),
        warnings=list(dict.fromkeys(warnings)),
    )
