"""FastAPI router preserving legacy EVora contracts, frontend dual contracts, and Hybrid ML."""

from __future__ import annotations

from typing import Union

from fastapi import APIRouter, FastAPI, Query, WebSocket
from fastapi.middleware.cors import CORSMiddleware

from ml.advanced_ev_intelligence.api.compat_telemetry import (
    analyze_commercial_truck,
    analyze_frontend_battery,
    estimate_charging_duration,
    estimate_charging_progress,
    get_commercial_battery,
    get_commercial_charging,
    get_commercial_energy_history,
    get_commercial_summary,
    get_commercial_telemetry,
    get_latest_gateway_telemetry,
    get_model_info_payload,
    get_passenger_summary,
    get_passenger_telemetry,
    list_commercial_vehicles,
    list_passenger_vehicles,
    predict_frontend_energy,
    store_gateway_telemetry,
    stream_commercial_replay,
)
from ml.advanced_ev_intelligence.api.schemas import (
    AdvancedEnergyRequest,
    AdvancedEnergyResponse,
    BatteryAgingRequest,
    BatteryAgingResponse,
    ChargingEstimateRequest,
    ChargingProgressRequest,
    CommercialBatteryAnalyzeRequest,
    FleetTCOEvaluateRequest,
    FleetTCOEvaluateResponse,
    FrontendBatteryAnalyzeRequest,
    GatewayTelemetryRequest,
    LegacyBatteryAnalyzeRequest,
    LegacyEnergyPredictRequest,
    LegacyEnergyPredictResponse,
    VehicleAdaptationUpdateRequest,
)
from ml.advanced_ev_intelligence.battery_aging.aging_model import BatteryAgingPredictor
from ml.advanced_ev_intelligence.configs.settings import (
    ARTIFACTS_DIR,
    FEATURE_FLAG_ENV,
    MODEL_VERSION,
    TCODefaultConfig,
    is_advanced_ml_enabled,
)
from ml.advanced_ev_intelligence.conformal.conformal_quantile import (
    ConformalQuantileEnergyPredictor,
)
from ml.advanced_ev_intelligence.online_adapter.kalman_adapter import (
    OnlineVehicleKalmanAdapter,
    TripTelemetryObservation,
)
from ml.advanced_ev_intelligence.residual_model.hybrid_predictor import (
    HybridPhysicsResidualPredictor,
)
from ml.advanced_ev_intelligence.tco.tco_optimizer import (
    MultiObjectiveTCOOptimizer,
    RouteOptionInput,
)
from src.battery_monitor import BatterySpec, calculate_remaining_usable_capacity
from src.fleet_intelligence_service import EVBatteryIntelligenceService

router = APIRouter()


class _LazyRuntime:
    """Lazy-loads preserved Member 3 service and Advanced EVora predictors without retraining on startup."""

    def __init__(self) -> None:
        self._legacy_service: EVBatteryIntelligenceService | None = None
        self.kalman = OnlineVehicleKalmanAdapter()
        self.hybrid = HybridPhysicsResidualPredictor(kalman_adapter=self.kalman)
        self.conformal = ConformalQuantileEnergyPredictor(hybrid_predictor=self.hybrid)
        self.aging = BatteryAgingPredictor()
        self.tco = MultiObjectiveTCOOptimizer(
            conformal_predictor=self.conformal, aging_predictor=self.aging
        )

    def reload_artifacts(self) -> None:
        self.hybrid = HybridPhysicsResidualPredictor(kalman_adapter=self.kalman)
        self.conformal = ConformalQuantileEnergyPredictor(hybrid_predictor=self.hybrid)
        self.aging = BatteryAgingPredictor()
        self.tco = MultiObjectiveTCOOptimizer(
            conformal_predictor=self.conformal, aging_predictor=self.aging
        )

    @property
    def legacy_service(self) -> EVBatteryIntelligenceService | None:
        if self._legacy_service is None:
            try:
                self._legacy_service = EVBatteryIntelligenceService(model_choice="best")
            except FileNotFoundError:
                self._legacy_service = None
        return self._legacy_service


runtime = _LazyRuntime()


# ==================== HEALTH & MODEL METADATA ====================

