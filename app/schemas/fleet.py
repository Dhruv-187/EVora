"""Pydantic schemas for Member 4: Fleet Optimization, Reliability & Resilience."""

from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, Field

from app.schemas.route_match import GeoJSONLineString
from app.schemas.routes import LocationInput, RouteProfile
from app.schemas.schedule import ScheduleResponse

EnergySource = Literal["mathematical_fallback", "member3_ml"]
SolverStatus = Literal["OPTIMAL", "FEASIBLE", "GREEDY_FALLBACK"]


class FleetVehicle(BaseModel):
    vehicle_id: str
    battery_capacity_kwh: float = Field(..., gt=0.0)
    current_soc_pct: float = Field(..., ge=0.0, le=100.0)
    min_reserve_soc_pct: float = Field(default=15.0, ge=5.0, le=50.0)
    target_charge_soc_pct: float = Field(default=80.0, ge=20.0, le=100.0)
    max_payload_kg: float = Field(default=1000.0, gt=0.0)
    consumption_kwh_per_km: float = Field(default=0.22, gt=0.05, le=2.5)
    max_dc_power_kw: float = Field(default=60.0, gt=0.0)
    max_ac_power_kw: float = Field(default=11.0, gt=0.0)
    supported_connectors: list[str] = Field(default_factory=lambda: ["CCS2"])


class DeliveryOrder(BaseModel):
    order_id: str
    origin: LocationInput
    destination: LocationInput
    payload_kg: float = Field(default=0.0, ge=0.0)
    priority: int = Field(default=1, ge=1, le=5, description="1 = highest priority")
    deadline_min: Optional[float] = Field(default=None, gt=0.0)
    arrival_time: Optional[datetime] = None
    latest_departure_time: Optional[datetime] = None


class ResilienceBreakdown(BaseModel):
    battery_margin: float = Field(..., ge=0.0, le=30.0)
    backup_diversity: float = Field(..., ge=0.0, le=25.0)
    detour_efficiency: float = Field(..., ge=0.0, le=20.0)
    deadline_buffer: float = Field(..., ge=0.0, le=15.0)
    operational_confidence: float = Field(..., ge=0.0, le=10.0)


class RouteReliabilityEvaluation(BaseModel):
    route_id: str
    distance_km: float
    duration_min: float
    estimated_energy_kwh: float
    arrival_soc_without_charge_pct: float
    is_battery_feasible: bool
    is_deadline_feasible: bool
    needs_mandatory_charging: bool
    needs_preventive_charging: bool
    preventive_charge_reason: Optional[str] = None
    primary_charger_id: Optional[str] = None
    reachable_backup_ids: list[str] = Field(default_factory=list)
    extra_detour_km: float = 0.0
    extra_detour_min: float = 0.0
    estimated_charge_duration_min: float = 0.0
    total_trip_duration_min: float
    resilience_score: float = Field(..., ge=0.0, le=100.0)
    score_breakdown: ResilienceBreakdown
    geometry: GeoJSONLineString
    explanation: str


class RouteReliabilityRequest(BaseModel):
    vehicle: FleetVehicle
    origin: LocationInput
    destination: LocationInput
    payload_kg: float = Field(default=0.0, ge=0.0)
    deadline_min: Optional[float] = Field(default=None, gt=0.0)
    traffic_factor: float = Field(default=1.0, ge=0.7, le=2.0)
    profile: RouteProfile = "driving-car"
    max_alternatives: int = Field(default=3, ge=1, le=5)
    corridor_km: float = Field(default=5.0, gt=0.0, le=50.0)
    exclude_station_ids: list[str] = Field(default_factory=list)


class RouteReliabilityResponse(BaseModel):
    vehicle_id: str
    energy_source: EnergySource
    recommended_route_id: Optional[str] = None
    route_evaluations: list[RouteReliabilityEvaluation]
    warnings: list[str] = Field(default_factory=list)


