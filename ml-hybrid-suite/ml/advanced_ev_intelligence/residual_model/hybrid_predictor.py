"""Grey-box Physics + XGBoost Residual + Online Kalman EV energy predictor and domain monitor."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional

import joblib
import numpy as np
import pandas as pd

from ml.advanced_ev_intelligence.configs.settings import (
    ARTIFACTS_DIR,
    MODEL_VERSION,
    RESIDUAL_FEATURE_COLUMNS,
)
from ml.advanced_ev_intelligence.online_adapter.kalman_adapter import (
    OnlineVehicleKalmanAdapter,
    VehicleKalmanState,
)
from ml.advanced_ev_intelligence.physics.physics_model import (
    PhysicsEnergyResult,
    estimate_segment_physics_energy,
    resolve_vehicle_spec,
)

DEFAULT_HYBRID_ARTIFACT = ARTIFACTS_DIR / "hybrid_physics_residual_xgb.joblib"


@dataclass
class DomainRangeAudit:
    """Out-of-distribution audit comparing input query against training feature bounds."""

    within_training_range: bool
    training_domain_status: str
    out_of_range_features: List[str] = field(default_factory=list)
    warnings: List[str] = field(default_factory=list)


@dataclass
class HybridEnergyPrediction:
    """Production inference output of Model 1 (Physics + Residual XGBoost + Kalman)."""

    model_name: str
    model_version: str
    prediction_source: str
    provenance_label: str
    physics_energy_kwh: float
    theta_vehicle: float
    theta_adjusted_physics_kwh: float
    predicted_residual_kwh: float
    expected_energy_kwh: float
    vehicle_adaptation_status: str
    n_verified_vehicle_trips: int
    theta_uncertainty_std: float
    within_training_range: bool
    training_domain_status: str
    assumed_vehicle_parameters: List[str]
    measured_vehicle_parameters: List[str]
    physics_breakdown: Dict[str, Any]
    warnings: List[str]

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


def check_training_domain(
    feature_row: Dict[str, float],
    feature_bounds: Dict[str, Dict[str, float]],
) -> DomainRangeAudit:
    """Check whether key physical inputs lie within the empirical [min, max] training support."""
    key_features = [
        "distance_km",
        "avg_speed_kmh",
        "total_mass_kg",
        "ambient_temp_c",
        "elevation_gain_m",
    ]
    oor: List[str] = []
    warnings: List[str] = []

    for col in key_features:
        if col not in feature_bounds or col not in feature_row:
            continue
        b = feature_bounds[col]
        val = float(feature_row[col])
        lo = float(b.get("min", -1e12))
        hi = float(b.get("max", 1e12))
        # Allow 5% tolerance before flagging extrapolation
        tol = 0.05 * max(1.0, abs(hi - lo))
        if val < (lo - tol) or val > (hi + tol):
            oor.append(col)
            warnings.append(
                f"Out of Training Domain on '{col}': {val:.2f} outside observed [{lo:.2f}, {hi:.2f}]."
            )

    within = len(oor) == 0
    status = "in_training_domain" if within else f"out_of_training_domain:{','.join(oor)}"
    return DomainRangeAudit(
        within_training_range=within,
        training_domain_status=status,
        out_of_range_features=oor,
        warnings=warnings,
    )


class HybridPhysicsResidualPredictor:
    """Serves Physics + Residual XGBoost + Online Per-Vehicle Kalman energy predictions."""

    def __init__(
        self,
        artifact_path: Path = DEFAULT_HYBRID_ARTIFACT,
        kalman_adapter: Optional[OnlineVehicleKalmanAdapter] = None,
    ) -> None:
        self.artifact_path = Path(artifact_path)
        self.kalman = kalman_adapter or OnlineVehicleKalmanAdapter()
        self._bundle: Optional[Dict[str, Any]] = None
        if self.artifact_path.exists():
            self._bundle = joblib.load(self.artifact_path)

    @property
    def is_loaded(self) -> bool:
        return self._bundle is not None

    def build_feature_row(
        self,
        phys: PhysicsEnergyResult,
        distance_km: float,
        duration_min: float,
        avg_speed_kmh: float,
        max_speed_kmh: Optional[float] = None,
        std_speed_kmh: float = 12.0,
        pos_accel_mean_mps2: float = 0.55,
        neg_decel_mean_mps2: float = 0.58,
        pke_per_km: Optional[float] = None,
        stop_ratio: float = 0.10,
        elevation_gain_m: float = 0.0,
        elevation_loss_m: float = 0.0,
        ambient_temp_c: float = 15.0,
        hvac_power_kw: float = 0.5,
        intersections_per_km: float = 0.8,
    ) -> Dict[str, float]:
        """Construct the standardized 21-feature vector expected by the residual XGBoost model."""
        dist = max(0.05, float(distance_km))
        v_mps = max(0.5, float(avg_speed_kmh) / 3.6)
        pke = (
            float(pke_per_km)
            if pke_per_km is not None
            else (0.4 + 3.2 * float(stop_ratio)) * ((0.85 * v_mps) ** 2)
        )
        is_truck = 1.0 if phys.vehicle_spec.vehicle_class == "heavy_electric_truck_ehgv" else 0.0
        is_bev = 0.0 if phys.vehicle_spec.vehicle_class == "phev_electric_mode" else 1.0

        return {
            "physics_energy_kwh": float(phys.total_physics_energy_kwh),
            "distance_km": dist,
            "duration_min": max(0.1, float(duration_min)),
            "avg_speed_kmh": float(avg_speed_kmh),
            "max_speed_kmh": float(max_speed_kmh) if max_speed_kmh is not None else min(125.0, float(avg_speed_kmh) * 1.38),
            "std_speed_kmh": float(std_speed_kmh),
            "pos_accel_mean_mps2": float(pos_accel_mean_mps2),
            "neg_decel_mean_mps2": float(neg_decel_mean_mps2),
            "pke_per_km": float(pke),
            "stop_ratio": float(np.clip(stop_ratio, 0.0, 0.95)),
            "elevation_gain_m": max(0.0, float(elevation_gain_m)),
            "elevation_loss_m": max(0.0, float(elevation_loss_m)),
            "avg_gradient": float(np.clip((elevation_gain_m - elevation_loss_m) / (dist * 1000.0), -0.20, 0.20)),
            "total_mass_kg": float(phys.vehicle_spec.total_mass_kg),
            "payload_kg": float(phys.vehicle_spec.payload_kg),
            "ambient_temp_c": float(ambient_temp_c),
            "hvac_power_kw": max(0.0, float(hvac_power_kw)),
            "physics_regen_kwh": float(phys.regen_recovered_kwh),
            "intersections_per_km": max(0.0, float(intersections_per_km)),
            "is_commercial_truck": is_truck,
            "is_pure_bev": is_bev,
        }

    def predict(
        self,
        distance_km: float,
        duration_min: float,
        avg_speed_kmh: float,
        vehicle_id: str = "UNSEEN-VEHICLE",
        vehicle_class: str = "passenger_bev",
        curb_mass_kg: Optional[float] = None,
        payload_kg: Optional[float] = None,
        cd: Optional[float] = None,
        frontal_area_m2: Optional[float] = None,
        crr: Optional[float] = None,
        drivetrain_efficiency: Optional[float] = None,
        regen_efficiency: Optional[float] = None,
        aux_power_kw: Optional[float] = None,
        nominal_battery_kwh: Optional[float] = None,
        max_speed_kmh: Optional[float] = None,
        std_speed_kmh: float = 12.0,
        pos_accel_mean_mps2: float = 0.55,
        neg_decel_mean_mps2: float = 0.58,
        pke_per_km: Optional[float] = None,
        stop_ratio: float = 0.10,
        elevation_gain_m: float = 0.0,
        elevation_loss_m: float = 0.0,
        ambient_temp_c: float = 15.0,
        battery_temp_c: Optional[float] = None,
        hvac_power_kw: float = 0.5,
        headwind_mps: float = 0.0,
        start_soc_pct: float = 75.0,
        intersections_per_km: float = 0.8,
        use_kalman_adaptation: bool = True,
    ) -> HybridEnergyPrediction:
        """Compute E_final = theta_vehicle * E_physics + predicted_residual with physical bounds."""
        spec = resolve_vehicle_spec(
            vehicle_class=vehicle_class,
            curb_mass_kg=curb_mass_kg,
            payload_kg=payload_kg,
            cd=cd,
            frontal_area_m2=frontal_area_m2,
            crr=crr,
            drivetrain_efficiency=drivetrain_efficiency,
            regen_efficiency=regen_efficiency,
            aux_power_kw=aux_power_kw,
            nominal_battery_kwh=nominal_battery_kwh,
        )
        phys = estimate_segment_physics_energy(
            distance_km=distance_km,
            duration_min=duration_min,
            avg_speed_kmh=avg_speed_kmh,
            spec=spec,
            std_speed_kmh=std_speed_kmh,
            elevation_gain_m=elevation_gain_m,
            elevation_loss_m=elevation_loss_m,
            pke_per_km=pke_per_km,
            stop_ratio=stop_ratio,
            ambient_temp_c=ambient_temp_c,
            battery_temp_c=battery_temp_c,
            hvac_power_kw=hvac_power_kw,
            headwind_mps=headwind_mps,
            start_soc_pct=start_soc_pct,
        )

        k_state: VehicleKalmanState = (
            self.kalman.get_state(vehicle_id=vehicle_id, vehicle_class=spec.vehicle_class)
            if use_kalman_adaptation
            else VehicleKalmanState(
                vehicle_id=vehicle_id,
                vehicle_class=spec.vehicle_class,
                theta_vehicle=1.0,
                theta_std=0.12,
                n_verified_trips=0,
                adaptation_status="cold_start",
                last_updated_utc=None,
            )
        )

        feat_row = self.build_feature_row(
            phys=phys,
            distance_km=distance_km,
            duration_min=duration_min,
            avg_speed_kmh=avg_speed_kmh,
            max_speed_kmh=max_speed_kmh,
            std_speed_kmh=std_speed_kmh,
            pos_accel_mean_mps2=pos_accel_mean_mps2,
            neg_decel_mean_mps2=neg_decel_mean_mps2,
            pke_per_km=pke_per_km,
            stop_ratio=stop_ratio,
            elevation_gain_m=elevation_gain_m,
            elevation_loss_m=elevation_loss_m,
            ambient_temp_c=ambient_temp_c,
            hvac_power_kw=hvac_power_kw,
            intersections_per_km=intersections_per_km,
        )

        warnings: List[str] = []
        if spec.assumed_fields:
            warnings.append(
                f"Scenario Assumption: used vehicle-class '{spec.vehicle_class}' priors for {spec.assumed_fields}."
            )
        if k_state.adaptation_status == "cold_start":
            warnings.append(
                f"Cold Start: vehicle '{k_state.vehicle_id}' has {k_state.n_verified_trips} verified trips; "
                f"using class prior theta={k_state.theta_vehicle:.3f} (±{k_state.theta_std:.3f})."
            )

        if self._bundle is None:
            warnings.append(
                "Physics Model fallback: residual XGBoost artifact not loaded; returning physics-only estimate."
            )
            theta_phys = k_state.theta_vehicle * phys.total_physics_energy_kwh
            return HybridEnergyPrediction(
                model_name="evora_longitudinal_physics_fallback",
                model_version=MODEL_VERSION,
                prediction_source="physics_fallback_untrained",
                provenance_label="Physics Model",
                physics_energy_kwh=round(phys.total_physics_energy_kwh, 4),
                theta_vehicle=k_state.theta_vehicle,
                theta_adjusted_physics_kwh=round(theta_phys, 4),
                predicted_residual_kwh=0.0,
                expected_energy_kwh=round(max(0.01, theta_phys), 4),
                vehicle_adaptation_status=k_state.adaptation_status,
                n_verified_vehicle_trips=k_state.n_verified_trips,
                theta_uncertainty_std=k_state.theta_std,
                within_training_range=False,
                training_domain_status="untrained_physics_only",
                assumed_vehicle_parameters=spec.assumed_fields,
                measured_vehicle_parameters=spec.measured_fields,
                physics_breakdown=phys.to_dict(),
                warnings=warnings,
            )

        cols = self._bundle.get("feature_columns", RESIDUAL_FEATURE_COLUMNS)
        bounds = self._bundle.get("feature_bounds", {})
        domain_audit = check_training_domain(feat_row, bounds)
        warnings.extend(domain_audit.warnings)

        X_df = pd.DataFrame([{c: feat_row[c] for c in cols}], columns=cols)
        residual_model = self._bundle["residual_xgb_pipeline"]
        raw_res_kwh = float(residual_model.predict(X_df)[0])

        # Bound residual magnitude to prevent unphysical negative total consumption on extrapolation
        max_res_mag = max(0.8, 0.75 * phys.total_physics_energy_kwh)
        pred_res_kwh = float(np.clip(raw_res_kwh, -0.65 * phys.total_physics_energy_kwh, max_res_mag))

        theta_phys_kwh = k_state.theta_vehicle * phys.total_physics_energy_kwh
        min_physical_floor = max(0.01, 0.15 * phys.auxiliary_energy_kwh + 0.03 * float(distance_km))
        e_final = max(min_physical_floor, theta_phys_kwh + pred_res_kwh)

        prov = (
            "Online Vehicle Calibration"
            if k_state.n_verified_trips >= 2
            else ("Out of Training Domain" if not domain_audit.within_training_range else "Hybrid ML")
        )

        return HybridEnergyPrediction(
            model_name="evora_greybox_physics_residual_xgboost",
            model_version=MODEL_VERSION,
            prediction_source="trained_hybrid_physics_residual_ml",
            provenance_label=prov,
            physics_energy_kwh=round(phys.total_physics_energy_kwh, 4),
            theta_vehicle=k_state.theta_vehicle,
            theta_adjusted_physics_kwh=round(theta_phys_kwh, 4),
            predicted_residual_kwh=round(pred_res_kwh, 4),
            expected_energy_kwh=round(e_final, 4),
            vehicle_adaptation_status=k_state.adaptation_status,
            n_verified_vehicle_trips=k_state.n_verified_trips,
            theta_uncertainty_std=k_state.theta_std,
            within_training_range=domain_audit.within_training_range,
            training_domain_status=domain_audit.training_domain_status,
            assumed_vehicle_parameters=spec.assumed_fields,
            measured_vehicle_parameters=spec.measured_fields,
            physics_breakdown=phys.to_dict(),
            warnings=warnings,
        )
