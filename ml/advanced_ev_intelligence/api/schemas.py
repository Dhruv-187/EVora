"""Pydantic v2 request and response schemas for EVora Advanced ML & backward-compatible endpoints."""

from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional, Union

from pydantic import BaseModel, Field


# ---- Backward-Compatible + Dual-Contract Schemas ----

class LegacyEnergyPredictRequest(BaseModel):
    vehicle_type: Optional[str] = None
    distance_km: float = Field(..., gt=0.01)
    avg_speed_kmh: float = Field(default=42.0, gt=2.0)
    duration_min: Optional[float] = Field(default=None, gt=0.1)
    elevation_gain_m: float = Field(default=15.0, ge=0.0)
    elevation_loss_m: float = Field(default=15.0, ge=0.0)
    ambient_temp_c: float = Field(default=18.0)
    hvac_power_kw: float = Field(default=0.7, ge=0.0)
    vehicle_weight_kg: float = Field(default=1650.0, gt=300.0)
    start_soc_pct: float = Field(default=75.0, ge=0.0, le=100.0)
    stop_ratio: float = Field(default=0.12, ge=0.0, le=0.95)
    historical_trips: Optional[List[Dict[str, Any]]] = None


class LegacyEnergyPredictResponse(BaseModel):
    predicted_energy_kwh: float
    prediction_source: str
    advanced_ml_flag_enabled: bool
    model: Optional[str] = None
    vehicle_type: Optional[str] = None
    distance_km: Optional[float] = None
    duration_min: Optional[float] = None
    energy_margin_kwh: Optional[float] = None
    conservative_energy_kwh: Optional[float] = None
    consumption_kwh_per_100km: Optional[float] = None
    historical_trips_used: Optional[int] = None
    within_training_range: Optional[bool] = None
    warnings: List[str] = Field(default_factory=list)


class LegacyBatteryAnalyzeRequest(BaseModel):
    vehicle_id: str = "EV-001"
    model_name: str = "Fleet EV"
    nominal_capacity_kwh: float = Field(..., gt=5.0)
    usable_capacity_ratio: float = Field(default=0.92, gt=0.5, le=1.0)
    current_soc_pct: float = Field(..., ge=0.0, le=100.0)
    reserve_soc_pct: float = Field(default=15.0, ge=0.0, le=50.0)
    measured_soh_pct: Optional[float] = Field(default=None, ge=40.0, le=105.0)


class FrontendBatteryAnalyzeRequest(BaseModel):
    vehicle_type: str = "Roewe E50"
    battery_capacity_kwh: float = Field(..., gt=1.0)
    soc: float = Field(..., ge=0.0, le=100.0)
    soh: float = Field(default=100.0, gt=0.0, le=105.0)
    reserve_soc: float = Field(default=15.0, ge=0.0, le=95.0)
    distance_km: float = Field(..., gt=0.01)
    duration_min: float = Field(..., gt=0.1)
    historical_trips: Optional[List[Dict[str, Any]]] = None


class CommercialBatteryAnalyzeRequest(BaseModel):
    battery_capacity_kwh: float = Field(..., gt=1.0)
    soc: float = Field(..., ge=0.0, le=100.0)
    soh: float = Field(default=100.0, gt=0.0, le=105.0)
    distance_km: float = Field(..., gt=0.01)
    duration_min: float = Field(..., gt=0.1)
    reserve_soc: float = Field(default=15.0, ge=0.0, le=95.0)


class ChargingEstimateRequest(BaseModel):
    required_energy_kwh: float = Field(..., ge=0.0)
    charger_power_kw: float = Field(..., gt=0.1)
    vehicle_max_charging_power_kw: float = Field(..., gt=0.1)
    charging_efficiency: float = Field(default=0.9, gt=0.1, le=1.0)


class ChargingProgressRequest(BaseModel):
    usable_capacity_kwh: float = Field(..., gt=0.5)
    initial_soc: float = Field(..., ge=0.0, le=100.0)
    target_soc: float = Field(..., gt=0.0, le=100.0)
    charger_power_kw: float = Field(..., gt=0.1)
    vehicle_max_charging_power_kw: float = Field(..., gt=0.1)
    elapsed_minutes: float = Field(..., ge=0.0)
    efficiency: float = Field(default=0.9, gt=0.1, le=1.0)


