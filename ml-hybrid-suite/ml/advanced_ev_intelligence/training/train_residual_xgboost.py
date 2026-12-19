"""Train Model 1 (Grey-Box Residual XGBoost) and comparative Linear Regression / Direct XGBoost baselines."""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Dict

import joblib
import numpy as np
from sklearn.impute import SimpleImputer
from sklearn.linear_model import Ridge
from sklearn.metrics import mean_absolute_error, r2_score, root_mean_squared_error
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from xgboost import XGBRegressor

from ml.advanced_ev_intelligence.configs.settings import (
    ARTIFACTS_DIR,
    MODEL_VERSION,
    RANDOM_SEED,
    RESIDUAL_FEATURE_COLUMNS,
    ensure_adv_directories,
    save_reproducibility_config,
)
from ml.advanced_ev_intelligence.training.split_protocol import load_and_split_energy_datasets

logger = logging.getLogger(__name__)


def _metrics(y_true: np.ndarray, y_pred: np.ndarray) -> Dict[str, float]:
    return {
        "mae_kwh": round(float(mean_absolute_error(y_true, y_pred)), 5),
        "rmse_kwh": round(float(root_mean_squared_error(y_true, y_pred)), 5),
        "r2": round(float(r2_score(y_true, y_pred)), 5),
        "bias_kwh": round(float(np.mean(y_pred - y_true)), 5),
    }


def train_residual_and_baselines() -> Dict[str, Any]:
    """Fit Residual XGBoost + isolated comparative baselines strictly on the `train` split."""
    ensure_adv_directories()
    save_reproducibility_config()

    df, splits, unseen_vehicles = load_and_split_energy_datasets()
    train_idx = splits["train"]
    cal_idx = splits["cal"]

    X_all = df[RESIDUAL_FEATURE_COLUMNS].copy()
    y_actual = df["actual_energy_kwh"].to_numpy(dtype=float)
    y_phys = df["physics_energy_kwh"].to_numpy(dtype=float)
    y_residual = y_actual - y_phys

    X_train = X_all.iloc[train_idx]
    y_res_train = y_residual[train_idx]
    y_act_train = y_actual[train_idx]

    # Weight samples mildly by 1 / sqrt(1 + physics_kwh) so 150-kWh truck intervals don't overwhelm 0.4-kWh car legs
    sample_weights = 1.0 / np.sqrt(1.0 + np.maximum(0.1, y_phys[train_idx]))

    # 1. Grey-Box Residual XGBoost Pipeline
    residual_xgb = Pipeline(
        steps=[
            ("imputer", SimpleImputer(strategy="median")),
            (
                "xgb",
                XGBRegressor(
                    n_estimators=320,
                    learning_rate=0.035,
                    max_depth=4,
                    min_child_weight=4,
                    subsample=0.85,
                    colsample_bytree=0.85,
                    reg_alpha=0.15,
                    reg_lambda=2.5,
                    objective="reg:squarederror",
                    random_state=RANDOM_SEED,
                    n_jobs=-1,
                ),
            ),
        ]
    )
    residual_xgb.fit(X_train, y_res_train, xgb__sample_weight=sample_weights)

    # 2. Comparative Linear Regression (Ridge) Baseline — stored in advanced artifacts without overwriting existing models
    direct_cols = [c for c in RESIDUAL_FEATURE_COLUMNS if c not in ("physics_energy_kwh", "physics_regen_kwh")]
    linear_baseline = Pipeline(
        steps=[
            ("imputer", SimpleImputer(strategy="median")),
            ("scaler", StandardScaler()),
            ("ridge", Ridge(alpha=2.0, random_state=RANDOM_SEED)),
        ]
    )
    linear_baseline.fit(X_all[direct_cols].iloc[train_idx], y_act_train)

    # 3. Comparative Direct XGBoost Baseline (without physics backbone)
    direct_xgb = Pipeline(
        steps=[
            ("imputer", SimpleImputer(strategy="median")),
            (
                "xgb",
                XGBRegressor(
                    n_estimators=320,
                    learning_rate=0.035,
                    max_depth=5,
                    min_child_weight=3,
                    subsample=0.85,
                    colsample_bytree=0.85,
                    reg_alpha=0.15,
                    reg_lambda=2.0,
                    objective="reg:squarederror",
                    random_state=RANDOM_SEED,
                    n_jobs=-1,
                ),
            ),
        ]
    )
    direct_xgb.fit(X_all[direct_cols].iloc[train_idx], y_act_train, xgb__sample_weight=sample_weights)

    # Record empirical training domain bounds for OOD detection at inference time
    feature_bounds: Dict[str, Dict[str, float]] = {}
    for col in RESIDUAL_FEATURE_COLUMNS:
        s = X_train[col].dropna()
        feature_bounds[col] = {
            "min": round(float(s.min()), 5),
            "p01": round(float(s.quantile(0.01)), 5),
            "median": round(float(s.median()), 5),
            "p99": round(float(s.quantile(0.99)), 5),
            "max": round(float(s.max()), 5),
        }

    # Quick validation check on `cal` split (leaving `test_all` untouched!)
    pred_cal_hybrid = np.maximum(0.01, y_phys[cal_idx] + residual_xgb.predict(X_all.iloc[cal_idx]))
    cal_metrics = _metrics(y_actual[cal_idx], pred_cal_hybrid)
    logger.info(
        "Grey-Box Hybrid Validation (`cal` split, n=%d): MAE=%.4f kWh | RMSE=%.4f kWh | R²=%.4f",
        len(cal_idx),
        cal_metrics["mae_kwh"],
        cal_metrics["rmse_kwh"],
        cal_metrics["r2"],
    )

    hybrid_bundle = {
        "model_name": "evora_greybox_physics_residual_xgboost",
        "model_version": MODEL_VERSION,
        "trained_at_utc": datetime.now(timezone.utc).isoformat(),
        "feature_columns": RESIDUAL_FEATURE_COLUMNS,
        "feature_bounds": feature_bounds,
        "residual_xgb_pipeline": residual_xgb,
        "train_sample_count": int(len(train_idx)),
        "unseen_heldout_vehicles": unseen_vehicles,
        "validation_cal_metrics": cal_metrics,
    }
    hybrid_path = ARTIFACTS_DIR / "hybrid_physics_residual_xgb.joblib"
    joblib.dump(hybrid_bundle, hybrid_path)

    baselines_bundle = {
        "direct_feature_columns": direct_cols,
        "linear_regression_pipeline": linear_baseline,
        "direct_xgb_pipeline": direct_xgb,
    }
    joblib.dump(baselines_bundle, ARTIFACTS_DIR / "energy_comparative_baselines.joblib")
    logger.info("Saved grey-box residual artifact -> %s", hybrid_path)
    return hybrid_bundle


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
    train_residual_and_baselines()
