from fastapi import APIRouter, HTTPException

from app.schemas.routes import (
    LocationInput,
    ResolvedLocation,
    RouteAlternativesRequest,
    RouteAlternativesResponse,
    RouteDetourRequest,
    RouteDetourResponse,
    RouteMatrixRequest,
    RouteMatrixResponse,
)
from app.services.detour import calculate_charger_detour
from app.services.geocoder import GeocoderError, geocoder
from app.services.ors_client import ors_client
from app.services.route_graph import compute_tsp_stop_order

router = APIRouter(prefix="/routes", tags=["Routes (Member 1)"])


async def _resolve_or_400(loc: LocationInput) -> tuple[ResolvedLocation, list[str]]:
    try:
        return await geocoder.resolve(loc)
    except GeocoderError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/alternatives", response_model=RouteAlternativesResponse)
async def route_alternatives(payload: RouteAlternativesRequest) -> RouteAlternativesResponse:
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

    ordered_indices: list[int] = []
    all_stops = [origin, *waypoints, destination]

    if payload.optimize_waypoint_order and len(waypoints) >= 2:
        stop_coords = [[s.lon, s.lat] for s in all_stops]
        dist_m, dur_m, _, mat_warns = await ors_client.get_matrix(
            coords=stop_coords,
            profile=payload.profile,
        )
        warnings.extend(mat_warns)
        tsp = compute_tsp_stop_order(all_stops, dist_m, dur_m, fixed_end=True)
        if tsp is not None:
            all_stops = [all_stops[i] for i in tsp.order_indices]
            # Expose optimized intermediate waypoint indices (0-based into original payload.waypoints)
            ordered_indices = [i - 1 for i in tsp.order_indices[1:-1]]
    else:
        ordered_indices = list(range(len(waypoints)))

    coords = [[s.lon, s.lat] for s in all_stops]
    routes, data_source, dir_warns = await ors_client.get_directions(
        coords=coords,
        profile=payload.profile,
        max_alternatives=payload.max_alternatives,
    )
    warnings.extend(dir_warns)

    if waypoints:
        for r in routes:
            r.waypoint_order = ordered_indices

    return RouteAlternativesResponse(
        origin_resolved=origin,
        destination_resolved=destination,
        waypoints_resolved=waypoints,
        profile=payload.profile,
        data_source=data_source,
        routes=routes,
        warnings=list(dict.fromkeys(warnings)),
    )


@router.post("/matrix", response_model=RouteMatrixResponse)
async def route_matrix(payload: RouteMatrixRequest) -> RouteMatrixResponse:
    warnings: list[str] = []
    resolved: list[ResolvedLocation] = []
    for idx, loc in enumerate(payload.locations):
        res, w = await _resolve_or_400(loc)
        if not res.id:
            res = res.model_copy(update={"id": f"loc-{idx}"})
        resolved.append(res)
        warnings.extend(w)

    coords = [[r.lon, r.lat] for r in resolved]
    dist_m, dur_m, data_source, mat_warns = await ors_client.get_matrix(
        coords=coords,
        profile=payload.profile,
        sources=payload.sources,
        destinations=payload.destinations,
    )
    warnings.extend(mat_warns)

    stop_order = None
    if payload.compute_tsp_order and payload.sources is None and payload.destinations is None:
        stop_order = compute_tsp_stop_order(resolved, dist_m, dur_m, fixed_end=False)

    return RouteMatrixResponse(
        locations_resolved=resolved,
        profile=payload.profile,
        data_source=data_source,
        distance_matrix_km=dist_m,
        duration_matrix_min=dur_m,
        suggested_stop_order=stop_order,
        warnings=list(dict.fromkeys(warnings)),
    )


@router.post("/detour", response_model=RouteDetourResponse)
async def route_detour(payload: RouteDetourRequest) -> RouteDetourResponse:
    warnings: list[str] = []
    origin, w_orig = await _resolve_or_400(payload.origin)
    destination, w_dest = await _resolve_or_400(payload.destination)
    charger, w_chg = await _resolve_or_400(payload.charger_location)
    warnings.extend(w_orig)
    warnings.extend(w_dest)
    warnings.extend(w_chg)

    return await calculate_charger_detour(
        charger_station_id=payload.charger_station_id,
        origin=origin,
        destination=destination,
        charger=charger,
        profile=payload.profile,
        include_geometry=payload.include_geometry,
        initial_warnings=list(dict.fromkeys(warnings)),
    )