@router.get("/health", tags=["System"])
def health_check() -> dict:
    return {
        "status": "ok",
        "service": "evora-ml-intelligence",
        "model_loaded": bool(
            runtime.conformal.is_loaded or runtime.hybrid.is_loaded or runtime.legacy_service is not None
        ),
        "model_version": MODEL_VERSION,
        "advanced_ml_enabled": is_advanced_ml_enabled(),
        "commercial_router_registered": True,
        "monitoring_router_registered": True,
    }


@router.get("/model/info", tags=["Machine Learning"])
def model_info() -> dict:
    return get_model_info_payload(runtime)


# ==================== DUAL-CONTRACT BACKWARD-COMPATIBLE ENDPOINTS ====================

@router.post("/energy/predict", response_model=LegacyEnergyPredictResponse, tags=["Legacy + Frontend Compat"])
def legacy_energy_predict(req: LegacyEnergyPredictRequest) -> LegacyEnergyPredictResponse:
    """Dual-contract predictor supporting both Member 3 legacy schema and frontend {vehicle_type, distance_km, duration_min, historical_trips}."""
    adv_flag = is_advanced_ml_enabled()
    dur = req.duration_min if req.duration_min is not None else (req.distance_km / req.avg_speed_kmh) * 60.0

    # If frontend supplies explicit vehicle_type or historical_trips, use calibrated frontend-compatible helper
    if req.vehicle_type is not None or req.historical_trips:
        res = predict_frontend_energy(
            runtime,
            vehicle_type=req.vehicle_type,
            distance_km=req.distance_km,
            duration_min=dur,
            avg_speed_kmh=req.avg_speed_kmh,
            elevation_gain_m=req.elevation_gain_m,
            elevation_loss_m=req.elevation_loss_m,
            ambient_temp_c=req.ambient_temp_c,
            hvac_power_kw=req.hvac_power_kw,
            vehicle_weight_kg=req.vehicle_weight_kg,
            start_soc_pct=req.start_soc_pct,
            stop_ratio=req.stop_ratio,
            historical_trips=req.historical_trips,
        )
        return LegacyEnergyPredictResponse(**res)

    if adv_flag and runtime.hybrid.is_loaded:
        pred = runtime.hybrid.predict(
            distance_km=req.distance_km,
            duration_min=dur,
            avg_speed_kmh=req.avg_speed_kmh,
            curb_mass_kg=req.vehicle_weight_kg,
            payload_kg=0.0,
            stop_ratio=req.stop_ratio,
            elevation_gain_m=req.elevation_gain_m,
            elevation_loss_m=req.elevation_loss_m,
            ambient_temp_c=req.ambient_temp_c,
            hvac_power_kw=req.hvac_power_kw,
            start_soc_pct=req.start_soc_pct,
        )
        cons = round(pred.expected_energy_kwh * 1.18, 3)
        return LegacyEnergyPredictResponse(
            predicted_energy_kwh=pred.expected_energy_kwh,
            prediction_source=pred.prediction_source,
            advanced_ml_flag_enabled=True,
            model=pred.model_name,
            vehicle_type="Roewe E50",
            distance_km=req.distance_km,
            duration_min=dur,
            energy_margin_kwh=round(cons - pred.expected_energy_kwh, 3),
            conservative_energy_kwh=cons,
            consumption_kwh_per_100km=round((pred.expected_energy_kwh / max(req.distance_km, 0.01)) * 100.0, 2),
            historical_trips_used=0,
            within_training_range=bool(pred.within_training_range),
            warnings=list(pred.warnings or []),
        )

    if runtime.legacy_service is not None:
        kwh = runtime.legacy_service.predict_energy_kwh(
            {
                "distance_km": req.distance_km,
                "duration_min": dur,
                "avg_speed_kmh": req.avg_speed_kmh,
                "stop_ratio": req.stop_ratio,
                "elevation_gain_m": req.elevation_gain_m,
                "elevation_loss_m": req.elevation_loss_m,
                "ambient_temp_c": req.ambient_temp_c,
                "hvac_power_kw": req.hvac_power_kw,
                "vehicle_weight_kg": req.vehicle_weight_kg,
                "start_soc_pct": req.start_soc_pct,
                "is_pure_ev": 1.0,
            }
        )
        margin = round(0.18 * kwh + 0.15, 3)
        return LegacyEnergyPredictResponse(
            predicted_energy_kwh=kwh,
            prediction_source="existing_validated_member3_xgboost",
            advanced_ml_flag_enabled=adv_flag,
            model="Member3 XGBoost Regressor",
            vehicle_type="Roewe E50",
            distance_km=req.distance_km,
            duration_min=dur,
            energy_margin_kwh=margin,
            conservative_energy_kwh=round(kwh + margin, 3),
            consumption_kwh_per_100km=round((kwh / max(req.distance_km, 0.01)) * 100.0, 2),
            historical_trips_used=0,
            within_training_range=req.distance_km <= 85.0,
        )

    fb = runtime.hybrid.predict(
        distance_km=req.distance_km,
        duration_min=dur,
        avg_speed_kmh=req.avg_speed_kmh,
        curb_mass_kg=req.vehicle_weight_kg,
        payload_kg=0.0,
    )
    cons = round(fb.expected_energy_kwh * 1.18, 3)
    return LegacyEnergyPredictResponse(
        predicted_energy_kwh=fb.expected_energy_kwh,
        prediction_source="physics_fallback_untrained",
        advanced_ml_flag_enabled=adv_flag,
        model=fb.model_name,
        vehicle_type="Roewe E50",
        distance_km=req.distance_km,
        duration_min=dur,
        energy_margin_kwh=round(cons - fb.expected_energy_kwh, 3),
        conservative_energy_kwh=cons,
        consumption_kwh_per_100km=round((fb.expected_energy_kwh / max(req.distance_km, 0.01)) * 100.0, 2),
        historical_trips_used=0,
        within_training_range=bool(fb.within_training_range),
        warnings=list(fb.warnings or []),
    )


