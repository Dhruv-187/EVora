"""Primary and backup charging station ranking with outage diversity."""

from typing import Optional

from app.schemas.charger import Charger, ConnectorInfo
from app.schemas.route_match import RankedRouteCharger


def score_station(
    *,
    charger: Charger,
    distance_from_route_km: float,
    corridor_km: float,
    effective_power_kw: float,
    compatible_connectors: list[ConnectorInfo],
) -> float:
    """
    Compute a transparent 0-100 suitability score for a compatible along-route charger.

    Weights:
    - Proximity to route (35 pts)
    - Effective charging power (30 pts)
    - Operational confidence (20 pts)
    - Live availability bonus (10 pts, only if verified via ocpi_live)
    - Multi-bay redundancy (5 pts)
    """
    proximity_ratio = max(0.0, 1.0 - (distance_from_route_km / max(corridor_km, 0.1)))
    proximity_pts = 35.0 * proximity_ratio

    # Normalize power against a 120 kW fast-charging benchmark
    power_pts = 30.0 * min(effective_power_kw / 120.0, 1.0)

    status_map = {
        "operational": 20.0,
        "unknown": 10.0,
        "planned": 4.0,
        "temporarily_unavailable": 0.0,
        "decommissioned": 0.0,
    }
    op_pts = status_map.get(charger.operational_status, 8.0)

    live_pts = 0.0
    if charger.availability_source == "ocpi_live":
        if charger.live_availability_status == "available":
            live_pts = 10.0
        elif charger.live_availability_status == "occupied":
            live_pts = 3.0
        elif charger.live_availability_status == "out_of_service":
            op_pts = 0.0
            live_pts = 0.0

    compat_bays = sum(c.quantity for c in compatible_connectors)
    redundancy_pts = 5.0 * min(compat_bays / 2.0, 1.0)

    return round(min(100.0, proximity_pts + power_pts + op_pts + live_pts + redundancy_pts), 2)


def select_primary_and_backups(
    ranked_candidates: list[RankedRouteCharger],
    max_backups: int,
) -> tuple[Optional[RankedRouteCharger], list[RankedRouteCharger]]:
    """
    Pick the highest-scoring station as primary, then select independent backups.

    Backups operated by a different operator than the primary receive a small tie-break
    preference so a single operator outage is less likely to disable both primary and backup.
    """
    if not ranked_candidates:
        return None, []

    by_score = sorted(ranked_candidates, key=lambda r: r.role_score, reverse=True)
    primary = by_score[0]

    if max_backups <= 0 or len(by_score) == 1:
        return primary, []

    remaining = by_score[1:]
    # Prefer distinct operators when scores are close (within 10 points)
    remaining.sort(
        key=lambda r: r.role_score + (10.0 if r.charger.operator != primary.charger.operator else 0.0),
        reverse=True,
    )
    backups = remaining[:max_backups]
    return primary, backups
