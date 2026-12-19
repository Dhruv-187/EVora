from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator

from app.schemas.charger import Charger, ConnectorInfo


class GeoJSONLineString(BaseModel):
    type: Literal["LineString"] = "LineString"
    coordinates: list[list[float]] = Field(
        ...,
        min_length=2,
        description="GeoJSON coordinate pairs in [lon, lat] order.",
    )

    @field_validator("coordinates")
    @classmethod
    def validate_pairs(cls, coords: list[list[float]]) -> list[list[float]]:
        for pt in coords:
            if len(pt) < 2:
                raise ValueError("Each coordinate must contain [lon, lat].")
            lon, lat = pt[0], pt[1]
            if not (-180.0 <= lon <= 180.0 and -90.0 <= lat <= 90.0):
                raise ValueError(f"Coordinate out of bounds: [{lon}, {lat}]")
        return coords


class VehicleSpec(BaseModel):
    vehicle_id: str
    battery_capacity_kwh: float = Field(..., gt=0.0)
    max_dc_power_kw: float = Field(default=50.0, gt=0.0)
    max_ac_power_kw: float = Field(default=11.0, gt=0.0)
    supported_connectors: list[str] = Field(..., min_length=1)
    current_soc_pct: float = Field(default=30.0, ge=0.0, le=100.0)
    target_soc_pct: float = Field(default=80.0, ge=0.0, le=100.0)


class RoadDetourSummary(BaseModel):
    baseline_distance_km: float
    baseline_duration_min: float
    extra_distance_km: float
    extra_duration_min: float
    data_source: str


class AlongRouteRequest(BaseModel):
    route_id: str
    geometry: GeoJSONLineString
    corridor_km: float = Field(default=5.0, gt=0.0, le=50.0)
    vehicle: VehicleSpec
    energy_required_kwh: Optional[float] = Field(default=None, ge=0.0)
    max_backups_per_primary: int = Field(default=2, ge=0, le=5)
    charger_efficiency: float = Field(default=0.90, gt=0.5, le=1.0)
    operational_only: bool = True
    min_power_kw: Optional[float] = Field(default=None, ge=0.0)
    include_road_detours: bool = Field(
        default=False,
        description="When true, calls Member 1 detour service for primary/backup stations.",
    )
    profile: Literal["driving-car", "driving-hgv", "cycling-electric"] = "driving-car"


class RankedRouteCharger(BaseModel):
    charger: Charger
    distance_from_route_km: float = Field(
        ..., description="Straight-line perpendicular distance from route corridor (km)."
    )
    distance_along_route_km: float = Field(
        ..., description="Distance from route start to nearest projected point (km)."
    )
    compatible_connectors: list[ConnectorInfo]
    best_connector_type: str
    effective_power_kw: float
    energy_to_deliver_kwh: float
    estimated_charge_duration_min: float
    estimated_end_soc_pct: float
    role_score: float = Field(..., ge=0.0, le=100.0)
    is_live_verified: bool = False
    road_detour: Optional[RoadDetourSummary] = None
    detour_note: str = (
        "distance_from_route_km is straight-line corridor distance; "
        "enable include_road_detours or call POST /routes/detour for road detour estimates."
    )


class AlongRouteResponse(BaseModel):
    route_id: str
    route_length_km: float
    corridor_km: float
    total_compatible_stations: int
    primary_station: Optional[RankedRouteCharger] = None
    backup_stations: list[RankedRouteCharger] = Field(default_factory=list)
    stations: list[RankedRouteCharger] = Field(default_factory=list)
    live_feed_active: bool = False
    warnings: list[str] = Field(default_factory=list)
