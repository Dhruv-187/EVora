from fastapi import APIRouter, HTTPException

from app.schemas.fleet import (
    FleetOptimizeRequest,
    FleetOptimizeResponse,
    FleetReplanRequest,
    FleetReplanResponse,
    ResilienceSimulateRequest,
    ResilienceSimulateResponse,
    RouteReliabilityRequest,
    RouteReliabilityResponse,
)
from app.services.fleet_optimizer import optimize_fleet
from app.services.geocoder import GeocoderError, geocoder
from app.services.reliability import evaluate_candidate_routes
from app.services.resilience import replan_fleet_after_outage, simulate_outage

router = APIRouter(tags=["Fleet Optimization & Resilience (Member 4)"])


@router.post("/routes/reliability", response_model=RouteReliabilityResponse)
async def routes_reliability(payload: RouteReliabilityRequest) -> RouteReliabilityResponse:
    try:
        origin, w_orig = await geocoder.resolve(payload.origin)
        destination, w_dest = await geocoder.resolve(payload.destination)
    except GeocoderError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    evals, rec_id, energy_src, warnings = await evaluate_candidate_routes(
        vehicle=payload.vehicle,
        origin=origin,
        destination=destination,
        payload_kg=payload.payload_kg,
        deadline_min=payload.deadline_min,
        traffic_factor=payload.traffic_factor,
        profile=payload.profile,
        max_alternatives=payload.max_alternatives,
        corridor_km=payload.corridor_km,
        exclude_station_ids=payload.exclude_station_ids,
    )
    all_warnings = list(dict.fromkeys([*w_orig, *w_dest, *warnings]))

    return RouteReliabilityResponse(
        vehicle_id=payload.vehicle.vehicle_id,
        energy_source=energy_src,
        recommended_route_id=rec_id,
        route_evaluations=evals,
        warnings=all_warnings,
    )


@router.post("/fleet/optimize", response_model=FleetOptimizeResponse)
async def fleet_optimize(payload: FleetOptimizeRequest) -> FleetOptimizeResponse:
    try:
        return await optimize_fleet(payload)
    except GeocoderError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/resilience/simulate", response_model=ResilienceSimulateResponse)
async def resilience_simulate(payload: ResilienceSimulateRequest) -> ResilienceSimulateResponse:
    return await simulate_outage(payload)


@router.post("/fleet/replan", response_model=FleetReplanResponse)
async def fleet_replan(payload: FleetReplanRequest) -> FleetReplanResponse:
    return await replan_fleet_after_outage(payload)