@router.post("/battery/analyze", tags=["Legacy + Frontend Compat"])
def dual_battery_analyze(
    req: Union[FrontendBatteryAnalyzeRequest, LegacyBatteryAnalyzeRequest],
) -> dict:
    """Dual-contract battery analyzer preserving opti-battery schema AND serving frontend conformal analysis."""
    if isinstance(req, FrontendBatteryAnalyzeRequest):
        return analyze_frontend_battery(
            runtime,
            vehicle_type=req.vehicle_type,
            battery_capacity_kwh=req.battery_capacity_kwh,
            soc=req.soc,
            soh=req.soh,
            reserve_soc=req.reserve_soc,
            distance_km=req.distance_km,
            duration_min=req.duration_min,
            historical_trips=req.historical_trips,
        )

    spec = BatterySpec(
        vehicle_id=req.vehicle_id,
        model_name=req.model_name,
        nominal_capacity_kwh=req.nominal_capacity_kwh,
        usable_capacity_ratio=req.usable_capacity_ratio,
        reserve_soc_pct=req.reserve_soc_pct,
        measured_soh_pct=req.measured_soh_pct,
    )
    return calculate_remaining_usable_capacity(spec, current_soc_pct=req.current_soc_pct).to_dict()


# ==================== CHARGING ESTIMATION & PROGRESS ====================

@router.post("/charging/estimate", tags=["Charging Intelligence"])
def charging_estimate(req: ChargingEstimateRequest) -> dict:
    return estimate_charging_duration(
        required_energy_kwh=req.required_energy_kwh,
        charger_power_kw=req.charger_power_kw,
        vehicle_max_charging_power_kw=req.vehicle_max_charging_power_kw,
        charging_efficiency=req.charging_efficiency,
    )


@router.post("/monitor/charging/progress", tags=["Dynamic Battery Monitoring"])
def charging_progress(req: ChargingProgressRequest) -> dict:
    return estimate_charging_progress(
        usable_capacity_kwh=req.usable_capacity_kwh,
        initial_soc=req.initial_soc,
        target_soc=req.target_soc,
        charger_power_kw=req.charger_power_kw,
        vehicle_max_charging_power_kw=req.vehicle_max_charging_power_kw,
        elapsed_minutes=req.elapsed_minutes,
        efficiency=req.efficiency,
    )


# ==================== PARQUET HISTORICAL TELEMETRY & COMMERCIAL FLEET ====================

