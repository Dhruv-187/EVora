"""Pluggable OCPI 2.2.1-compatible live availability adapter."""

from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Optional

import httpx

from app.config import settings
from app.schemas.charger import Charger, LiveAvailabilityStatus


@dataclass
class LiveStatusObservation:
    status: LiveAvailabilityStatus
    available_connectors: Optional[int]
    observed_at: datetime


class LiveAvailabilityProvider(ABC):
    """Interface for live charging-station availability sources."""

    @property
    @abstractmethod
    def is_active(self) -> bool:
        """Return True only when a real live feed is configured and active."""

    @abstractmethod
    async def enrich_chargers(self, chargers: list[Charger]) -> tuple[list[Charger], list[str]]:
        """Attach live availability fields where matched. Returns (chargers, warnings)."""


class NullLiveProvider(LiveAvailabilityProvider):
    """Default provider used when no live OCPI feed is configured."""

    @property
    def is_active(self) -> bool:
        return False

    async def enrich_chargers(self, chargers: list[Charger]) -> tuple[list[Charger], list[str]]:
        return chargers, []


def map_ocpi_evse_statuses(evses: list[dict[str, Any]]) -> tuple[LiveAvailabilityStatus, int]:
    """Aggregate OCPI EVSE statuses into a station-level LiveAvailabilityStatus."""
    if not evses:
        return "unknown", 0

    available = 0
    occupied = 0
    out_of_service = 0

    for evse in evses:
        raw = str(evse.get("status", "")).upper()
        if raw == "AVAILABLE":
            available += 1
        elif raw in {"CHARGING", "RESERVED"}:
            occupied += 1
        elif raw in {"OUTOFORDER", "INOPERATIVE", "REMOVED"}:
            out_of_service += 1

    if available > 0:
        return "available", available
    if occupied > 0:
        return "occupied", 0
    if out_of_service > 0:
        return "out_of_service", 0
    return "unknown", 0


def apply_ocpi_locations_payload(
    chargers: list[Charger],
    locations_payload: list[dict[str, Any]],
) -> tuple[list[Charger], int]:
    """
    Merge OCPI `/locations` JSON records into normalized Charger objects.

    Matches by exact station ID (`ocm-<id>` or raw `<id>`) or close coordinate proximity (~50m).
    Returns (updated_chargers, matched_count).
    """
    by_id: dict[str, dict[str, Any]] = {}
    coord_records: list[tuple[float, float, dict[str, Any]]] = []

    for loc in locations_payload:
        loc_id = str(loc.get("id", "")).strip()
        if loc_id:
            by_id[loc_id] = loc
            by_id[f"ocm-{loc_id}"] = loc
        coords = loc.get("coordinates") or {}
        try:
            lat = float(coords["latitude"])
            lon = float(coords["longitude"])
            coord_records.append((lat, lon, loc))
        except (KeyError, TypeError, ValueError):
            continue

    now = datetime.now(timezone.utc)
    matched = 0
    updated: list[Charger] = []

    for ch in chargers:
        hit = by_id.get(ch.id) or by_id.get(ch.id.replace("ocm-", ""))
        if hit is None:
            for lat, lon, loc in coord_records:
                if abs(lat - ch.location.lat) <= 0.0005 and abs(lon - ch.location.lon) <= 0.0005:
                    hit = loc
                    break

        if hit is None:
            updated.append(ch)
            continue

        status, avail_count = map_ocpi_evse_statuses(hit.get("evses") or [])
        last_updated = hit.get("last_updated")
        try:
            observed_at = (
                datetime.fromisoformat(str(last_updated).replace("Z", "+00:00"))
                if last_updated
                else now
            )
        except ValueError:
            observed_at = now

        matched += 1
        updated.append(
            ch.model_copy(
                update={
                    "live_availability_status": status,
                    "available_connectors_live": avail_count if status != "unknown" else None,
                    "availability_source": "ocpi_live",
                    "availability_note": "Live connector status received from OCPI feed.",
                    "last_verified_at": observed_at,
                }
            )
        )

    return updated, matched


class OCPILocationsProvider(LiveAvailabilityProvider):
    """Fetches live EVSE statuses from a configured OCPI 2.2.1 `/locations` endpoint."""

    def __init__(self, url: str, token: str = "", timeout_sec: float = 10.0) -> None:
        self.url = url.strip()
        self.token = token.strip()
        self.timeout_sec = timeout_sec

    @property
    def is_active(self) -> bool:
        return bool(self.url)

    async def enrich_chargers(self, chargers: list[Charger]) -> tuple[list[Charger], list[str]]:
        if not self.is_active or not chargers:
            return chargers, []

        headers = {"Accept": "application/json"}
        if self.token:
            headers["Authorization"] = f"Token {self.token}"

        try:
            async with httpx.AsyncClient(timeout=self.timeout_sec) as client:
                resp = await client.get(self.url, headers=headers)
                resp.raise_for_status()
                body = resp.json()
        except Exception as exc:
            return chargers, [
                f"OCPI live feed unreachable ({exc}); keeping live_availability_status as unknown."
            ]

        data = body.get("data", body) if isinstance(body, dict) else body
        if not isinstance(data, list):
            return chargers, ["OCPI feed returned unexpected payload format; ignoring live data."]

        updated, _ = apply_ocpi_locations_payload(chargers, data)
        return updated, []


def get_live_provider() -> LiveAvailabilityProvider:
    if settings.ocpi_locations_url:
        return OCPILocationsProvider(
            url=settings.ocpi_locations_url,
            token=settings.ocpi_auth_token,
            timeout_sec=settings.ocpi_timeout_sec,
        )
    return NullLiveProvider()
