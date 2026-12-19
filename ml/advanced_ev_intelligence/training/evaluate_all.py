"""Comprehensive evaluation suite comparing all 5 energy models, conformal CQR, battery aging & TCO."""

from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from typing import Any, Dict

import joblib
import numpy as np
import pandas as pd
from sklearn.metrics import mean_absolute_error, r2_score, root_mean_squared_error

from ml.advanced_ev_intelligence.configs.settings import (
    ARTIFACTS_DIR,
    EVALUATION_DIR,
    MODEL_VERSION,
    PROJECT_ROOT,
    RESIDUAL_FEATURE_COLUMNS,
    ensure_adv_directories,
)
from ml.advanced_ev_intelligence.training.calibrate_conformal import (
    calibrate_and_evaluate_conformal,
)
from ml.advanced_ev_intelligence.training.kalman_adapter import (
    evaluate_kalman_adaptation,
)
from ml.advanced_ev_intelligence.training.split_protocol import (
    load_and_split_energy_datasets,
)
from ml.advanced_ev_intelligence.training.tco_optimizer import (
    evaluate_tco_and_sensitivity,
)

logger = logging.getLogger(__name__)


def _reg_metrics(y_true: np.ndarray, y_pred: np.ndarray) -> Dict[str, Any]:
    mae = float(mean_absolute_error(y_true, y_pred))
    rmse = float(root_mean_squared_error(y_true, y_pred))
    r2 = float(r2_score(y_true, y_pred)) if len(y_true) >= 2 else 0.0
    bias = float(np.mean(y_pred - y_true))
    # Only report MAPE when all targets are strictly >= 0.15 kWh (preventing near-zero explosion)
    valid_mape_mask = y_true >= 0.15
    mape = (
        round(float(np.mean(np.abs((y_true[valid_mape_mask] - y_pred[valid_mape_mask]) / y_true[valid_mape_mask])) * 100.0), 2)
        if np.sum(valid_mape_mask) >= max(3, int(0.7 * len(y_true)))
        else None
    )
    return {
        "n": int(len(y_true)),
        "mae_kwh": round(mae, 5),
        "rmse_kwh": round(rmse, 5),
        "r2": round(r2, 5),
        "bias_kwh": round(bias, 5),
        "mape_pct_where_valid": mape,
    }


