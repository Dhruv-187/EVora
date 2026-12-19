from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, Field

OperationalStatus = Literal[
    "operational",
    "temporarily_unavailable",
    "planned",
    "decommissioned",
    "unknown",
]

LiveAvailabilityStatus = Literal[
    "available",
    "occupied",
    "out_of_service",
    "unknown",
]

AvailabilitySource = Literal[
    "ocpi_live",
    "ocm_static_listing",
    "ocm_cached_snapshot",
    "unavailable",
]

CurrentType = Literal["DC", "AC", "unknown"]


class Location(BaseModel):
    lat: float = Field(..., ge=-90.0, le=90.0)
    lon: float = Field(..., ge=-180.0, le=180.0)


class ConnectorInfo(BaseModel):
    type: str = Field(..., description="Canonical connector label, e.g. CCS2, Type2, CHAdeMO")
    raw_type: str = Field(..., description="Original connector label from upstream data")
    power_kw: Optional[float] = Field(default=None, ge=0.0)
    current_type: CurrentType = "unknown"
    quantity: int = Field(default=1, ge=1)


class Charger(BaseModel):
    id: str
    name: str
    operator: str = "Unknown Operator"
    address: str = ""
    location: Location
    connectors: list[ConnectorInfo] = Field(default_factory=list)
    max_power_kw: float = Field(default=0.0, ge=0.0)
    total_points: int = Field(default=1, ge=1)

    # Guardrail: static operational listings and live availability are strictly separated.
    operational_status: OperationalStatus = "unknown"
    live_availability_status: LiveAvailabilityStatus = "unknown"
    available_connectors_live: Optional[int] = Field(default=None, ge=0)
    availability_source: AvailabilitySource = "ocm_static_listing"
    availability_note: str = (
        "Operational status comes from Open Charge Map listing; "
        "live connector availability is not confirmed."
    )
    last_verified_at: Optional[datetime] = None


class ChargersQueryEcho(BaseModel):
    lat: Optional[float] = None
    lon: Optional[float] = None
    radius_km: Optional[float] = None
    bbox: Optional[list[float]] = None
    connectors: Optional[list[str]] = None
    min_power_kw: Optional[float] = None
    operational_only: bool = True
    require_live_availability: bool = False


class ChargersMeta(BaseModel):
    total_returned: int
    static_source: str
    live_feed_active: bool
    fetched_at: datetime
    cache_hit: bool = False
    warnings: list[str] = Field(default_factory=list)


class ChargersResponse(BaseModel):
    query: ChargersQueryEcho
    meta: ChargersMeta
    chargers: list[Charger]
