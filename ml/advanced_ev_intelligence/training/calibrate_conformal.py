"""Perform Split Conformal calibration on untouched `cal` trips and evaluate coverage on `test`."""

from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from typing import Any, Dict

import joblib
import numpy as np
import pandas as pd

from ml.advanced_ev_intelligence.configs.settings import (
    ARTIFACTS_DIR,
    EVALUATION_DIR,
    MODEL_VERSION,
    RESIDUAL_FEATURE_COLUMNS,
    ensure_adv_directories,
)
from ml.advanced_ev_intelligence.conformal.conformal_quantile import (
    MIN_STRATUM_CALIBRATION_COUNT,
    compute_finite_sample_conformal_quantile,
    local_scale_sigma,
)
from ml.advanced_ev_intelligence.training.split_protocol import load_and_split_energy_datasets

logger = logging.getLogger(__name__)


def calibrate_and_evaluate_conformal() -> Dict[str, Any]:
    """Calibrate 90% and 95% one-sided split-conformal bounds on `cal` and audit coverage on `test`."""
    ensure_adv_directories()
    df, splits, _ = load_and_split_energy_datasets()

    q_bundle = joblib.load(ARTIFACTS_DIR / "quantile_residual_xgb.joblib")
    h_bundle = joblib.load(ARTIFACTS_DIR / "hybrid_physics_residual_xgb.joblib")
    res_xgb = h_bundle["residual_xgb_pipeline"]

    cal_idx = splits["cal"]
    test_idx = splits["test_all"]

    X_cal = df[RESIDUAL_FEATURE_COLUMNS].iloc[cal_idx]
    y_cal = df["actual_energy_kwh"].to_numpy(dtype=float)[cal_idx]
    phys_cal = df["physics_energy_kwh"].to_numpy(dtype=float)[cal_idx]
    vclass_cal = df["vehicle_class"].iloc[cal_idx].to_numpy(dtype=str)
    exp_cal = np.maximum(0.01, phys_cal + res_xgb.predict(X_cal))

    X_test = df[RESIDUAL_FEATURE_COLUMNS].iloc[test_idx]
    y_test = df["actual_energy_kwh"].to_numpy(dtype=float)[test_idx]
    phys_test = df["physics_energy_kwh"].to_numpy(dtype=float)[test_idx]
    vclass_test = df["vehicle_class"].iloc[test_idx].to_numpy(dtype=str)
    temp_test = df["ambient_temp_c"].to_numpy(dtype=float)[test_idx]
    mass_test = df["total_mass_kg"].to_numpy(dtype=float)[test_idx]
    exp_test = np.maximum(0.01, phys_test + res_xgb.predict(X_test))

    q10_cal = q_bundle["q10_pipeline"].predict(X_cal)
    q50_cal = q_bundle["q50_pipeline"].predict(X_cal)
    q10_test = q_bundle["q10_pipeline"].predict(X_test)
    q50_test = q_bundle["q50_pipeline"].predict(X_test)

    levels_cfg = [("0.90", 0.10, "q90_pipeline"), ("0.95", 0.05, "q95_pipeline")]
    levels_out: Dict[str, Any] = {}

    for cov_label, alpha, pipe_name in levels_cfg:
        q_up_cal = np.maximum(q50_cal, q_bundle[pipe_name].predict(X_cal))
        cond_up_cal = np.maximum(exp_cal, phys_cal + q_up_cal)
        sigma_cal = np.asarray(local_scale_sigma(phys_cal, q50_cal, q_up_cal), dtype=float)
        scores_cal = (y_cal - cond_up_cal) / sigma_cal

        q_hat_pooled = compute_finite_sample_conformal_quantile(scores_cal, alpha=alpha)
        emp_cal_cov_pooled = float(np.mean(y_cal <= (cond_up_cal + q_hat_pooled * sigma_cal)))

        # Vehicle-class stratified calibration where sample count >= MIN_STRATUM_CALIBRATION_COUNT
        by_vclass: Dict[str, Any] = {}
        for vc in sorted(np.unique(vclass_cal)):
            mask = vclass_cal == vc
            n_vc = int(np.sum(mask))
            if n_vc >= MIN_STRATUM_CALIBRATION_COUNT:
                qh = compute_finite_sample_conformal_quantile(scores_cal[mask], alpha=alpha)
                ec = float(np.mean(y_cal[mask] <= (cond_up_cal[mask] + qh * sigma_cal[mask])))
                by_vclass[str(vc)] = {
                    "n_cal": n_vc,
                    "q_hat": round(qh, 6),
                    "empirical_cal_coverage": round(ec, 5),
                    "stratified_active": True,
                }
            else:
                by_vclass[str(vc)] = {
                    "n_cal": n_vc,
                    "q_hat": round(q_hat_pooled, 6),
                    "empirical_cal_coverage": round(emp_cal_cov_pooled, 5),
                    "stratified_active": False,
                    "fallback_note": f"n_cal={n_vc} < {MIN_STRATUM_CALIBRATION_COUNT}; pooled calibration applied.",
                }

        # Independent final test evaluation
        q_up_test = np.maximum(q50_test, q_bundle[pipe_name].predict(X_test))
        cond_up_test = np.maximum(exp_test, phys_test + q_up_test)
        lower_test = np.maximum(0.01, phys_test + np.minimum(q10_test, q50_test))
        sigma_test = np.asarray(local_scale_sigma(phys_test, q50_test, q_up_test), dtype=float)

        q_hat_applied = np.array(
            [
                by_vclass[vc]["q_hat"]
                if (vc in by_vclass and by_vclass[vc]["stratified_active"])
                else q_hat_pooled
                for vc in vclass_test
            ],
            dtype=float,
        )
        cons_up_test = np.maximum(exp_test, cond_up_test + q_hat_applied * sigma_test)
        covered = y_test <= cons_up_test
        widths = cons_up_test - lower_test
        upper_margins = cons_up_test - exp_test

        # Subgroup coverage breakdown
        cov_by_class: Dict[str, Any] = {}
        for vc in sorted(np.unique(vclass_test)):
            m = vclass_test == vc
            cov_by_class[str(vc)] = {
                "n_test": int(np.sum(m)),
                "actual_coverage": round(float(np.mean(covered[m])), 4),
                "underprediction_rate": round(float(np.mean(~covered[m])), 4),
                "mean_interval_width_kwh": round(float(np.mean(widths[m])), 4),
                "mean_upper_margin_kwh": round(float(np.mean(upper_margins[m])), 4),
            }

        temp_bands = pd.cut(
            temp_test,
            bins=[-50.0, 5.0, 18.0, 60.0],
            labels=["cold_le_5C", "temperate_5_to_18C", "warm_gt_18C"],
        )
        cov_by_temp: Dict[str, Any] = {}
        for tb in ["cold_le_5C", "temperate_5_to_18C", "warm_gt_18C"]:
            m = np.asarray(temp_bands == tb)
            if np.sum(m) > 0:
                cov_by_temp[tb] = {
                    "n_test": int(np.sum(m)),
                    "actual_coverage": round(float(np.mean(covered[m])), 4),
                    "mean_interval_width_kwh": round(float(np.mean(widths[m])), 4),
                }

        load_bands = np.where(mass_test > 3000.0, "heavy_commercial_gt_3t", "light_passenger_le_3t")
        cov_by_load: Dict[str, Any] = {}
        for lb in sorted(np.unique(load_bands)):
            m = load_bands == lb
            cov_by_load[str(lb)] = {
                "n_test": int(np.sum(m)),
                "actual_coverage": round(float(np.mean(covered[m])), 4),
                "mean_interval_width_kwh": round(float(np.mean(widths[m])), 4),
            }

        actual_cov = round(float(np.mean(covered)), 4)
        # Separate exchangeable known-vehicle test coverage from distribution-shifted unseen-vehicle coverage
        known_set = set(splits["test_known"].tolist())
        is_known_mask = np.array([idx_val in known_set for idx_val in test_idx], dtype=bool)
        known_cov = round(float(np.mean(covered[is_known_mask])), 4) if np.any(is_known_mask) else actual_cov
        unseen_cov = round(float(np.mean(covered[~is_known_mask])), 4) if np.any(~is_known_mask) else actual_cov

        levels_out[cov_label] = {
            "nominal_coverage": float(cov_label),
            "alpha": alpha,
            "pooled": {
                "n_cal": int(len(cal_idx)),
                "q_hat": round(q_hat_pooled, 6),
                "empirical_cal_coverage": round(emp_cal_cov_pooled, 4),
            },
            "by_vehicle_class": by_vclass,
            "heldout_test_coverage": actual_cov,
            "heldout_known_vehicle_coverage": known_cov,
            "heldout_unseen_vehicle_coldstart_coverage": unseen_cov,
            "heldout_underprediction_frequency": round(float(np.mean(~covered)), 4),
            "heldout_mean_interval_width_kwh": round(float(np.mean(widths)), 4),
            "heldout_mean_upper_margin_kwh": round(float(np.mean(upper_margins)), 4),
            "coverage_by_vehicle_class": cov_by_class,
            "coverage_by_temperature_band": cov_by_temp,
            "coverage_by_load_category": cov_by_load,
        }
        logger.info(
            "Conformal %s%% -> Cal n=%d (q_hat=%.4f) | Independent Test Coverage=%.2f%% | Mean Upper Margin=%.3f kWh",
            int(float(cov_label) * 100),
            len(cal_idx),
            q_hat_pooled,
            actual_cov * 100.0,
            float(np.mean(upper_margins)),
        )

    cal_artifact = {
        "model_version": MODEL_VERSION,
        "calibrated_at_utc": datetime.now(timezone.utc).isoformat(),
        "levels": levels_out,
        "statistical_scope_note": (
            "Marginal split-conformal coverage relies on exchangeability between calibration and test trips; "
            "coverage is monitored across strata and not claimed universally under arbitrary distribution shift."
        ),
    }
    joblib.dump(cal_artifact, ARTIFACTS_DIR / "conformal_calibration.joblib")
    rep_path = EVALUATION_DIR / "reports" / "conformal_coverage_report.json"
    rep_path.write_text(json.dumps(cal_artifact, indent=2), encoding="utf-8")
    return cal_artifact


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
    calibrate_and_evaluate_conformal()
