"""Split-Conformal Quantile XGBoost (CQR) for risk-calibrated EV energy bounds."""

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
from ml.advanced_ev_intelligence.residual_model.hybrid_predictor import (
    HybridEnergyPrediction,
    HybridPhysicsResidualPredictor,
)

DEFAULT_QUANTILE_ARTIFACT = ARTIFACTS_DIR / "quantile_residual_xgb.joblib"
DEFAULT_CONFORMAL_ARTIFACT = ARTIFACTS_DIR / "conformal_calibration.joblib"

MIN_STRATUM_CALIBRATION_COUNT = 30


@dataclass
class ConformalEnergyPrediction:
    """Output of Model 2: expected consumption + split-conformal conservative upper bound."""

    model_name: str
    model_version: str
    prediction_source: str
    provenance_label: str
    nominal_coverage_level: float
    expected_energy_kwh: float
    lower_quantile_energy_kwh: float
    conditional_upper_quantile_kwh: float
    conformal_correction_kwh: float
    conservative_energy_kwh: float
    energy_margin_kwh: float
    prediction_uncertainty_kwh: float
    empirical_calibration_coverage: float
    heldout_test_coverage: Optional[float]
    calibration_sample_count: int
    calibration_stratum_used: str
    physics_energy_kwh: float
    theta_vehicle: float
    vehicle_adaptation_status: str
    within_training_range: bool
    training_domain_status: str
    exchangeability_notice: str
    warnings: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


def compute_finite_sample_conformal_quantile(scores: np.ndarray, alpha: float) -> float:
    """Compute exact split-conformal finite-sample order statistic ceil((n+1)*(1-alpha))/n.

    Under exchangeability between calibration and future test trips, P(Y_new <= U_hat) >= 1 - alpha.
    """
    arr = np.sort(np.asarray(scores, dtype=float))
    n = len(arr)
    if n == 0:
        raise ValueError("Calibration nonconformity score array cannot be empty.")
    rank = int(np.ceil((n + 1) * (1.0 - alpha)))
    idx = min(max(rank - 1, 0), n - 1)
    return float(arr[idx])


def local_scale_sigma(
    physics_kwh: np.ndarray | float,
    q_median_res: np.ndarray | float,
    q_upper_res: np.ndarray | float,
) -> np.ndarray | float:
    """Locally adaptive CQR scale factor normalizing passenger cars and heavy commercial trucks."""
    spread = np.maximum(0.02, np.asarray(q_upper_res) - np.asarray(q_median_res))
    phys_floor = 0.08 * np.maximum(0.10, np.asarray(physics_kwh))
    sigma = np.maximum(spread, phys_floor)
    return float(sigma) if np.ndim(sigma) == 0 else sigma