@router.get("/vehicles", tags=["Vehicle Telemetry"])
def vehicles_list() -> dict:
    return list_passenger_vehicles()


@router.get("/telemetry/{vehicle_id}", tags=["Vehicle Telemetry"])
def vehicle_telemetry(vehicle_id: int, limit: int = Query(default=20, ge=1, le=200)) -> dict:
    return get_passenger_telemetry(vehicle_id, limit=limit)


@router.get("/vehicles/{vehicle_id}/summary", tags=["Vehicle Telemetry"])
def vehicle_summary(vehicle_id: int) -> dict:
    return get_passenger_summary(vehicle_id)


@router.get("/commercial/vehicles", tags=["Commercial Fleet"])
def commercial_vehicles() -> dict:
    return list_commercial_vehicles()


@router.get("/commercial/{truck_id}/battery", tags=["Commercial Fleet"])
def commercial_battery(truck_id: str) -> dict:
    return get_commercial_battery(truck_id)


@router.get("/commercial/{truck_id}/telemetry", tags=["Commercial Fleet"])
def commercial_telemetry(truck_id: str, limit: int = Query(default=80, ge=1, le=500)) -> dict:
    return get_commercial_telemetry(truck_id, limit=limit)


@router.get("/commercial/{truck_id}/energy-history", tags=["Commercial Fleet"])
def commercial_energy_history(truck_id: str) -> dict:
    return get_commercial_energy_history(truck_id)


@router.get("/commercial/{truck_id}/summary", tags=["Commercial Fleet"])
def commercial_summary(truck_id: str) -> dict:
    return get_commercial_summary(truck_id)


@router.get("/commercial/{truck_id}/charging", tags=["Commercial Fleet"])
def commercial_charging(truck_id: str) -> dict:
    return get_commercial_charging(truck_id)


@router.post("/commercial/{truck_id}/analyze", tags=["Commercial Fleet"])
def commercial_analyze(truck_id: str, req: CommercialBatteryAnalyzeRequest) -> dict:
    return analyze_commercial_truck(
        runtime,
        truck_id,
        battery_capacity_kwh=req.battery_capacity_kwh,
        soc=req.soc,
        soh=req.soh,
        distance_km=req.distance_km,
        duration_min=req.duration_min,
        reserve_soc=req.reserve_soc,
    )


# ==================== GATEWAY TELEMETRY & WEBSOCKET REPLAY ====================

@router.post("/monitor/telemetry", tags=["Dynamic Battery Monitoring"])
def post_gateway_telemetry(req: GatewayTelemetryRequest) -> dict:
    return store_gateway_telemetry(req.model_dump())


@router.get("/monitor/telemetry/{vehicle_id}/latest", tags=["Dynamic Battery Monitoring"])
def latest_gateway_telemetry(vehicle_id: str) -> dict:
    return get_latest_gateway_telemetry(vehicle_id)


@router.websocket("/monitor/replay/{truck_id}")
async def replay_websocket(
    websocket: WebSocket,
    truck_id: str,
    speed: float = 120.0,
    limit: int = 60,
) -> None:
    await stream_commercial_replay(websocket, truck_id=truck_id, speed=speed, limit=limit)


# ==================== VERSIONED ADVANCED EVORA INTELLIGENCE ENDPOINTS ====================

@router.get("/ml/advanced/status", tags=["EVora Advanced Intelligence"])
def advanced_ml_status() -> dict:
    return {
        "model_version": MODEL_VERSION,
        "feature_flag_name": FEATURE_FLAG_ENV,
        "advanced_ml_enabled": is_advanced_ml_enabled(),
        "artifacts_directory": str(ARTIFACTS_DIR),
        "models_loaded": {
            "legacy_member3_xgboost": runtime.legacy_service is not None,
            "hybrid_physics_residual_xgboost": runtime.hybrid.is_loaded,
            "conformal_quantile_xgboost": runtime.conformal.is_loaded,
            "batterylife_li_ion_aging_xgboost": runtime.aging.is_loaded,
            "online_sqlite_kalman_db": runtime.kalman.db_path.exists(),
        },
    }


