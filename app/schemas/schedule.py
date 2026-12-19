from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, Field

from app.schemas.charger import AvailabilitySource, Charger


class ChargingJob(BaseModel):
    job_id: str
    vehicle_id: str
    route_id: Optional[str] = None
    arrival_time: datetime
    latest_departure_time: datetime
    current_soc_pct: float = Field(..., ge=0.0, le=100.0)
    target_soc_pct: float = Field(default=80.0, ge=0.0, le=100.0)
    battery_capacity_kwh: float = Field(..., gt=0.0)
    max_dc_power_kw: float = Field(default=50.0, gt=0.0)
    max_ac_power_kw: float = Field(default=11.0, gt=0.0)
    supported_connectors: list[str] = Field(..., min_length=1)
    energy_needed_kwh: Optional[float] = Field(default=None, ge=0.0)
    priority: int = Field(default=1, ge=1, le=5, description="1 = highest priority")
    candidate_station_ids: list[str] = Field(..., min_length=1)


class ScheduleRequest(BaseModel):
    jobs: list[ChargingJob] = Field(..., min_length=1)
    station_catalog: list[Charger] = Field(
        default_factory=list,
        description="Optional inline station definitions; if omitted, uses cached stations.",
    )
    turnaround_buffer_min: int = Field(default=5, ge=0, le=60)
    charger_efficiency: float = Field(default=0.90, gt=0.5, le=1.0)
    allow_backup_reassignment: bool = True


class ScheduledSession(BaseModel):
    job_id: str
    vehicle_id: str
    route_id: Optional[str] = None
    station_id: str
    station_name: str
    connector_type: str
    slot_index: int = Field(..., ge=0, description="Zero-based connector bay index at station")
    start_time: datetime
    end_time: datetime
    duration_min: float
    energy_delivered_kwh: float
    estimated_end_soc_pct: float
    effective_power_kw: float
    was_delayed_min: float
    used_backup_station: bool
    availability_source: AvailabilitySource


class UnscheduledJob(BaseModel):
    job_id: str
    vehicle_id: str
    reason: Literal[
        "no_compatible_station",
        "window_too_short",
        "all_slots_occupied",
        "invalid_time_window",
    ]
    detail: str


class StationUtilization(BaseModel):
    station_id: str
    station_name: str
    sessions_count: int
    total_kwh_scheduled: float
    total_busy_minutes: float
    peak_concurrent_connectors: int


class ScheduleResponse(BaseModel):
    scheduled_sessions: list[ScheduledSession]
    unscheduled_jobs: list[UnscheduledJob]
    conflicts_prevented: int
    conflict_notes: list[str] = Field(default_factory=list)
    station_utilization: list[StationUtilization] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
