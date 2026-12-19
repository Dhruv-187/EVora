"""Async OpenRouteService v2 client with caching and honest estimated fallback."""

import math
import time
from typing import Optional

import httpx

from app.config import settings
from app.schemas.route_match import GeoJSONLineString
from app.schemas.routes import RouteAlternative, RouteDataSource, RouteProfile


def _haversine_km(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    r = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlam = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlam / 2) ** 2
    return 2.0 * r * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))


def _profile_speed_kmh(profile: RouteProfile) -> float:
    if profile == "driving-hgv":
        return 28.0
    if profile == "cycling-electric":
        return 18.0
    return 32.0


def _curved_segment(
    start: list[float],
    end: list[float],
    offset_ratio: float = 0.0,
    steps: int = 8,
) -> list[list[float]]:
    """Generate an interpolated polyline between two [lon, lat] points with optional lateral arc."""
    lon1, lat1 = start[0], start[1]
    lon2, lat2 = end[0], end[1]
    dx = lon2 - lon1
    dy = lat2 - lat1
    length = math.hypot(dx, dy) or 1e-9
    # Perpendicular unit vector for alternative-route visual separation
    nx, ny = -dy / length, dx / length

    pts: list[list[float]] = []
    for i in range(steps + 1):
        t = i / steps
        arc = math.sin(math.pi * t) * offset_ratio * length
        lon = lon1 + dx * t + nx * arc
        lat = lat1 + dy * t + ny * arc
        pts.append([round(lon, 6), round(lat, 6)])
    return pts


def _build_fallback_routes(
    coords: list[list[float]],
    profile: RouteProfile,
    max_alternatives: int,
) -> list[RouteAlternative]:
    """Build clearly labeled estimated road routes when ORS_API_KEY is not configured."""
    base_straight_km = sum(
        _haversine_km(coords[i][0], coords[i][1], coords[i + 1][0], coords[i + 1][1])
        for i in range(len(coords) - 1)
    )
    avg_speed = _profile_speed_kmh(profile)

    # (offset_ratio, road_tortuosity_factor, speed_factor, summary)
    templates = [
        (0.0, 1.28, 1.00, "Estimated primary corridor (no ORS API key)"),
        (0.14, 1.38, 0.96, "Estimated northern/left alternative (no ORS API key)"),
        (-0.16, 1.43, 0.93, "Estimated southern/right alternative (no ORS API key)"),
        (0.24, 1.52, 0.90, "Estimated wider bypass alternative (no ORS API key)"),
        (-0.24, 1.58, 0.88, "Estimated secondary bypass alternative (no ORS API key)"),
    ]

    routes: list[RouteAlternative] = []
    count = 1 if len(coords) > 2 else min(max_alternatives, len(templates))
    for idx in range(count):
        offset_ratio, tortuosity, speed_factor, summary = templates[idx]
        poly: list[list[float]] = []
        for seg_i in range(len(coords) - 1):
            seg = _curved_segment(coords[seg_i], coords[seg_i + 1], offset_ratio=offset_ratio)
            poly.extend(seg if seg_i == 0 else seg[1:])

        dist_km = round(base_straight_km * tortuosity, 2)
        dur_min = round((dist_km / max(avg_speed * speed_factor, 1.0)) * 60.0, 1)
        routes.append(
            RouteAlternative(
                route_id=f"route-{idx + 1}",
                rank=idx + 1,
                distance_km=dist_km,
                duration_min=dur_min,
                waypoint_order=list(range(1, len(coords) - 1)) if len(coords) > 2 else [],
                geometry=GeoJSONLineString(coordinates=poly),
                summary=summary,
            )
        )
    return routes