class GatewayTelemetryRequest(BaseModel):
    vehicle_id: str = Field(..., min_length=1)
    timestamp: str
    soc: float = Field(..., ge=0.0, le=100.0)
    soh: Optional[float] = Field(default=None, gt=0.0, le=105.0)
    voltage_v: Optional[float] = Field(default=None, gt=0.0)
    current_a: Optional[float] = None
    battery_temperature_c: Optional[float] = None
    charging_power_kw: Optional[float] = Field(default=None, ge=0.0)
    charging_status: Literal["charging", "discharging", "idle", "unknown"] = "unknown"
    source: Literal["manual", "vehicle_gateway", "oem_api"] = "manual"


# ---- Advanced Versioned Endpoints (Section 10) ----

class AdvancedEnergyRequest(BaseModel):
    vehicle_id: str = "EV-FLEET-01"
    vehicle_class: Literal[
        "passenger_bev",
        "phev_electric_mode",
        "light_commercial_van",
        "heavy_electric_truck_ehgv",
    ] = "light_commercial_van"
    distance_km: float = Field(..., gt=0.05)
    duration_min: Optional[float] = Field(default=None, gt=0.1)
    avg_speed_kmh: float = Field(default=45.0, gt=2.0)
    max_speed_kmh: Optional[float] = Field(default=None, gt=2.0)
    std_speed_kmh: float = Field(default=12.0, ge=0.0)
    pos_accel_mean_mps2: float = Field(default=0.50, ge=0.0)
    neg_decel_mean_mps2: float = Field(default=0.52, ge=0.0)
    pke_per_km: Optional[float] = Field(default=None, ge=0.0)
    stop_ratio: float = Field(default=0.12, ge=0.0, le=0.95)
    elevation_gain_m: float = Field(default=15.0, ge=0.0)
    elevation_loss_m: float = Field(default=15.0, ge=0.0)
    curb_mass_kg: Optional[float] = Field(default=None, gt=350.0)
    payload_kg: Optional[float] = Field(default=None, ge=0.0)
    cd: Optional[float] = Field(default=None, gt=0.1, le=1.2)
    frontal_area_m2: Optional[float] = Field(default=None, gt=1.0, le=15.0)
    crr: Optional[float] = Field(default=None, gt=0.003, le=0.04)
    drivetrain_efficiency: Optional[float] = Field(default=None, gt=0.5, le=0.98)
    regen_efficiency: Optional[float] = Field(default=None, ge=0.0, le=0.90)
    aux_power_kw: Optional[float] = Field(default=None, ge=0.0)
    nominal_battery_kwh: Optional[float] = Field(default=None, gt=5.0)
    ambient_temp_c: float = Field(default=15.0)
    battery_temp_c: Optional[float] = None
    hvac_power_kw: float = Field(default=0.6, ge=0.0)
    headwind_mps: float = Field(default=0.0)
    start_soc_pct: float = Field(default=75.0, ge=0.0, le=100.0)
    intersections_per_km: float = Field(default=0.8, ge=0.0)
    nominal_coverage: float = Field(default=0.95, ge=0.80, le=0.99)
    use_kalman_adaptation: bool = True


class AdvancedEnergyResponse(BaseModel):
    model_name: str
    model_version: str
    prediction_source: str
    provenance_label: str
    physics_energy_kwh: float
    expected_energy_kwh: float
    conservative_energy_kwh: float
    energy_margin_kwh: float
    lower_quantile_energy_kwh: Optional[float] = None
    conditional_upper_quantile_kwh: Optional[float] = None
    conformal_correction_kwh: Optional[float] = None
    calibration_coverage: float
    calibration_sample_count: int
    training_domain_status: str
    within_training_range: bool
    vehicle_adaptation_status: str
    theta_vehicle: float
    n_verified_vehicle_trips: int = 0
    assumed_vehicle_parameters: List[str] = Field(default_factory=list)
    warnings: List[str] = Field(default_factory=list)


class BatteryAgingRequest(BaseModel):
    chemistry: str = Field(default="NMC", description="e.g. NMC, LFP, NCA, LCO")
    cell_format: str = Field(default="pouch", description="cylindrical_18650, prismatic, or pouch")
    current_equivalent_full_cycles: float = Field(default=250.0, ge=0.0)
    operating_temp_c: float = Field(default=25.0)
    charge_c_rate: float = Field(default=0.8, gt=0.01)
    discharge_c_rate: float = Field(default=0.5, gt=0.01)
    dod_pct: float = Field(default=65.0, ge=5.0, le=100.0)
    soc_mean_pct: float = Field(default=55.0, ge=5.0, le=98.0)
    vehicle_nominal_battery_kwh: float = Field(default=68.0, gt=5.0)
    trip_battery_energy_kwh: Optional[float] = Field(default=None, ge=0.0)
    pack_thermal_management: Literal[
        "active_liquid_bms", "active_air_bms", "passive_unmanaged"
    ] = "active_liquid_bms"
    pack_replacement_cost_per_kwh: Optional[float] = Field(default=None, gt=10.0)
    eol_soh_threshold_pct: float = Field(default=80.0, ge=50.0, le=95.0)


