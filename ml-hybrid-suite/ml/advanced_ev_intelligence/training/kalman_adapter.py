"""CLI entrypoint to benchmark Online Per-Vehicle Kalman Adaptation on held-out unseen vehicles."""

from __future__ import annotations

import json
import logging
import tempfile
from pathlib import Path
from typing import Any, Dict, List

import joblib
import numpy as np
from sklearn.metrics import mean_absolute_error, root_mean_squared_error

from ml.advanced_ev_intelligence.configs.settings import (
    ARTIFACTS_DIR,
    EVALUATION_DIR,
    RESIDUAL_FEATURE_COLUMNS,
    ensure_adv_directories,
)
from ml.advanced_ev_intelligence.online_adapter.kalman_adapter import (
    OnlineVehicleKalmanAdapter,
    TripTelemetryObservation,
    VehicleKalmanState,
)
from ml.advanced_ev_intelligence.training.split_protocol import load_and_split_energy_datasets

__all__ = ["OnlineVehicleKalmanAdapter", "TripTelemetryObservation", "VehicleKalmanState", "evaluate_kalman_adaptation"]

logger = logging.getLogger(__name__)


def evaluate_kalman_adaptation() -> Dict[str, Any]:
    """Run causal prequential (predict-then-update) evaluation on held-out unseen vehicles."""
    ensure_adv_directories()
    df, splits, unseen_vehicles = load_and_split_energy_datasets()
    h_bundle = joblib.load(ARTIFACTS_DIR / "hybrid_physics_residual_xgb.joblib")
    res_xgb = h_bundle["residual_xgb_pipeline"]

    unseen_df = df.iloc[splits["test_unseen"]].sort_values("chronological_sort_key").copy()

    # Use isolated evaluation SQLite DB so benchmark never pollutes live production DB
    with tempfile.TemporaryDirectory() as tmpdir:
        adapter = OnlineVehicleKalmanAdapter(db_path=Path(tmpdir) / "eval_kalman.sqlite3")

        y_true_all: List[float] = []
        y_cold_all: List[float] = []
        y_adapt_all: List[float] = []
        per_vehicle_trajectories: Dict[str, Any] = {}

        for vid, v_grp in unseen_df.groupby("vehicle_id", sort=False):
            v_grp = v_grp.sort_values("chronological_sort_key").reset_index(drop=True)
            vclass = str(v_grp["vehicle_class"].iloc[0])
            X_v = v_grp[RESIDUAL_FEATURE_COLUMNS]
            pred_res_arr = res_xgb.predict(X_v)

            cold_preds: List[float] = []
            adapt_preds: List[float] = []
            actuals: List[float] = []
            thetas: List[float] = []

            for k, row in v_grp.iterrows():
                phys_kwh = float(row["physics_energy_kwh"])
                res_kwh = float(pred_res_arr[k])
                act_kwh = float(row["actual_energy_kwh"])

                # 1. Predict BEFORE seeing trip k's actual energy (strictly causal out-of-sample!)
                st_before = adapter.get_state(str(vid), vehicle_class=vclass)
                cold_pred = max(0.01, 1.0 * phys_kwh + res_kwh)
                adapt_pred = max(0.01, st_before.theta_vehicle * phys_kwh + res_kwh)

                cold_preds.append(cold_pred)
                adapt_preds.append(adapt_pred)
                actuals.append(act_kwh)
                thetas.append(st_before.theta_vehicle)

                # 2. Update Kalman state after trip k completes with verified measurement
                src_tag = (
                    "verified_vehicle_energy_counter"
                    if row["dataset_source"] == "open_ehgv"
                    else "verified_battery_sensor"
                )
                adapter.update_from_verified_trip(
                    TripTelemetryObservation(
                        vehicle_id=str(vid),
                        vehicle_class=vclass,
                        actual_battery_energy_kwh=act_kwh,
                        physics_energy_kwh=phys_kwh,
                        predicted_residual_kwh=res_kwh,
                        distance_km=float(row["distance_km"]),
                        duration_min=float(row["duration_min"]),
                        energy_measurement_source=src_tag,
                    )
                )

            st_final = adapter.get_state(str(vid), vehicle_class=vclass)
            yt = np.array(actuals)
            yc = np.array(cold_preds)
            ya = np.array(adapt_preds)

            y_true_all.extend(actuals)
            y_cold_all.extend(cold_preds)
            y_adapt_all.extend(adapt_preds)

            # Also report post-warmup error (trips >= 3) where calibration has taken effect
            post_warmup_cold_mae = float(mean_absolute_error(yt[2:], yc[2:])) if len(yt) > 2 else float(mean_absolute_error(yt, yc))
            post_warmup_adapt_mae = float(mean_absolute_error(yt[2:], ya[2:])) if len(yt) > 2 else float(mean_absolute_error(yt, ya))

            per_vehicle_trajectories[str(vid)] = {
                "vehicle_class": vclass,
                "n_trips": len(yt),
                "cold_start_initial_theta": 1.0,
                "final_calibrated_theta": st_final.theta_vehicle,
                "final_theta_std": st_final.theta_std,
                "final_status": st_final.adaptation_status,
                "overall_unadapted_mae_kwh": round(float(mean_absolute_error(yt, yc)), 5),
                "overall_kalman_adapted_mae_kwh": round(float(mean_absolute_error(yt, ya)), 5),
                "post_warmup_unadapted_mae_kwh": round(post_warmup_cold_mae, 5),
                "post_warmup_kalman_adapted_mae_kwh": round(post_warmup_adapt_mae, 5),
                "theta_trajectory": [round(t, 4) for t in thetas] + [st_final.theta_vehicle],
            }

    yt_all = np.array(y_true_all)
    yc_all = np.array(y_cold_all)
    ya_all = np.array(y_adapt_all)

    report = {
        "unseen_heldout_vehicles": unseen_vehicles,
        "total_unseen_vehicle_trips": int(len(yt_all)),
        "before_kalman_adaptation": {
            "mae_kwh": round(float(mean_absolute_error(yt_all, yc_all)), 5),
            "rmse_kwh": round(float(root_mean_squared_error(yt_all, yc_all)), 5),
        },
        "after_sequential_kalman_adaptation": {
            "mae_kwh": round(float(mean_absolute_error(yt_all, ya_all)), 5),
            "rmse_kwh": round(float(root_mean_squared_error(yt_all, ya_all)), 5),
        },
        "per_vehicle_breakdown": per_vehicle_trajectories,
    }

    out = EVALUATION_DIR / "reports" / "kalman_adaptation_report.json"
    out.write_text(json.dumps(report, indent=2), encoding="utf-8")
    logger.info("Kalman sequential adaptation report saved -> %s", out)
    return report


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
    evaluate_kalman_adaptation()