def _kwargs_from_energy_req(req: AdvancedEnergyRequest) -> dict:
    dur = req.duration_min if req.duration_min is not None else (req.distance_km / req.avg_speed_kmh) * 60.0
    return {
        "distance_km": req.distance_km,
        "duration_min": dur,
        "avg_speed_kmh": req.avg_speed_kmh,
        "vehicle_id": req.vehicle_id,
        "vehicle_class": req.vehicle_class,
        "curb_mass_kg": req.curb_mass_kg,
        "payload_kg": req.payload_kg,
        "cd": req.cd,
        "frontal_area_m2": req.frontal_area_m2,
        "crr": req.crr,
        "drivetrain_efficiency": req.drivetrain_efficiency,
        "regen_efficiency": req.regen_efficiency,
        "aux_power_kw": req.aux_power_kw,
        "nominal_battery_kwh": req.nominal_battery_kwh,
        "max_speed_kmh": req.max_speed_kmh,
        "std_speed_kmh": req.std_speed_kmh,
        "pos_accel_mean_mps2": req.pos_accel_mean_mps2,
        "neg_decel_mean_mps2": req.neg_decel_mean_mps2,
        "pke_per_km": req.pke_per_km,
        "stop_ratio": req.stop_ratio,
        "elevation_gain_m": req.elevation_gain_m,
        "elevation_loss_m": req.elevation_loss_m,
        "ambient_temp_c": req.ambient_temp_c,
        "battery_temp_c": req.battery_temp_c,
        "hvac_power_kw": req.hvac_power_kw,
        "headwind_mps": req.headwind_mps,
        "start_soc_pct": req.start_soc_pct,
        "intersections_per_km": req.intersections_per_km,
        "use_kalman_adaptation": req.use_kalman_adaptation,
    }


@router.post("/energy/predict/hybrid", response_model=AdvancedEnergyResponse, tags=["EVora Advanced Intelligence"])
def predict_energy_hybrid(req: AdvancedEnergyRequest) -> AdvancedEnergyResponse:
    kw = _kwargs_from_energy_req(req)
    hyb = runtime.hybrid.predict(**kw)
    if runtime.conformal.is_loaded:
        conf = runtime.conformal.predict_conformal(nominal_coverage=req.nominal_coverage, **kw)
        cons_kwh = conf.conservative_energy_kwh
        margin = conf.energy_margin_kwh
        cov = conf.empirical_calibration_coverage
        n_cal = conf.calibration_sample_count
    else:
        margin = round(0.18 * hyb.expected_energy_kwh, 4)
        cons_kwh = round(hyb.expected_energy_kwh + margin, 4)
        cov = 0.0
        n_cal = 0

    return AdvancedEnergyResponse(
        model_name=hyb.model_name,
        model_version=hyb.model_version,
        prediction_source=hyb.prediction_source,
        provenance_label=hyb.provenance_label,
        physics_energy_kwh=hyb.physics_energy_kwh,
        expected_energy_kwh=hyb.expected_energy_kwh,
        conservative_energy_kwh=cons_kwh,
        energy_margin_kwh=margin,
        calibration_coverage=cov,
        calibration_sample_count=n_cal,
        training_domain_status=hyb.training_domain_status,
        within_training_range=hyb.within_training_range,
        vehicle_adaptation_status=hyb.vehicle_adaptation_status,
        theta_vehicle=hyb.theta_vehicle,
        n_verified_vehicle_trips=hyb.n_verified_vehicle_trips,
        assumed_vehicle_parameters=hyb.assumed_vehicle_parameters,
        warnings=hyb.warnings,
    )


@router.post("/energy/predict/conformal", response_model=AdvancedEnergyResponse, tags=["EVora Advanced Intelligence"])
def predict_energy_conformal(req: AdvancedEnergyRequest) -> AdvancedEnergyResponse:
    kw = _kwargs_from_energy_req(req)
    conf = runtime.conformal.predict_conformal(nominal_coverage=req.nominal_coverage, **kw)
    k_state = runtime.kalman.get_state(req.vehicle_id, req.vehicle_class)
    return AdvancedEnergyResponse(
        model_name=conf.model_name,
        model_version=conf.model_version,
        prediction_source=conf.prediction_source,
        provenance_label=conf.provenance_label,
        physics_energy_kwh=conf.physics_energy_kwh,
        expected_energy_kwh=conf.expected_energy_kwh,
        conservative_energy_kwh=conf.conservative_energy_kwh,
        energy_margin_kwh=conf.energy_margin_kwh,
        lower_quantile_energy_kwh=conf.lower_quantile_energy_kwh,
        conditional_upper_quantile_kwh=conf.conditional_upper_quantile_kwh,
        conformal_correction_kwh=conf.conformal_correction_kwh,
        calibration_coverage=conf.empirical_calibration_coverage,
        calibration_sample_count=conf.calibration_sample_count,
        training_domain_status=conf.training_domain_status,
        within_training_range=conf.within_training_range,
        vehicle_adaptation_status=conf.vehicle_adaptation_status,
        theta_vehicle=conf.theta_vehicle,
        n_verified_vehicle_trips=k_state.n_verified_trips,
        warnings=conf.warnings,
    )