class BatteryAgingResponse(BaseModel):
    model_name: str
    model_version: str
    provenance_label: str
    calibrated: bool
    estimated_soh: Optional[float]
    estimated_capacity_fade: Optional[float]
    expected_remaining_capacity: Optional[float]
    incremental_trip_fade_pct: Optional[float]
    degradation_uncertainty: Optional[float]
    chemistry_domain_status: str
    battery_wear_cost: Optional[float]
    battery_wear_cost_uncertainty: Optional[float]
    assumptions: Dict[str, Any]
    warnings: List[str]


class RouteTCOCandidateSchema(BaseModel):
    route_id: str
    route_name: str
    distance_km: float = Field(..., gt=0.1)
    duration_min: float = Field(..., gt=0.5)
    avg_speed_kmh: float = Field(..., gt=2.0)
    elevation_gain_m: float = Field(default=15.0, ge=0.0)
    elevation_loss_m: float = Field(default=15.0, ge=0.0)
    stop_ratio: float = Field(default=0.12, ge=0.0, le=0.95)
    ambient_temp_c: float = Field(default=16.0)
    hvac_power_kw: float = Field(default=0.6, ge=0.0)
    resilience_score: float = Field(default=80.0, ge=0.0, le=100.0)
    charge_c_rate: float = Field(default=0.8, gt=0.01)
    discharge_c_rate: float = Field(default=0.5, gt=0.01)
    night_tariff_share: float = Field(default=0.0, ge=0.0, le=1.0)


class FleetTCOEvaluateRequest(BaseModel):
    vehicle_id: str = "EV-FLEET-01"
    vehicle_class: Literal[
        "passenger_bev",
        "phev_electric_mode",
        "light_commercial_van",
        "heavy_electric_truck_ehgv",
    ] = "light_commercial_van"
    curb_mass_kg: Optional[float] = None
    payload_kg: Optional[float] = 400.0
    nominal_battery_kwh: float = Field(default=68.0, gt=5.0)
    start_soc_pct: float = Field(default=80.0, ge=0.0, le=100.0)
    min_reserve_soc_pct: float = Field(default=12.0, ge=0.0, le=45.0)
    battery_chemistry: str = "NMC"
    cell_format: str = "pouch"
    current_equivalent_full_cycles: float = Field(default=250.0, ge=0.0)
    deadline_min: Optional[float] = Field(default=None, gt=1.0)
    electricity_tariff_per_kwh: float = Field(default=0.22, ge=0.0)
    charger_efficiency: float = Field(default=0.91, gt=0.5, le=1.0)
    pack_replacement_cost_per_kwh: float = Field(default=135.0, gt=10.0)
    eol_soh_threshold_pct: float = Field(default=80.0, ge=50.0, le=95.0)
    sla_penalty_per_late_min: float = Field(default=2.50, ge=0.0)
    routes: List[RouteTCOCandidateSchema] = Field(..., min_length=1)


class FleetTCOEvaluateResponse(BaseModel):
    electricity_cost: float
    estimated_battery_wear_cost: Optional[float]
    configured_sla_penalty: float
    total_estimated_cost: float
    uncertainty: float
    minimum_energy_route_id: Optional[str]
    fastest_feasible_route_id: Optional[str]
    minimum_estimated_tco_route_id: Optional[str]
    most_resilient_feasible_route_id: Optional[str]
    route_evaluations: List[Dict[str, Any]]
    assumptions: Dict[str, Any]
    warnings: List[str]


class VehicleAdaptationUpdateRequest(BaseModel):
    vehicle_id: str
    vehicle_class: Literal[
        "passenger_bev",
        "phev_electric_mode",
        "light_commercial_van",
        "heavy_electric_truck_ehgv",
    ] = "light_commercial_van"
    actual_battery_energy_kwh: Optional[float] = None
    distance_km: Optional[float] = None
    duration_min: Optional[float] = None
    avg_speed_kmh: Optional[float] = None
    elevation_gain_m: float = 0.0
    elevation_loss_m: float = 0.0
    ambient_temp_c: float = 15.0
    hvac_power_kw: float = 0.5
    curb_mass_kg: Optional[float] = None
    payload_kg: Optional[float] = None
    trip_timestamp_utc: Optional[str] = None
    energy_measurement_source: str = "verified_battery_sensor"
    is_synthetic_or_predicted: bool = False
    counter_frozen_or_corrupted: bool = False
    telemetry_stale_or_gapped: bool = False
