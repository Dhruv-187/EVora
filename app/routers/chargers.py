from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, HTTPException, Query

from app.schemas.charger import ChargersMeta, ChargersQueryEcho, ChargersResponse
from app.services.normalizer import filter_compatible_connectors
from app.services.ocm_client import ocm_client
from app.services.ocpi_adapter import get_live_provider

router = APIRouter(tags=["Chargers"])


def _parse_bbox(raw_bbox: str) -> tuple[float, float, float, float]:
    parts = [p.strip() for p in raw_bbox.split(",")]
    if len(parts) != 4:
        raise HTTPException(
            status_code=400,
            detail="bbox must have 4 comma-separated numbers: min_lon,min_lat,max_lon,max_lat",
        )
    try:
        min_lon, min_lat, max_lon, max_lat = (float(p) for p in parts)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="bbox values must be numeric.") from exc
    if min_lon >= max_lon or min_lat >= max_lat:
        raise HTTPException(status_code=400, detail="bbox min values must be less than max values.")
    return (min_lon, min_lat, max_lon, max_lat)


@router.get("/chargers", response_model=ChargersResponse)
async def list_chargers(
    lat: Optional[float] = Query(default=None, ge=-90.0, le=90.0),
    lon: Optional[float] = Query(default=None, ge=-180.0, le=180.0),
    radius_km: float = Query(default=15.0, gt=0.0, le=100.0),
    bbox: Optional[str] = Query(
        default=None,
        description="Bounding box: min_lon,min_lat,max_lon,max_lat",
    ),
    connectors: Optional[str] = Query(
        default=None,
        description="Comma-separated connector types, e.g. CCS2,Type2",
    ),
    min_power_kw: Optional[float] = Query(default=None, ge=0.0),
    operational_only: bool = Query(default=True),
    require_live_availability: bool = Query(default=False),
    limit: int = Query(default=50, ge=1, le=200),
) -> ChargersResponse:
    parsed_bbox: Optional[tuple[float, float, float, float]] = None
    if bbox:
        parsed_bbox = _parse_bbox(bbox)
    elif lat is None or lon is None:
        raise HTTPException(
            status_code=400,
            detail="Provide either (lat and lon) or bbox query parameters.",
        )

    raw_chargers, static_source, cache_hit, warnings = await ocm_client.fetch_chargers(
        lat=lat,
        lon=lon,
        radius_km=radius_km,
        bbox=parsed_bbox,
        max_results=max(limit, 50),
    )

    live_provider = get_live_provider()
    chargers, live_warnings = await live_provider.enrich_chargers(raw_chargers)
    warnings.extend(live_warnings)

    connector_list = (
        [c.strip() for c in connectors.split(",") if c.strip()] if connectors else None
    )

    filtered = []
    for ch in chargers:
        if operational_only and ch.operational_status != "operational":
            continue
        if require_live_availability and ch.availability_source != "ocpi_live":
            continue
        if connector_list:
            matched = filter_compatible_connectors(ch, connector_list, min_power_kw=min_power_kw)
            if not matched:
                continue
        elif min_power_kw is not None and ch.max_power_kw < min_power_kw:
            continue
        filtered.append(ch)

    filtered = filtered[:limit]
    if not live_provider.is_active:
        warnings.append(
            "No live OCPI feed configured; operational_status reflects static OCM listing only."
        )

    return ChargersResponse(
        query=ChargersQueryEcho(
            lat=lat,
            lon=lon,
            radius_km=None if parsed_bbox else radius_km,
            bbox=list(parsed_bbox) if parsed_bbox else None,
            connectors=connector_list,
            min_power_kw=min_power_kw,
            operational_only=operational_only,
            require_live_availability=require_live_availability,
        ),
        meta=ChargersMeta(
            total_returned=len(filtered),
            static_source=static_source,
            live_feed_active=live_provider.is_active,
            fetched_at=datetime.now(timezone.utc),
            cache_hit=cache_hit,
            warnings=warnings,
        ),
        chargers=filtered,
    )
