"""Actual road detour calculator comparing baseline trip vs stopping at a charger."""

from app.schemas.route_match import GeoJSONLineString
from app.schemas.routes import (
    LegSummary,
    ResolvedLocation,
    RouteDetourResponse,
    RouteProfile,
)
from app.services.ors_client import ors_client


async def calculate_charger_detour(
    *,
    charger_station_id: str,
    origin: ResolvedLocation,
    destination: ResolvedLocation,
    charger: ResolvedLocation,
    profile: RouteProfile,
    include_geometry: bool = True,
    initial_warnings: list[str] | None = None,
) -> RouteDetourResponse:
    """Compare direct origin->destination against origin->charger->destination."""
    warnings = list(initial_warnings or [])

    base_routes, base_src, base_warns = await ors_client.get_directions(
        coords=[[origin.lon, origin.lat], [destination.lon, destination.lat]],
        profile=profile,
        max_alternatives=1,
    )
    leg1_routes, leg1_src, leg1_warns = await ors_client.get_directions(
        coords=[[origin.lon, origin.lat], [charger.lon, charger.lat]],
        profile=profile,
        max_alternatives=1,
    )
    leg2_routes, leg2_src, leg2_warns = await ors_client.get_directions(
        coords=[[charger.lon, charger.lat], [destination.lon, destination.lat]],
        profile=profile,
        max_alternatives=1,
    )

    for w in (*base_warns, *leg1_warns, *leg2_warns):
        if w not in warnings:
            warnings.append(w)

    baseline = base_routes[0]
    leg1 = leg1_routes[0]
    leg2 = leg2_routes[0]

    detour_total_km = round(leg1.distance_km + leg2.distance_km, 2)
    detour_total_min = round(leg1.duration_min + leg2.duration_min, 1)
    extra_km = round(max(0.0, detour_total_km - baseline.distance_km), 2)
    extra_min = round(max(0.0, detour_total_min - baseline.duration_min), 1)

    detour_geom = None
    if include_geometry:
        combined = leg1.geometry.coordinates + leg2.geometry.coordinates[1:]
        detour_geom = GeoJSONLineString(coordinates=combined)

    data_source = (
        "openrouteservice"
        if {base_src, leg1_src, leg2_src} == {"openrouteservice"}
        else "estimated_fallback"
    )

    return RouteDetourResponse(
        charger_station_id=charger_station_id,
        origin_resolved=origin,
        destination_resolved=destination,
        charger_resolved=charger,
        profile=profile,
        data_source=data_source,
        baseline_distance_km=baseline.distance_km,
        baseline_duration_min=baseline.duration_min,
        detour_total_distance_km=detour_total_km,
        detour_total_duration_min=detour_total_min,
        extra_distance_km=extra_km,
        extra_duration_min=extra_min,
        leg_to_charger=LegSummary(distance_km=leg1.distance_km, duration_min=leg1.duration_min),
        leg_from_charger=LegSummary(distance_km=leg2.distance_km, duration_min=leg2.duration_min),
        detour_geometry=detour_geom,
        warnings=warnings,
    )
