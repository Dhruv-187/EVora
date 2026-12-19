"""Schemas for the unified Member 1 + Member 2 route-and-charging planner."""

from datetime import datetime
from typing import Optional

from pydantic import BaseModel, Field

from app.schemas.route_match import AlongRouteResponse, VehicleSpec
from app.schemas.routes import (
    LocationInput,
    ResolvedLocation,
    RouteAlternative,
    RouteDataSource,
    RouteProfile,
)
from app.schemas.schedule import ScheduleResponse


class PlanWithChargingRequest(BaseModel):
    origin: LocationInput
    destination: LocationInput
    waypoints: list[LocationInput] = Field(default_factory=list)
    profile: RouteProfile = "driving-car"
    max_alternatives: int = Field(default=3, ge=1, le=5)
    optimize_waypoint_order: bool = False

    vehicle: VehicleSpec
    corridor_km: float = Field(default=5.0, gt=0.0, le=50.0)
    energy_required_kwh: Optional[float] = Field(default=None, ge=0.0)
    max_backups_per_primary: int = Field(default=2, ge=0, le=5)
    charger_efficiency: float = Field(default=0.90, gt=0.5, le=1.0)
    min_power_kw: Optional[float] = Field(default=None, ge=0.0)
    operational_only: bool = True
    include_road_detours: bool = True

    # Optional: when provided alongside arrival_time/latest_departure_time, proposes a conflict-free slot
    include_schedule: bool = False
    arrival_time: Optional[datetime] = None
    latest_departure_time: Optional[datetime] = None
    turnaround_buffer_min: int = Field(default=5, ge=0, le=60)


class IntegratedRoutePlan(BaseModel):
    route: RouteAlternative
    charging: AlongRouteResponse
    estimated_total_duration_min: float = Field(
        ...,
        description="route.duration_min + primary road detour extra_duration_min + charge duration.",
    )
    has_compatible_charger: bool
    has_backup_charger: bool


class PlanWithChargingResponse(BaseModel):
    origin_resolved: ResolvedLocation
    destination_resolved: ResolvedLocation
    waypoints_resolved: list[ResolvedLocation] = Field(default_factory=list)
    profile: RouteProfile
    route_data_source: RouteDataSource
    recommended_route_id: Optional[str] = None
    plans: list[IntegratedRoutePlan]
    proposed_schedule: Optional[ScheduleResponse] = None
    warnings: list[str] = Field(default_factory=list)
