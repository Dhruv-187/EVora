"""Address-to-coordinate geocoding using OpenStreetMap Nominatim with TTL cache."""

import time

import httpx

from app.config import settings
from app.schemas.routes import LocationInput, ResolvedLocation

# Small offline gazetteer for Delhi/NCR demo addresses when Nominatim is unreachable.
_FALLBACK_GAZETTEER: dict[str, tuple[float, float, str]] = {
    "connaught place": (77.2167, 28.6315, "Connaught Place, New Delhi (fallback)"),
    "india gate": (77.2295, 28.6129, "India Gate, New Delhi (fallback)"),
    "ito": (77.2412, 28.6279, "ITO, New Delhi (fallback)"),
    "akshardham": (77.2773, 28.6127, "Akshardham, New Delhi (fallback)"),
    "mayur vihar": (77.2945, 28.6048, "Mayur Vihar, New Delhi (fallback)"),
    "noida sector 18": (77.3261, 28.5708, "Noida Sector 18, UP (fallback)"),
    "noida sector 62": (77.3649, 28.6279, "Noida Sector 62, UP (fallback)"),
    "gurugram cyber hub": (77.0889, 28.4950, "Cyber Hub, Gurugram (fallback)"),
    "new delhi railway station": (77.2197, 28.6429, "New Delhi Railway Station (fallback)"),
}


class GeocoderError(ValueError):
    """Raised when an address cannot be converted to geographic coordinates."""


class NominatimGeocoder:
    """Async geocoder backed by OSM Nominatim with in-memory TTL caching."""

    def __init__(self) -> None:
        self._cache: dict[str, tuple[float, ResolvedLocation]] = {}

    def _lookup_gazetteer(self, address: str, loc_id: str | None) -> ResolvedLocation | None:
        key = address.strip().lower()
        for place, (lon, lat, label) in _FALLBACK_GAZETTEER.items():
            if place in key:
                return ResolvedLocation(
                    id=loc_id,
                    lon=lon,
                    lat=lat,
                    label=label,
                    source="fallback_gazetteer",
                )
        return None

    async def resolve(self, loc: LocationInput) -> tuple[ResolvedLocation, list[str]]:
        """Resolve a LocationInput into a ResolvedLocation with warnings if fallback was used."""
        if loc.lon is not None and loc.lat is not None:
            label = loc.address.strip() if loc.address else f"{loc.lat:.5f}, {loc.lon:.5f}"
            return (
                ResolvedLocation(
                    id=loc.id,
                    lon=loc.lon,
                    lat=loc.lat,
                    label=label,
                    source="provided_coords",
                ),
                [],
            )

        assert loc.address is not None
        normalized = loc.address.strip().lower()
        now = time.monotonic()
        cached = self._cache.get(normalized)
        if cached and (now - cached[0]) < settings.cache_ttl_sec:
            res = cached[1].model_copy(update={"id": loc.id})
            return res, []

        params = {
            "q": loc.address.strip(),
            "format": "jsonv2",
            "limit": 1,
        }
        headers = {
            "User-Agent": settings.nominatim_user_agent,
            "Accept": "application/json",
        }
        url = f"{settings.nominatim_base_url.rstrip('/')}/search"

        try:
            async with httpx.AsyncClient(timeout=settings.nominatim_timeout_sec) as client:
                resp = await client.get(url, params=params, headers=headers)
                resp.raise_for_status()
                items = resp.json()
            if items:
                first = items[0]
                resolved = ResolvedLocation(
                    id=loc.id,
                    lon=float(first["lon"]),
                    lat=float(first["lat"]),
                    label=str(first.get("display_name") or loc.address.strip()),
                    source="nominatim",
                )
                self._cache[normalized] = (now, resolved)
                return resolved, []
        except Exception as exc:
            if settings.allow_route_fallback:
                hit = self._lookup_gazetteer(loc.address, loc.id)
                if hit is not None:
                    return hit, [
                        f"Nominatim geocoding failed ({exc}); used offline fallback gazetteer for '{loc.address}'."
                    ]
            raise GeocoderError(f"Geocoding failed for '{loc.address}': {exc}") from exc

        if settings.allow_route_fallback:
            hit = self._lookup_gazetteer(loc.address, loc.id)
            if hit is not None:
                return hit, [
                    f"Address '{loc.address}' not returned by Nominatim; used offline fallback gazetteer."
                ]
        raise GeocoderError(f"Could not geocode address: '{loc.address}'")


geocoder = NominatimGeocoder()
