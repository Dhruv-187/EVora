"""Normalize Open Charge Map POI payloads into canonical VoltGuard Charger models."""

from datetime import datetime
from typing import Any, Optional

from app.schemas.charger import (
    AvailabilitySource,
    Charger,
    ConnectorInfo,
    CurrentType,
    Location,
    OperationalStatus,
)

# Canonical connector aliases so callers can pass "CCS2", "CCS Type 2", "ccs_2", etc.
_CONNECTOR_ALIASES: dict[str, str] = {
    "ccs (type 2)": "CCS2",
    "ccs type 2": "CCS2",
    "ccs2": "CCS2",
    "ccs combo 2": "CCS2",
    "iec 62196-3 ccs": "CCS2",
    "ccs (type 1)": "CCS1",
    "ccs type 1": "CCS1",
    "ccs1": "CCS1",
    "sae combo": "CCS1",
    "type 2 (socket only)": "Type2",
    "type 2 (tethered connector)": "Type2",
    "type 2": "Type2",
    "type2": "Type2",
    "mennekes": "Type2",
    "type 1 (j1772)": "Type1",
    "type 1": "Type1",
    "type1": "Type1",
    "j1772": "Type1",
    "chademo": "CHAdeMO",
    "tesla (model s/x)": "NACS",
    "tesla (roadster)": "NACS",
    "nacs": "NACS",
    "nacs / tesla": "NACS",
    "j3400": "NACS",
    "gb/t dc": "GB/T",
    "gb/t ac": "GB/T",
    "gb/t": "GB/T",
    "bharat dc-001": "BharatDC001",
    "bharat ac-001": "BharatAC001",
}

# OCM ConnectionTypeID mapping (subset of common IDs from OCM reference data)
_OCM_CONNECTION_ID_MAP: dict[int, str] = {
    1: "Type1",
    2: "CHAdeMO",
    25: "Type2",
    27: "NACS",
    32: "CCS1",
    33: "CCS2",
    1036: "Type2",
    1042: "GB/T",
}

# OCM StatusTypeID mapping
_OCM_STATUS_ID_MAP: dict[int, OperationalStatus] = {
    50: "operational",
    75: "temporarily_unavailable",  # Partly Operational
    100: "temporarily_unavailable",  # Not Operational
    150: "planned",
    200: "decommissioned",
    210: "temporarily_unavailable",
}


def normalize_connector_name(raw_name: Optional[str], connection_type_id: Optional[int] = None) -> str:
    """Return a canonical connector label from a raw title or OCM ConnectionTypeID."""
    if connection_type_id is not None and connection_type_id in _OCM_CONNECTION_ID_MAP:
        return _OCM_CONNECTION_ID_MAP[connection_type_id]
    if not raw_name:
        return "Unknown"
    cleaned = raw_name.strip().lower()
    if cleaned in _CONNECTOR_ALIASES:
        return _CONNECTOR_ALIASES[cleaned]
    for alias, canonical in _CONNECTOR_ALIASES.items():
        if alias in cleaned:
            return canonical
    return raw_name.strip()


def _infer_current_type(conn: dict[str, Any], canonical: str) -> CurrentType:
    ct = conn.get("CurrentType") or {}
    title = (ct.get("Title") or "").upper()
    if "DC" in title:
        return "DC"
    if "AC" in title:
        return "AC"
    if canonical in {"CCS1", "CCS2", "CHAdeMO", "BharatDC001"}:
        return "DC"
    if canonical in {"Type1", "Type2", "BharatAC001"}:
        return "AC"
    power_kw = conn.get("PowerKW")
    if isinstance(power_kw, (int, float)) and power_kw >= 25.0:
        return "DC"
    return "unknown"


def _map_operational_status(
    status_type: Optional[dict[str, Any]],
    status_type_id: Optional[int] = None,
) -> OperationalStatus:
    sid = status_type_id if status_type_id is not None else (status_type.get("ID") if status_type else None)
    if sid is not None and sid in _OCM_STATUS_ID_MAP:
        return _OCM_STATUS_ID_MAP[sid]
    if not status_type:
        return "unknown"
    if status_type.get("IsOperational") is True:
        return "operational"
    if status_type.get("IsOperational") is False:
        return "temporarily_unavailable"
    return "unknown"