@router.post("/battery/aging/predict", response_model=BatteryAgingResponse, tags=["EVora Advanced Intelligence"])
def predict_battery_aging(req: BatteryAgingRequest) -> BatteryAgingResponse:
    cfg = (
        TCODefaultConfig(
            pack_replacement_cost_per_kwh=req.pack_replacement_cost_per_kwh,
            eol_soh_threshold_pct=req.eol_soh_threshold_pct,
        )
        if req.pack_replacement_cost_per_kwh is not None
        else TCODefaultConfig(eol_soh_threshold_pct=req.eol_soh_threshold_pct)
    )
    res = runtime.aging.predict_degradation(
        chemistry=req.chemistry,
        cell_format=req.cell_format,
        current_equivalent_full_cycles=req.current_equivalent_full_cycles,
        operating_temp_c=req.operating_temp_c,
        charge_c_rate=req.charge_c_rate,
        discharge_c_rate=req.discharge_c_rate,
        dod_pct=req.dod_pct,
        soc_mean_pct=req.soc_mean_pct,
        vehicle_nominal_battery_kwh=req.vehicle_nominal_battery_kwh,
        trip_battery_energy_kwh=req.trip_battery_energy_kwh,
        pack_thermal_management=req.pack_thermal_management,
        tco_config=cfg,
        compute_wear_cost=req.trip_battery_energy_kwh is not None,
    )
    return BatteryAgingResponse(
        model_name=res.model_name,
        model_version=res.model_version,
        provenance_label=res.provenance_label,
        calibrated=res.calibrated,
        estimated_soh=res.estimated_soh_pct,
        estimated_capacity_fade=res.estimated_capacity_fade_pct,
        expected_remaining_capacity=res.expected_remaining_capacity_kwh,
        incremental_trip_fade_pct=res.incremental_trip_fade_pct,
        degradation_uncertainty=res.degradation_uncertainty_pct,
        chemistry_domain_status=res.chemistry_domain_status,
        battery_wear_cost=res.battery_wear_cost,
        battery_wear_cost_uncertainty=res.battery_wear_cost_uncertainty,
        assumptions=res.assumptions,
        warnings=res.warnings,
    )