class FleetOptimizeRequest(BaseModel):
    vehicles: list[FleetVehicle] = Field(..., min_length=1)
    orders: list[DeliveryOrder] = Field(..., min_length=1)
    profile: RouteProfile = "driving-car"
    max_alternatives: int = Field(default=3, ge=1, le=5)
    corridor_km: float = Field(default=5.0, gt=0.0, le=50.0)
    traffic_factor: float = Field(default=1.0, ge=0.7, le=2.0)
    allow_preventive_charging: bool = True
    turnaround_buffer_min: int = Field(default=5, ge=0, le=60)
    max_orders_per_vehicle: int = Field(default=1, ge=1, le=5)


class FleetAssignment(BaseModel):
    order_id: str
    vehicle_id: str
    route_id: str
    origin: LocationInput
    destination: LocationInput
    payload_kg: float = 0.0
    deadline_min: Optional[float] = None
    route_geometry: GeoJSONLineString
    distance_km: float
    duration_min: float
    estimated_energy_kwh: float
    predicted_arrival_soc_pct: float
    needs_mandatory_charging: bool
    needs_preventive_charging: bool
    primary_station_id: Optional[str] = None
    backup_station_ids: list[str] = Field(default_factory=list)
    extra_detour_km: float = 0.0
    extra_detour_min: float = 0.0
    estimated_charge_duration_min: float = 0.0
    total_trip_duration_min: float
    resilience_score: float
    selection_explanation: str


class UnassignedOrder(BaseModel):
    order_id: str
    reason: Literal[
        "payload_exceeded",
        "insufficient_battery",
        "deadline_infeasible",
        "no_vehicle_available",
    ]
    detail: str


class FleetSummary(BaseModel):
    total_orders: int
    assigned_count: int
    unassigned_count: int
    total_distance_km: float
    total_energy_kwh: float
    average_resilience_score: float
    preventive_charges_recommended: int
    solver_status: SolverStatus


class FleetOptimizeResponse(BaseModel):
    energy_source: EnergySource
    assignments: list[FleetAssignment]
    unassigned_orders: list[UnassignedOrder]
    charging_schedule: Optional[ScheduleResponse] = None
    fleet_summary: FleetSummary
    warnings: list[str] = Field(default_factory=list)


class ResilienceSimulateRequest(BaseModel):
    assignments: list[FleetAssignment] = Field(..., min_length=1)
    failed_station_ids: list[str] = Field(..., min_length=1)
    vehicles: list[FleetVehicle] = Field(..., min_length=1)
    corridor_km: float = Field(default=5.0, gt=0.0, le=50.0)
    profile: RouteProfile = "driving-car"


class AffectedAssignmentImpact(BaseModel):
    order_id: str
    vehicle_id: str
    old_station_id: str
    backup_reachable: bool
    recommended_backup_id: Optional[str] = None
    extra_detour_km: float = 0.0
    extra_duration_min: float = 0.0
    resilience_drop: float = 0.0
    impact_status: Literal["rerouted_to_backup", "at_risk", "stranded"]
    explanation: str


class ResilienceSimulateResponse(BaseModel):
    failed_station_ids: list[str]
    affected_assignments: list[AffectedAssignmentImpact]
    unaffected_count: int
    rerouted_count: int
    stranded_count: int
    summary_explanation: str


class FleetReplanRequest(BaseModel):
    assignments: list[FleetAssignment] = Field(..., min_length=1)
    failed_station_ids: list[str] = Field(..., min_length=1)
    vehicles: list[FleetVehicle] = Field(..., min_length=1)
    corridor_km: float = Field(default=5.0, gt=0.0, le=50.0)
    traffic_factor: float = Field(default=1.0, ge=0.7, le=2.0)
    profile: RouteProfile = "driving-car"
    turnaround_buffer_min: int = Field(default=5, ge=0, le=60)


class ReplannedAssignment(BaseModel):
    assignment: FleetAssignment
    was_replanned: bool
    previous_station_id: Optional[str] = None
    new_station_id: Optional[str] = None
    resilience_delta: float = 0.0
    replan_explanation: str


class UnresolvedAssignment(BaseModel):
    order_id: str
    vehicle_id: str
    reason: str


class FleetReplanResponse(BaseModel):
    failed_station_ids: list[str]
    energy_source: EnergySource
    replanned_assignments: list[ReplannedAssignment]
    unresolved_assignments: list[UnresolvedAssignment]
    updated_charging_schedule: Optional[ScheduleResponse] = None
    warnings: list[str] = Field(default_factory=list)