def _build_fallback_matrix(
    coords: list[list[float]],
    profile: RouteProfile,
    sources: Optional[list[int]],
    destinations: Optional[list[int]],
) -> tuple[list[list[Optional[float]]], list[list[Optional[float]]]]:
    src_idx = sources if sources is not None else list(range(len(coords)))
    dst_idx = destinations if destinations is not None else list(range(len(coords)))
    avg_speed = _profile_speed_kmh(profile)

    dist_mat: list[list[Optional[float]]] = []
    dur_mat: list[list[Optional[float]]] = []
    for i in src_idx:
        d_row: list[Optional[float]] = []
        t_row: list[Optional[float]] = []
        for j in dst_idx:
            if i == j:
                d_row.append(0.0)
                t_row.append(0.0)
            else:
                straight = _haversine_km(coords[i][0], coords[i][1], coords[j][0], coords[j][1])
                road_est = round(straight * 1.28, 3)
                dur_est = round((road_est / avg_speed) * 60.0, 2)
                d_row.append(road_est)
                t_row.append(dur_est)
        dist_mat.append(d_row)
        dur_mat.append(t_row)
    return dist_mat, dur_mat


class ORSClient:
    """Async OpenRouteService v2 client with TTL cache and honest fallback estimates."""

    def __init__(self) -> None:
        self._dir_cache: dict[str, tuple[float, list[RouteAlternative], RouteDataSource, list[str]]] = {}
        self._mat_cache: dict[
            str,
            tuple[
                float,
                list[list[Optional[float]]],
                list[list[Optional[float]]],
                RouteDataSource,
                list[str],
            ],
        ] = {}

    def _round_coords(self, coords: list[list[float]]) -> tuple[tuple[float, float], ...]:
        return tuple((round(c[0], 4), round(c[1], 4)) for c in coords)

    async def get_directions(
        self,
        coords: list[list[float]],
        profile: RouteProfile = "driving-car",
        max_alternatives: int = 3,
    ) -> tuple[list[RouteAlternative], RouteDataSource, list[str]]:
        """Fetch real road routes (and alternatives for 2-point trips) from ORS."""
        key = f"dir:{profile}:{max_alternatives}:{self._round_coords(coords)}"
        now = time.monotonic()
        cached = self._dir_cache.get(key)
        if cached and (now - cached[0]) < settings.cache_ttl_sec:
            return list(cached[1]), cached[2], list(cached[3])

        warnings: list[str] = []
        if not settings.ors_api_key:
            if settings.allow_route_fallback:
                routes = _build_fallback_routes(coords, profile, max_alternatives)
                warnings.append(
                    "ORS_API_KEY is not configured; returning estimated_fallback routes "
                    "using haversine distance with urban tortuosity factor (not live road routing)."
                )
                self._dir_cache[key] = (now, routes, "estimated_fallback", warnings)
                return list(routes), "estimated_fallback", list(warnings)
            raise RuntimeError("ORS_API_KEY is required when ALLOW_ROUTE_FALLBACK=false.")

        url = f"{settings.ors_base_url.rstrip('/')}/v2/directions/{profile}/geojson"
        headers = {
            "Authorization": settings.ors_api_key,
            "Content-Type": "application/json",
            "Accept": "application/geo+json,application/json",
        }
        body: dict = {"coordinates": coords}
        if len(coords) == 2 and max_alternatives > 1:
            body["alternative_routes"] = {
                "target_count": min(max_alternatives, 3),
                "share_factor": 0.6,
                "weight_factor": 1.6,
            }

        try:
            async with httpx.AsyncClient(timeout=settings.ors_timeout_sec) as client:
                resp = await client.post(url, json=body, headers=headers)
                resp.raise_for_status()
                data = resp.json()
        except Exception as exc:
            if settings.allow_route_fallback:
                routes = _build_fallback_routes(coords, profile, max_alternatives)
                warnings.append(
                    f"OpenRouteService directions request failed ({exc}); "
                    "returning estimated_fallback routes."
                )
                return routes, "estimated_fallback", warnings
            raise

        routes: list[RouteAlternative] = []
        for idx, feat in enumerate(data.get("features", [])):
            props = feat.get("properties") or {}
            summary_obj = props.get("summary") or {}
            dist_km = round(float(summary_obj.get("distance", 0.0)) / 1000.0, 2)
            dur_min = round(float(summary_obj.get("duration", 0.0)) / 60.0, 1)
            geom_coords = (feat.get("geometry") or {}).get("coordinates") or coords
            routes.append(
                RouteAlternative(
                    route_id=f"route-{idx + 1}",
                    rank=idx + 1,
                    distance_km=dist_km,
                    duration_min=dur_min,
                    waypoint_order=list(range(1, len(coords) - 1)) if len(coords) > 2 else [],
                    geometry=GeoJSONLineString(coordinates=geom_coords),
                    summary="OpenRouteService primary route" if idx == 0 else f"OpenRouteService alternative {idx}",
                )
            )

        routes.sort(key=lambda r: (r.duration_min, r.distance_km))
        for i, r in enumerate(routes, start=1):
            r.rank = i
            r.route_id = f"route-{i}"

        self._dir_cache[key] = (now, routes, "openrouteservice", warnings)
        return list(routes), "openrouteservice", list(warnings)

    async def get_matrix(
        self,
        coords: list[list[float]],
        profile: RouteProfile = "driving-car",
        sources: Optional[list[int]] = None,
        destinations: Optional[list[int]] = None,
    ) -> tuple[list[list[Optional[float]]], list[list[Optional[float]]], RouteDataSource, list[str]]:
        """Fetch pairwise distance (km) and duration (min) matrices from ORS."""
        key = f"mat:{profile}:{sources}:{destinations}:{self._round_coords(coords)}"
        now = time.monotonic()
        cached = self._mat_cache.get(key)
        if cached and (now - cached[0]) < settings.cache_ttl_sec:
            return cached[1], cached[2], cached[3], list(cached[4])

        warnings: list[str] = []
        if not settings.ors_api_key:
            if settings.allow_route_fallback:
                dist_m, dur_m = _build_fallback_matrix(coords, profile, sources, destinations)
                warnings.append(
                    "ORS_API_KEY is not configured; returning estimated_fallback distance/duration matrix."
                )
                self._mat_cache[key] = (now, dist_m, dur_m, "estimated_fallback", warnings)
                return dist_m, dur_m, "estimated_fallback", list(warnings)
            raise RuntimeError("ORS_API_KEY is required when ALLOW_ROUTE_FALLBACK=false.")

        url = f"{settings.ors_base_url.rstrip('/')}/v2/matrix/{profile}"
        headers = {
            "Authorization": settings.ors_api_key,
            "Content-Type": "application/json",
        }
        body: dict = {
            "locations": coords,
            "metrics": ["distance", "duration"],
            "units": "km",
        }
        if sources is not None:
            body["sources"] = sources
        if destinations is not None:
            body["destinations"] = destinations

        try:
            async with httpx.AsyncClient(timeout=settings.ors_timeout_sec) as client:
                resp = await client.post(url, json=body, headers=headers)
                resp.raise_for_status()
                data = resp.json()
        except Exception as exc:
            if settings.allow_route_fallback:
                dist_m, dur_m = _build_fallback_matrix(coords, profile, sources, destinations)
                warnings.append(
                    f"OpenRouteService matrix request failed ({exc}); returning estimated_fallback matrix."
                )
                return dist_m, dur_m, "estimated_fallback", warnings
            raise

        raw_dist = data.get("distances") or []
        raw_dur = data.get("durations") or []
        dist_km: list[list[Optional[float]]] = [
            [round(float(v), 3) if v is not None else None for v in row] for row in raw_dist
        ]
        dur_min: list[list[Optional[float]]] = [
            [round(float(v) / 60.0, 2) if v is not None else None for v in row] for row in raw_dur
        ]

        self._mat_cache[key] = (now, dist_km, dur_min, "openrouteservice", warnings)
        return dist_km, dur_min, "openrouteservice", list(warnings)


ors_client = ORSClient()