@router.post("/fleet/tco/evaluate", response_model=FleetTCOEvaluateResponse, tags=["EVora Advanced Intelligence"])
def evaluate_fleet_tco(req: FleetTCOEvaluateRequest) -> FleetTCOEvaluateResponse:
    cfg = TCODefaultConfig(
        electricity_tariff_per_kwh=req.electricity_tariff_per_kwh,
        charger_efficiency=req.charger_efficiency,
        pack_replacement_cost_per_kwh=req.pack_replacement_cost_per_kwh,
        eol_soh_threshold_pct=req.eol_soh_threshold_pct,
        sla_penalty_per_late_min=req.sla_penalty_per_late_min,
    )
    route_objs = [
        RouteOptionInput(
            route_id=r.route_id,
            route_name=r.route_name,
            distance_km=r.distance_km,
            duration_min=r.duration_min,
            avg_speed_kmh=r.avg_speed_kmh,
            elevation_gain_m=r.elevation_gain_m,
            elevation_loss_m=r.elevation_loss_m,
            stop_ratio=r.stop_ratio,
            ambient_temp_c=r.ambient_temp_c,
            hvac_power_kw=r.hvac_power_kw,
            resilience_score=r.resilience_score,
            charge_c_rate=r.charge_c_rate,
            discharge_c_rate=r.discharge_c_rate,
            night_tariff_share=r.night_tariff_share,
        )
        for r in req.routes
    ]
    report = runtime.tco.compare_routes(
        routes=route_objs,
        vehicle_id=req.vehicle_id,
        vehicle_class=req.vehicle_class,
        curb_mass_kg=req.curb_mass_kg,
        payload_kg=req.payload_kg,
        nominal_battery_kwh=req.nominal_battery_kwh,
        start_soc_pct=req.start_soc_pct,
        min_reserve_soc_pct=req.min_reserve_soc_pct,
        battery_chemistry=req.battery_chemistry,
        cell_format=req.cell_format,
        current_equivalent_full_cycles=req.current_equivalent_full_cycles,
        deadline_min=req.deadline_min,
        tco_config=cfg,
    )
    winner = next(
        (e for e in report.evaluations if e.route_id == report.minimum_estimated_tco_route_id),
        report.evaluations[0],
    )
    return FleetTCOEvaluateResponse(
        electricity_cost=winner.electricity_cost,
        estimated_battery_wear_cost=winner.estimated_battery_wear_cost,
        configured_sla_penalty=winner.configured_sla_penalty,
        total_estimated_cost=winner.total_estimated_cost,
        uncertainty=winner.cost_uncertainty,
        minimum_energy_route_id=report.minimum_energy_route_id,
        fastest_feasible_route_id=report.fastest_feasible_route_id,
        minimum_estimated_tco_route_id=report.minimum_estimated_tco_route_id,
        most_resilient_feasible_route_id=report.most_resilient_feasible_route_id,
        route_evaluations=[e.to_dict() for e in report.evaluations],
        assumptions=report.assumptions,
        warnings=report.warnings,
    )


@router.post("/vehicle-adaptation/update", tags=["EVora Advanced Intelligence"])
def update_vehicle_adaptation(req: VehicleAdaptationUpdateRequest) -> dict:
    dist = req.distance_km or 0.0
    dur = req.duration_min or 0.0
    spd = req.avg_speed_kmh or ((dist / (dur / 60.0)) if dur > 0 else 40.0)

    if dist > 0.1 and dur > 0.1:
        hyb = runtime.hybrid.predict(
            distance_km=max(0.1, dist),
            duration_min=max(0.1, dur),
            avg_speed_kmh=max(3.0, spd),
            vehicle_id=req.vehicle_id,
            vehicle_class=req.vehicle_class,
            curb_mass_kg=req.curb_mass_kg,
            payload_kg=req.payload_kg,
            elevation_gain_m=req.elevation_gain_m,
            elevation_loss_m=req.elevation_loss_m,
            ambient_temp_c=req.ambient_temp_c,
            hvac_power_kw=req.hvac_power_kw,
            use_kalman_adaptation=False,
        )
        phys_kwh = hyb.physics_energy_kwh
        pred_res_kwh = hyb.predicted_residual_kwh
    else:
        phys_kwh = 0.0
        pred_res_kwh = 0.0

    obs = TripTelemetryObservation(
        vehicle_id=req.vehicle_id,
        vehicle_class=req.vehicle_class,
        actual_battery_energy_kwh=req.actual_battery_energy_kwh,
        physics_energy_kwh=phys_kwh,
        predicted_residual_kwh=pred_res_kwh,
        distance_km=req.distance_km,
        duration_min=req.duration_min,
        trip_timestamp_utc=req.trip_timestamp_utc,
        energy_measurement_source=req.energy_measurement_source,
        is_synthetic_or_predicted=req.is_synthetic_or_predicted,
        counter_frozen_or_corrupted=req.counter_frozen_or_corrupted,
        telemetry_stale_or_gapped=req.telemetry_stale_or_gapped,
    )
    return runtime.kalman.update_from_verified_trip(obs).to_dict()


def create_evora_app() -> FastAPI:
    app = FastAPI(
        title="EVora — Advanced Hybrid EV Intelligence Service",
        version=MODEL_VERSION,
        description="Physics-Residual Hybrid + Split-Conformal CQR + BatteryLife Li-ion TCO + Historical Parquet Telemetry",
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.include_router(router)
    return app


app = create_evora_app()
