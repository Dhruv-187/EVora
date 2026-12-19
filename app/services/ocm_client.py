"""Async Open Charge Map client with TTL caching and honest offline fallback."""

import json
import math
import time
from typing import Any, Optional

import httpx

from app.config import settings
from app.schemas.charger import AvailabilitySource, Charger
from app.services.normalizer import normalize_ocm_poi


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlam = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlam / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


class OCMClient:
    """Fetches and caches charging station POI data from Open Charge Map v3."""

    def __init__(self) -> None:
        self._cache: dict[str, tuple[float, list[Charger], str, list[str]]] = {}
        self._station_index: dict[str, Charger] = {}

    def _index_stations(self, chargers: list[Charger]) -> None:
        for ch in chargers:
            self._station_index[ch.id] = ch

    def get_cached_stations_by_ids(self, station_ids: list[str]) -> dict[str, Charger]:
        """Look up previously fetched stations by canonical ID (e.g. 'ocm-1001')."""
        result: dict[str, Charger] = {}
        for sid in station_ids:
            if sid in self._station_index:
                result[sid] = self._station_index[sid]
        # Lazy-load snapshot if caller goes straight to /charging/schedule with snapshot IDs
        if len(result) < len(station_ids) and settings.allow_fallback_snapshot:
            snapshot_chargers = self._load_fallback_snapshot()
            for ch in snapshot_chargers:
                if ch.id in station_ids and ch.id not in result:
                    result[ch.id] = ch
        return result

    def _load_fallback_snapshot(
        self,
        lat: Optional[float] = None,
        lon: Optional[float] = None,
        radius_km: Optional[float] = None,
        bbox: Optional[tuple[float, float, float, float]] = None,
    ) -> list[Charger]:
        path = settings.fallback_snapshot_path
        if not path.exists():
            return []
        with path.open("r", encoding="utf-8") as fh:
            raw_pois = json.load(fh)

        chargers: list[Charger] = []
        for poi in raw_pois:
            ch = normalize_ocm_poi(poi, availability_source="ocm_cached_snapshot")
            if ch is None:
                continue
            if bbox is not None:
                min_lon, min_lat, max_lon, max_lat = bbox
                if not (min_lon <= ch.location.lon <= max_lon and min_lat <= ch.location.lat <= max_lat):
                    continue
            elif lat is not None and lon is not None and radius_km is not None:
                if _haversine_km(lat, lon, ch.location.lat, ch.location.lon) > radius_km:
                    continue
            chargers.append(ch)
        self._index_stations(chargers)
        return chargers

    def _cache_key(
        self,
        lat: Optional[float],
        lon: Optional[float],
        radius_km: Optional[float],
        bbox: Optional[tuple[float, float, float, float]],
        max_results: int,
    ) -> str:
        if bbox is not None:
            rounded = tuple(round(v, 3) for v in bbox)
            return f"bbox:{rounded}:max={max_results}"
        return f"pt:{round(lat or 0.0, 3)},{round(lon or 0.0, 3)}:r={round(radius_km or 0.0, 1)}:max={max_results}"

    async def fetch_chargers(
        self,
        *,
        lat: Optional[float] = None,
        lon: Optional[float] = None,
        radius_km: Optional[float] = None,
        bbox: Optional[tuple[float, float, float, float]] = None,
        max_results: Optional[int] = None,
    ) -> tuple[list[Charger], str, bool, list[str]]:
        """
        Return (chargers, static_source, cache_hit, warnings).

        bbox order is (min_lon, min_lat, max_lon, max_lat).
        """
        limit = min(max_results or settings.ocm_max_results, 200)
        key = self._cache_key(lat, lon, radius_km, bbox, limit)
        now = time.monotonic()

        cached = self._cache.get(key)
        if cached and (now - cached[0]) < settings.cache_ttl_sec:
            return list(cached[1]), cached[2], True, list(cached[3])

        warnings: list[str] = []
        if not settings.ocm_api_key:
            if settings.allow_fallback_snapshot:
                chargers = self._load_fallback_snapshot(lat=lat, lon=lon, radius_km=radius_km, bbox=bbox)
                warnings.append(
                    "OCM_API_KEY is not configured; serving local cached snapshot "
                    "(availability_source=ocm_cached_snapshot)."
                )
                self._cache[key] = (now, chargers, "ocm_cached_snapshot", warnings)
                return list(chargers), "ocm_cached_snapshot", False, list(warnings)
            warnings.append("OCM_API_KEY is not configured and fallback snapshot is disabled.")
            return [], "unavailable", False, warnings

        params: dict[str, Any] = {
            "output": "json",
            "compact": "true",
            "verbose": "false",
            "maxresults": limit,
        }
        if bbox is not None:
            min_lon, min_lat, max_lon, max_lat = bbox
            # OCM boundingbox parameter expects (lat1,lon1),(lat2,lon2)
            params["boundingbox"] = f"({min_lat},{min_lon}),({max_lat},{max_lon})"
        elif lat is not None and lon is not None:
            params["latitude"] = lat
            params["longitude"] = lon
            params["distance"] = radius_km or 15.0
            params["distanceunit"] = "KM"

        headers = {"X-API-Key": settings.ocm_api_key, "User-Agent": "VoltGuard-ChargingIntel/1.0"}

        try:
            async with httpx.AsyncClient(timeout=settings.ocm_timeout_sec) as client:
                resp = await client.get(settings.ocm_base_url, params=params, headers=headers)
                resp.raise_for_status()
                raw_pois = resp.json()
        except Exception as exc:
            if settings.allow_fallback_snapshot:
                chargers = self._load_fallback_snapshot(lat=lat, lon=lon, radius_km=radius_km, bbox=bbox)
                warnings.append(
                    f"Open Charge Map request failed ({exc}); serving local cached snapshot."
                )
                return chargers, "ocm_cached_snapshot", False, warnings
            warnings.append(f"Open Charge Map request failed: {exc}")
            return [], "unavailable", False, warnings

        source: AvailabilitySource = "ocm_static_listing"
        chargers = []
        for poi in raw_pois:
            ch = normalize_ocm_poi(poi, availability_source=source)
            if ch is not None:
                chargers.append(ch)

        self._index_stations(chargers)
        self._cache[key] = (now, chargers, "open_charge_map", warnings)
        return list(chargers), "open_charge_map", False, list(warnings)


ocm_client = OCMClient()