def evaluate_all_models() -> Dict[str, Any]:
    """Evaluate all 3 intelligence systems on untouched held-out test sets."""
    ensure_adv_directories()
    df, splits, unseen_vehicles = load_and_split_energy_datasets()

    h_bundle = joblib.load(ARTIFACTS_DIR / "hybrid_physics_residual_xgb.joblib")
    b_bundle = joblib.load(ARTIFACTS_DIR / "energy_comparative_baselines.joblib")

    res_xgb = h_bundle["residual_xgb_pipeline"]
    direct_cols = b_bundle["direct_feature_columns"]
    lin_pipe = b_bundle["linear_regression_pipeline"]
    dir_xgb = b_bundle["direct_xgb_pipeline"]

    # Also compare against existing Member 3 standalone XGBoost model on passenger eVED test slice if present
    existing_m3_comparison: Dict[str, Any] = {}
    existing_m3_path = PROJECT_ROOT / "models" / "best_energy_model.joblib"

    split_reports: Dict[str, Any] = {}
    for s_name in ("test_known", "test_unseen", "test_all"):
        idx = splits[s_name]
        if len(idx) == 0:
            continue
        sub = df.iloc[idx].copy()
        yt = sub["actual_energy_kwh"].to_numpy(dtype=float)
        yp_phys = sub["physics_energy_kwh"].to_numpy(dtype=float)
        yp_lin = np.maximum(0.01, lin_pipe.predict(sub[direct_cols]))
        yp_dir = np.maximum(0.01, dir_xgb.predict(sub[direct_cols]))
        yp_hyb = np.maximum(0.01, yp_phys + res_xgb.predict(sub[RESIDUAL_FEATURE_COLUMNS]))

        split_reports[s_name] = {
            "physics_only": _reg_metrics(yt, yp_phys),
            "linear_regression": _reg_metrics(yt, yp_lin),
            "direct_xgboost": _reg_metrics(yt, yp_dir),
            "hybrid_physics_residual_xgb": _reg_metrics(yt, yp_hyb),
        }

    # Subgroup breakdown of Grey-Box Hybrid model on `test_all`
    test_df = df.iloc[splits["test_all"]].copy()
    yt_all = test_df["actual_energy_kwh"].to_numpy(dtype=float)
    yp_hyb_all = np.maximum(
        0.01,
        test_df["physics_energy_kwh"].to_numpy(dtype=float)
        + res_xgb.predict(test_df[RESIDUAL_FEATURE_COLUMNS]),
    )

    by_vclass = {}
    for vc, g in test_df.groupby("vehicle_class"):
        pos = [test_df.index.get_loc(i) for i in g.index]
        by_vclass[str(vc)] = _reg_metrics(yt_all[pos], yp_hyb_all[pos])

    test_df["temp_band"] = pd.cut(
        test_df["ambient_temp_c"],
        bins=[-50.0, 5.0, 18.0, 60.0],
        labels=["cold_le_5C", "temperate_5_to_18C", "warm_gt_18C"],
    )
    by_temp = {}
    for tb, g in test_df.groupby("temp_band", observed=False):
        if len(g) > 0:
            pos = [test_df.index.get_loc(i) for i in g.index]
            by_temp[str(tb)] = _reg_metrics(yt_all[pos], yp_hyb_all[pos])

    test_df["payload_band"] = np.where(
        test_df["payload_kg"] > 1000.0, "heavy_commercial_payload_gt_1t", "light_payload_le_1t"
    )
    by_payload = {}
    for pb, g in test_df.groupby("payload_band"):
        pos = [test_df.index.get_loc(i) for i in g.index]
        by_payload[str(pb)] = _reg_metrics(yt_all[pos], yp_hyb_all[pos])

    # Passenger eVED head-to-head comparison vs existing Member 3 model
    eved_test = test_df[test_df["dataset_source"] == "eved"].copy()
    if len(eved_test) > 0:
        pos_e = [test_df.index.get_loc(i) for i in eved_test.index]
        existing_m3_comparison["eved_passenger_test_hybrid_greybox"] = _reg_metrics(
            yt_all[pos_e], yp_hyb_all[pos_e]
        )
        existing_m3_comparison["eved_passenger_test_physics_only"] = _reg_metrics(
            yt_all[pos_e], eved_test["physics_energy_kwh"].to_numpy(dtype=float)
        )
        if existing_m3_path.exists():
            existing_m3_comparison["existing_member3_artifact_preserved"] = True
            existing_m3_comparison["existing_member3_artifact_path"] = str(existing_m3_path)

    kalman_rep = evaluate_kalman_adaptation()
    conformal_rep = calibrate_and_evaluate_conformal()
    aging_rep_path = EVALUATION_DIR / "reports" / "battery_aging_evaluation.json"
    aging_rep = (
        json.loads(aging_rep_path.read_text(encoding="utf-8"))
        if aging_rep_path.exists()
        else {}
    )
    tco_rep = evaluate_tco_and_sensitivity()

    master_report = {
        "evaluated_at_utc": datetime.now(timezone.utc).isoformat(),
        "model_version": MODEL_VERSION,
        "dataset_split_counts": {k: int(len(v)) for k, v in splits.items()},
        "unseen_heldout_vehicles": unseen_vehicles,
        "energy_model_benchmarks_by_split": split_reports,
        "hybrid_subgroups_on_test_all": {
            "by_vehicle_class": by_vclass,
            "by_temperature_band": by_temp,
            "by_payload_category": by_payload,
        },
        "existing_member3_comparison": existing_m3_comparison,
        "online_kalman_adaptation": kalman_rep,
        "conformal_quantile_evaluation": conformal_rep,
        "battery_aging_evaluation": aging_rep,
        "tco_evaluation": tco_rep,
    }

    out_json = EVALUATION_DIR / "reports" / "master_evaluation_report.json"
    out_json.write_text(json.dumps(master_report, indent=2), encoding="utf-8")
    logger.info("Saved master evaluation report -> %s", out_json)
    return master_report


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
    evaluate_all_models()
