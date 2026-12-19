"""Reusable bridge combining Member 2 station matching with Member 1 road detours."""

from typing import Optional

from app.schemas.route_match import (
    AlongRouteRequest,
    AlongRouteResponse,
    RankedRouteCharger,
    RoadDetourSummary,
)
from app.schemas.routes import ResolvedLocation, RouteProfile
from app.services.detour import calculate_charger_detour
from app.services.duration_model import compute_effective_power_kw, estimate_charge_duration
from app.services.normalizer import filter_compatible_connectors
from app.services.ocm_client import ocm_client
from app.services.ocpi_adapter import get_live_provider
from app.services.ranking import score_station, select_primary_and_backups
from app.services.spatial_matcher import match_chargers_along_route, route_bbox_with_buffer


async def _attach_road_detours(
    *,
    targets: list[RankedRouteCharger],
    origin: ResolvedLocation,
    destination: ResolvedLocation,
    profile: RouteProfile,
) -> list[str]:
    warnings: list[str] = []
    for item in targets:
        ch_loc = ResolvedLocation(
            id=item.charger.id,
            lon=item.charger.location.lon,
            lat=item.charger.location.lat,
            label=item.charger.name,
            source="provided_coords",
        )
        try:
            detour = await calculate_charger_detour(
                charger_station_id=item.charger.id,
                origin=origin,
                destination=destination,
                charger=ch_loc,
                profile=profile,
                include_geometry=False,
            )
            item.road_detour = RoadDetourSummary(
                baseline_distance_km=detour.baseline_distance_km,
                baseline_duration_min=detour.baseline_duration_min,
                extra_distance_km=detour.extra_distance_km,
                extra_duration_min=detour.extra_duration_min,
                data_source=detour.data_source,
            )
            item.detour_note = (
                f"Road detour calculated via Member 1 ({detour.data_source}): "
                f"+{detour.extra_distance_km} km, +{detour.extra_duration_min} min."
            )
            for w in detour.warnings:
                if w not in warnings:
                    warnings.append(w)
        except Exception as exc:
            warnings.append(
                f"Could not calculate road detour for {item.charger.id}: {exc}"
            )
    return warnings


async def analyze_route_chargers(
    payload: AlongRouteRequest,
    *,
    origin_resolved: Optional[ResolvedLocation] = None,
    destination_resolved: Optional[ResolvedLocation] = None,
) -> AlongRouteResponse:
    """Match compatible chargers along a route and optionally enrich top picks with road detours."""
    coords = payload.geometry.coordinates
    bbox = route_bbox_with_buffer(coords, payload.corridor_km)
    raw_chargers, _, _, warnings = await ocm_client.fetch_chargers(bbox=bbox)

    live_provider = get_live_provider()
    chargers, live_warnings = await live_provider.enrich_chargers(raw_chargers)
    warnings.extend(live_warnings)

    route_length_km, spatial_matches = match_chargers_along_route(
        coords=coords,
        chargers=chargers,
        corridor_km=payload.corridor_km,
    )

    ranked_list: list[RankedRouteCharger] = []
    vehicle = payload.vehicle

    for match in spatial_matches:
        ch = match.charger
        if payload.operational_only and ch.operational_status != "operational":
            continue

        compat = filter_compatible_connectors(
            ch,
            vehicle.supported_connectors,
            min_power_kw=payload.min_power_kw,
        )
        if not compat:
            continue

        best_conn = max(
            compat,
            key=lambda c: compute_effective_power_kw(
                c, vehicle.max_dc_power_kw, vehicle.max_ac_power_kw
            ),
        )
        est = estimate_charge_duration(
            battery_capacity_kwh=vehicle.battery_capacity_kwh,
            current_soc_pct=vehicle.current_soc_pct,
            target_soc_pct=vehicle.target_soc_pct,
            connector=best_conn,
            max_dc_power_kw=vehicle.max_dc_power_kw,
            max_ac_power_kw=vehicle.max_ac_power_kw,
            energy_required_kwh=payload.energy_required_kwh,
            charger_efficiency=payload.charger_efficiency,
        )
        score = score_station(
            charger=ch,
            distance_from_route_km=match.distance_from_route_km,
            corridor_km=payload.corridor_km,
            effective_power_kw=est.effective_power_kw,
            compatible_connectors=compat,
        )

        ranked_list.append(
            RankedRouteCharger(
                charger=ch,
                distance_from_route_km=match.distance_from_route_km,
                distance_along_route_km=match.distance_along_route_km,
                compatible_connectors=compat,
                best_connector_type=best_conn.type,
                effective_power_kw=est.effective_power_kw,
                energy_to_deliver_kwh=est.energy_to_deliver_kwh,
                estimated_charge_duration_min=est.estimated_duration_min,
                estimated_end_soc_pct=est.estimated_end_soc_pct,
                role_score=score,
                is_live_verified=(ch.availability_source == "ocpi_live"),
            )
        )

    primary, backups = select_primary_and_backups(
        ranked_list,
        max_backups=payload.max_backups_per_primary,
    )

    if payload.include_road_detours and primary is not None:
        orig = origin_resolved or ResolvedLocation(
            id="route-origin",
            lon=coords[0][0],
            lat=coords[0][1],
            label="Route start",
            source="provided_coords",
        )
        dest = destination_resolved or ResolvedLocation(
            id="route-destination",
            lon=coords[-1][0],
            lat=coords[-1][1],
            label="Route end",
            source="provided_coords",
        )
        detour_warnings = await _attach_road_detours(
            targets=[primary, *backups],
            origin=orig,
            destination=dest,
            profile=payload.profile,
        )
        warnings.extend(detour_warnings)

    if not ranked_list:
        warnings.append(
            "No compatible operational stations found within corridor_km; consider widening corridor_km."
        )
    if not live_provider.is_active:
        warnings.append(
            "No live OCPI feed configured; station availability is based on static OCM listings."
        )

    return AlongRouteResponse(
        route_id=payload.route_id,
        route_length_km=route_length_km,
        corridor_km=payload.corridor_km,
        total_compatible_stations=len(ranked_list),
        primary_station=primary,
        backup_stations=backups,
        stations=ranked_list,
        live_feed_active=live_provider.is_active,
        warnings=list(dict.fromkeys(warnings)),
    )