def _parse_iso_datetime(value: Optional[str]) -> Optional[datetime]:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


def _build_address(addr: dict[str, Any]) -> str:
    parts = [
        addr.get("AddressLine1"),
        addr.get("Town"),
        addr.get("StateOrProvince"),
        addr.get("Postcode"),
    ]
    return ", ".join(p.strip() for p in parts if isinstance(p, str) and p.strip())


def normalize_ocm_poi(
    poi: dict[str, Any],
    availability_source: AvailabilitySource = "ocm_static_listing",
) -> Optional[Charger]:
    """Convert one raw Open Charge Map POI JSON object into a canonical Charger."""
    addr = poi.get("AddressInfo") or {}
    lat = addr.get("Latitude")
    lon = addr.get("Longitude")
    if lat is None or lon is None:
        return None

    raw_connections = poi.get("Connections") or []
    connectors: list[ConnectorInfo] = []
    max_power_kw = 0.0
    total_points = 0

    for conn in raw_connections:
        conn_type_obj = conn.get("ConnectionType") or {}
        raw_title = conn_type_obj.get("Title")
        conn_type_id = conn.get("ConnectionTypeID") or conn_type_obj.get("ID")
        canonical = normalize_connector_name(raw_title, conn_type_id)
        if not raw_title:
            raw_title = canonical if canonical != "Unknown" else f"OCM-ID-{conn_type_id}"
        power_kw = conn.get("PowerKW")
        if power_kw is not None:
            try:
                power_kw = float(power_kw)
                max_power_kw = max(max_power_kw, power_kw)
            except (TypeError, ValueError):
                power_kw = None
        qty = conn.get("Quantity")
        quantity = int(qty) if isinstance(qty, (int, float)) and qty >= 1 else 1
        total_points += quantity

        connectors.append(
            ConnectorInfo(
                type=canonical,
                raw_type=raw_title,
                power_kw=power_kw,
                current_type=_infer_current_type(conn, canonical),
                quantity=quantity,
            )
        )

    if total_points == 0:
        num_pts = poi.get("NumberOfPoints")
        total_points = int(num_pts) if isinstance(num_pts, (int, float)) and num_pts >= 1 else 1

    operator_info = poi.get("OperatorInfo") or {}
    operator_name = operator_info.get("Title") or "Unknown Operator"
    poi_id = poi.get("ID")
    name = addr.get("Title") or f"Charging Station {poi_id}"

    note = (
        "Operational status comes from Open Charge Map listing; "
        "live connector availability is not confirmed."
        if availability_source == "ocm_static_listing"
        else "Loaded from local cached OCM snapshot because live OCM data was unavailable; "
        "live connector availability is not confirmed."
    )

    last_verified = _parse_iso_datetime(
        poi.get("DateLastStatusUpdate") or poi.get("DateLastVerified")
    )

    return Charger(
        id=f"ocm-{poi_id}",
        name=name,
        operator=operator_name,
        address=_build_address(addr),
        location=Location(lat=float(lat), lon=float(lon)),
        connectors=connectors,
        max_power_kw=round(max_power_kw, 2),
        total_points=total_points,
        operational_status=_map_operational_status(
            poi.get("StatusType"),
            poi.get("StatusTypeID"),
        ),
        live_availability_status="unknown",
        available_connectors_live=None,
        availability_source=availability_source,
        availability_note=note,
        last_verified_at=last_verified,
    )


def filter_compatible_connectors(
    charger: Charger,
    supported_connectors: list[str],
    min_power_kw: Optional[float] = None,
) -> list[ConnectorInfo]:
    """Return connectors on `charger` that match the vehicle's supported connector types."""
    allowed = {normalize_connector_name(c) for c in supported_connectors}
    matched: list[ConnectorInfo] = []
    for conn in charger.connectors:
        if conn.type not in allowed:
            continue
        if min_power_kw is not None and (conn.power_kw is None or conn.power_kw < min_power_kw):
            continue
        matched.append(conn)
    return matched
