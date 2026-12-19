"""Pydantic request and response schemas for Member 1 (Route Intelligence API)."""

from typing import Literal, Optional

from pydantic import BaseModel, Field, model_validator

from app.schemas.route_match import GeoJSONLineString

RouteProfile = Literal["driving-car", "driving-hgv", "cycling-electric"]
RouteDataSource = Literal["openrouteservice", "estimated_fallback"]
GeocodeSource = Literal["provided_coords", "nominatim", "fallback_gazetteer"]


class LocationInput(BaseModel):
    """Accepts either an address string (geocoded) or explicit [lon, lat] coordinates."""

    id: Optional[str] = None
    address: Optional[str] = None
    lat: Optional[float] = Field(default=None, ge=-90.0, le=90.0)
    lon: Optional[float] = Field(default=None, ge=-180.0, le=180.0)

    @model_validator(mode="after")
    def require_address_or_coords(self) -> "LocationInput":
        has_coords = self.lat is not None and self.lon is not None
        has_address = bool(self.address and self.address.strip())
        if not has_coords and not has_address:
            raise ValueError("Provide either (lat and lon) or a non-empty address.")
        return self


class ResolvedLocation(BaseModel):
    id: Optional[str] = None
    lon: float = Field(..., ge=-180.0, le=180.0)
    lat: float = Field(..., ge=-90.0, le=90.0)
    label: str
    source: GeocodeSource


class RouteAlternative(BaseModel):
    route_id: str
    rank: int = Field(..., ge=1)
    distance_km: float = Field(..., ge=0.0)
    duration_min: float = Field(..., ge=0.0)
    waypoint_order: list[int] = Field(default_factory=list)
    geometry: GeoJSONLineString
    summary: str


class RouteAlternativesRequest(BaseModel):
    origin: LocationInput
    destination: LocationInput
    waypoints: list[LocationInput] = Field(default_factory=list)
    profile: RouteProfile = "driving-car"
    max_alternatives: int = Field(default=3, ge=1, le=5)
    optimize_waypoint_order: bool = False


class RouteAlternativesResponse(BaseModel):
    origin_resolved: ResolvedLocation
    destination_resolved: ResolvedLocation
    waypoints_resolved: list[ResolvedLocation] = Field(default_factory=list)
    profile: RouteProfile
    data_source: RouteDataSource
    routes: list[RouteAlternative]
    warnings: list[str] = Field(default_factory=list)


class RouteMatrixRequest(BaseModel):
    locations: list[LocationInput] = Field(..., min_length=2, max_length=25)
    profile: RouteProfile = "driving-car"
    sources: Optional[list[int]] = None
    destinations: Optional[list[int]] = None
    compute_tsp_order: bool = True


class SuggestedStopOrder(BaseModel):
    order_indices: list[int]
    order_ids: list[str]
    total_distance_km: float
    total_duration_min: float
    algorithm: str


class RouteMatrixResponse(BaseModel):
    locations_resolved: list[ResolvedLocation]
    profile: RouteProfile
    data_source: RouteDataSource
    distance_matrix_km: list[list[Optional[float]]]
    duration_matrix_min: list[list[Optional[float]]]
    suggested_stop_order: Optional[SuggestedStopOrder] = None
    warnings: list[str] = Field(default_factory=list)


class LegSummary(BaseModel):
    distance_km: float = Field(..., ge=0.0)
    duration_min: float = Field(..., ge=0.0)


class RouteDetourRequest(BaseModel):
    origin: LocationInput
    destination: LocationInput
    charger_station_id: str
    charger_location: LocationInput
    profile: RouteProfile = "driving-car"
    include_geometry: bool = True


class RouteDetourResponse(BaseModel):
    charger_station_id: str
    origin_resolved: ResolvedLocation
    destination_resolved: ResolvedLocation
    charger_resolved: ResolvedLocation
    profile: RouteProfile
    data_source: RouteDataSource
    baseline_distance_km: float
    baseline_duration_min: float
    detour_total_distance_km: float
    detour_total_duration_min: float
    extra_distance_km: float
    extra_duration_min: float
    leg_to_charger: LegSummary
    leg_from_charger: LegSummary
    detour_geometry: Optional[GeoJSONLineString] = None
    warnings: list[str] = Field(default_factory=list)
