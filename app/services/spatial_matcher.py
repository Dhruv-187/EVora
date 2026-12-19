"""Shapely-based spatial corridor matching between routes and charging stations."""

import math
from dataclasses import dataclass

from shapely.geometry import LineString, Point

from app.schemas.charger import Charger

KM_PER_DEG_LAT = 111.32


def _km_per_deg_lon(lat_deg: float) -> float:
    return max(KM_PER_DEG_LAT * math.cos(math.radians(lat_deg)), 1e-6)


class LocalMetricProjector:
    """
    Lightweight equirectangular projector converting WGS84 (lon, lat) to local (x_km, y_km).

    Accurate for urban/regional delivery corridors without requiring heavy GDAL/PROJ builds.
    """

    def __init__(self, ref_lon: float, ref_lat: float) -> None:
        self.ref_lon = ref_lon
        self.ref_lat = ref_lat
        self.kx = _km_per_deg_lon(ref_lat)
        self.ky = KM_PER_DEG_LAT

    def project(self, lon: float, lat: float) -> tuple[float, float]:
        return ((lon - self.ref_lon) * self.kx, (lat - self.ref_lat) * self.ky)


@dataclass
class SpatialMatch:
    charger: Charger
    distance_from_route_km: float
    distance_along_route_km: float


def route_bbox_with_buffer(
    coords: list[list[float]],
    corridor_km: float,
) -> tuple[float, float, float, float]:
    """Return expanded (min_lon, min_lat, max_lon, max_lat) covering the route corridor."""
    lons = [c[0] for c in coords]
    lats = [c[1] for c in coords]
    mean_lat = sum(lats) / len(lats)

    pad_lat = corridor_km / KM_PER_DEG_LAT
    pad_lon = corridor_km / _km_per_deg_lon(mean_lat)
    return (
        min(lons) - pad_lon,
        min(lats) - pad_lat,
        max(lons) + pad_lon,
        max(lats) + pad_lat,
    )


def match_chargers_along_route(
    coords: list[list[float]],
    chargers: list[Charger],
    corridor_km: float,
) -> tuple[float, list[SpatialMatch]]:
    """
    Project `chargers` onto the route `LineString` and return those within `corridor_km`.

    Returns (route_length_km, matches sorted by distance_along_route_km).
    """
    mean_lon = sum(c[0] for c in coords) / len(coords)
    mean_lat = sum(c[1] for c in coords) / len(coords)
    proj = LocalMetricProjector(ref_lon=mean_lon, ref_lat=mean_lat)

    route_line = LineString([proj.project(c[0], c[1]) for c in coords])
    route_length_km = round(route_line.length, 3)

    matches: list[SpatialMatch] = []
    for ch in chargers:
        pt = Point(proj.project(ch.location.lon, ch.location.lat))
        dist_from_route = route_line.distance(pt)
        if dist_from_route <= corridor_km:
            along_km = route_line.project(pt)
            matches.append(
                SpatialMatch(
                    charger=ch,
                    distance_from_route_km=round(dist_from_route, 3),
                    distance_along_route_km=round(along_km, 3),
                )
            )

    matches.sort(key=lambda m: (m.distance_along_route_km, m.distance_from_route_km))
    return route_length_km, matches