class ConformalQuantileEnergyPredictor:
    """Serves split-conformal risk-calibrated EV energy intervals (90% and 95% levels)."""

    def __init__(
        self,
        hybrid_predictor: Optional[HybridPhysicsResidualPredictor] = None,
        quantile_artifact_path: Path = DEFAULT_QUANTILE_ARTIFACT,
        conformal_artifact_path: Path = DEFAULT_CONFORMAL_ARTIFACT,
    ) -> None:
        self.hybrid = hybrid_predictor or HybridPhysicsResidualPredictor()
        self.quantile_path = Path(quantile_artifact_path)
        self.conformal_path = Path(conformal_artifact_path)
        self._q_bundle: Optional[Dict[str, Any]] = (
            joblib.load(self.quantile_path) if self.quantile_path.exists() else None
        )
        self._c_bundle: Optional[Dict[str, Any]] = (
            joblib.load(self.conformal_path) if self.conformal_path.exists() else None
        )

    @property
    def is_loaded(self) -> bool:
        return self._q_bundle is not None and self._c_bundle is not None

    def predict_conformal(
        self,
        nominal_coverage: float = 0.95,
        **kwargs: Any,
    ) -> ConformalEnergyPrediction:
        """Return expected energy + split-conformal conservative upper bound (90% or 95%)."""
        cov_key = "0.90" if abs(nominal_coverage - 0.90) < 0.03 else "0.95"
        nom_cov = float(cov_key)

        base_pred: HybridEnergyPrediction = self.hybrid.predict(**kwargs)
        warnings = list(base_pred.warnings)

        exchangeability_note = (
            f"Split-conformal marginal coverage ({nom_cov*100:.0f}% nominal) relies on trip exchangeability "
            "within the calibration distribution; coverage is not guaranteed under arbitrary distribution "
            "shift, severe temporal drift, or out-of-domain vehicle classes."
        )

        if not self.is_loaded:
            warnings.append(
                "Scenario Assumption: conformal quantile artifacts not loaded; applying uncalibrated physics uncertainty margin."
            )
            fallback_margin = max(0.15, 0.22 * base_pred.expected_energy_kwh)
            return ConformalEnergyPrediction(
                model_name="evora_uncalibrated_physics_interval_fallback",
                model_version=MODEL_VERSION,
                prediction_source="physics_fallback_uncalibrated",
                provenance_label="Physics Model",
                nominal_coverage_level=nom_cov,
                expected_energy_kwh=base_pred.expected_energy_kwh,
                lower_quantile_energy_kwh=round(max(0.01, base_pred.expected_energy_kwh - fallback_margin), 4),
                conditional_upper_quantile_kwh=round(base_pred.expected_energy_kwh + 0.7 * fallback_margin, 4),
                conformal_correction_kwh=round(0.3 * fallback_margin, 4),
                conservative_energy_kwh=round(base_pred.expected_energy_kwh + fallback_margin, 4),
                energy_margin_kwh=round(fallback_margin, 4),
                prediction_uncertainty_kwh=round(fallback_margin, 4),
                empirical_calibration_coverage=0.0,
                heldout_test_coverage=None,
                calibration_sample_count=0,
                calibration_stratum_used="uncalibrated_fallback",
                physics_energy_kwh=base_pred.physics_energy_kwh,
                theta_vehicle=base_pred.theta_vehicle,
                vehicle_adaptation_status=base_pred.vehicle_adaptation_status,
                within_training_range=base_pred.within_training_range,
                training_domain_status=base_pred.training_domain_status,
                exchangeability_notice=exchangeability_note,
                warnings=warnings,
            )

        assert self._q_bundle is not None and self._c_bundle is not None
        cols = self._q_bundle.get("feature_columns", RESIDUAL_FEATURE_COLUMNS)

        # Reconstruct exact feature vector used by base_pred
        from ml.advanced_ev_intelligence.physics.physics_model import (
            estimate_segment_physics_energy,
            resolve_vehicle_spec,
        )

        spec = resolve_vehicle_spec(
            vehicle_class=kwargs.get("vehicle_class", "passenger_bev"),
            curb_mass_kg=kwargs.get("curb_mass_kg"),
            payload_kg=kwargs.get("payload_kg"),
            cd=kwargs.get("cd"),
            frontal_area_m2=kwargs.get("frontal_area_m2"),
            crr=kwargs.get("crr"),
            drivetrain_efficiency=kwargs.get("drivetrain_efficiency"),
            regen_efficiency=kwargs.get("regen_efficiency"),
            aux_power_kw=kwargs.get("aux_power_kw"),
            nominal_battery_kwh=kwargs.get("nominal_battery_kwh"),
        )
        phys = estimate_segment_physics_energy(
            distance_km=kwargs["distance_km"],
            duration_min=kwargs["duration_min"],
            avg_speed_kmh=kwargs["avg_speed_kmh"],
            spec=spec,
            std_speed_kmh=kwargs.get("std_speed_kmh", 12.0),
            elevation_gain_m=kwargs.get("elevation_gain_m", 0.0),
            elevation_loss_m=kwargs.get("elevation_loss_m", 0.0),
            pke_per_km=kwargs.get("pke_per_km"),
            stop_ratio=kwargs.get("stop_ratio", 0.10),
            ambient_temp_c=kwargs.get("ambient_temp_c", 15.0),
            battery_temp_c=kwargs.get("battery_temp_c"),
            hvac_power_kw=kwargs.get("hvac_power_kw", 0.5),
            headwind_mps=kwargs.get("headwind_mps", 0.0),
            start_soc_pct=kwargs.get("start_soc_pct", 75.0),
        )
        feat_row = self.hybrid.build_feature_row(
            phys=phys,
            distance_km=kwargs["distance_km"],
            duration_min=kwargs["duration_min"],
            avg_speed_kmh=kwargs["avg_speed_kmh"],
            max_speed_kmh=kwargs.get("max_speed_kmh"),
            std_speed_kmh=kwargs.get("std_speed_kmh", 12.0),
            pos_accel_mean_mps2=kwargs.get("pos_accel_mean_mps2", 0.55),
            neg_decel_mean_mps2=kwargs.get("neg_decel_mean_mps2", 0.58),
            pke_per_km=kwargs.get("pke_per_km"),
            stop_ratio=kwargs.get("stop_ratio", 0.10),
            elevation_gain_m=kwargs.get("elevation_gain_m", 0.0),
            elevation_loss_m=kwargs.get("elevation_loss_m", 0.0),
            ambient_temp_c=kwargs.get("ambient_temp_c", 15.0),
            hvac_power_kw=kwargs.get("hvac_power_kw", 0.5),
            intersections_per_km=kwargs.get("intersections_per_km", 0.8),
        )
        X_df = pd.DataFrame([{c: feat_row[c] for c in cols}], columns=cols)

        q_low_res = float(self._q_bundle["q10_pipeline"].predict(X_df)[0])
        q_med_res = float(self._q_bundle["q50_pipeline"].predict(X_df)[0])
        upper_pipe_key = "q90_pipeline" if cov_key == "0.90" else "q95_pipeline"
        q_up_res = float(self._q_bundle[upper_pipe_key].predict(X_df)[0])

        # Enforce quantile ordering (non-crossing quantiles)
        q_low_res = min(q_low_res, q_med_res)
        q_up_res = max(q_up_res, q_med_res)

        theta_phys = base_pred.theta_adjusted_physics_kwh
        lower_kwh = max(0.01, theta_phys + q_low_res)
        cond_upper_kwh = max(base_pred.expected_energy_kwh, theta_phys + q_up_res)

        sigma = float(local_scale_sigma(base_pred.physics_energy_kwh, q_med_res, q_up_res))

        # Look up stratified conformal quantile if vehicle class has >= 30 calibration samples, else pooled
        cal_level = self._c_bundle["levels"][cov_key]
        strata = cal_level.get("by_vehicle_class", {})
        vclass = spec.vehicle_class
        if vclass in strata and strata[vclass]["n_cal"] >= MIN_STRATUM_CALIBRATION_COUNT:
            q_hat = float(strata[vclass]["q_hat"])
            n_cal = int(strata[vclass]["n_cal"])
            emp_cov = float(strata[vclass]["empirical_cal_coverage"])
            stratum_used = f"stratified:{vclass}"
        else:
            q_hat = float(cal_level["pooled"]["q_hat"])
            n_cal = int(cal_level["pooled"]["n_cal"])
            emp_cov = float(cal_level["pooled"]["empirical_cal_coverage"])
            stratum_used = f"pooled_fallback (stratum '{vclass}' < {MIN_STRATUM_CALIBRATION_COUNT} cal trips)"
            warnings.append(
                f"Calibration stratum '{vclass}' has fewer than {MIN_STRATUM_CALIBRATION_COUNT} calibration trips; "
                "using pooled locally-scaled conformal calibration."
            )

        # Widen uncertainty slightly for Cold-Start unseen vehicles (honest epistemic uncertainty propagation)
        cold_start_extra = (
            0.5 * base_pred.theta_uncertainty_std * base_pred.physics_energy_kwh
            if base_pred.vehicle_adaptation_status == "cold_start"
            else 0.0
        )
        conf_corr_kwh = q_hat * sigma + cold_start_extra
        conservative_kwh = max(base_pred.expected_energy_kwh, cond_upper_kwh + conf_corr_kwh)
        margin_kwh = max(0.0, conservative_kwh - base_pred.expected_energy_kwh)

        if not base_pred.within_training_range:
            warnings.append(
                "Out-of-distribution input detected: finite-sample conformal coverage guarantee may not hold outside training support."
            )

        prov = "Out of Training Domain" if not base_pred.within_training_range else "Conformal Upper Bound"

        return ConformalEnergyPrediction(
            model_name="evora_split_conformal_quantile_xgboost",
            model_version=MODEL_VERSION,
            prediction_source="trained_split_conformal_cqr_xgboost",
            provenance_label=prov,
            nominal_coverage_level=nom_cov,
            expected_energy_kwh=round(base_pred.expected_energy_kwh, 4),
            lower_quantile_energy_kwh=round(lower_kwh, 4),
            conditional_upper_quantile_kwh=round(cond_upper_kwh, 4),
            conformal_correction_kwh=round(conf_corr_kwh, 4),
            conservative_energy_kwh=round(conservative_kwh, 4),
            energy_margin_kwh=round(margin_kwh, 4),
            prediction_uncertainty_kwh=round(conservative_kwh - lower_kwh, 4),
            empirical_calibration_coverage=round(emp_cov, 4),
            heldout_test_coverage=cal_level.get("heldout_test_coverage"),
            calibration_sample_count=n_cal,
            calibration_stratum_used=stratum_used,
            physics_energy_kwh=base_pred.physics_energy_kwh,
            theta_vehicle=base_pred.theta_vehicle,
            vehicle_adaptation_status=base_pred.vehicle_adaptation_status,
            within_training_range=base_pred.within_training_range,
            training_domain_status=base_pred.training_domain_status,
            exchangeability_notice=exchangeability_note,
            warnings=warnings,
        )
