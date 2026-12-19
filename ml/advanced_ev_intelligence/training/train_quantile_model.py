"""Train Model 2 Quantile XGBoost estimators (q10, q50, q90, q95) on the residual target."""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Dict

import joblib
import numpy as np
from sklearn.impute import SimpleImputer
from sklearn.pipeline import Pipeline
from xgboost import XGBRegressor

from ml.advanced_ev_intelligence.configs.settings import (
    ARTIFACTS_DIR,
    MODEL_VERSION,
    RANDOM_SEED,
    RESIDUAL_FEATURE_COLUMNS,
    ensure_adv_directories,
)
from ml.advanced_ev_intelligence.training.split_protocol import load_and_split_energy_datasets

logger = logging.getLogger(__name__)


def _make_quantile_pipeline(alpha: float) -> Pipeline:
    return Pipeline(
        steps=[
            ("imputer", SimpleImputer(strategy="median")),
            (
                "qxgb",
                XGBRegressor(
                    objective="reg:quantileerror",
                    quantile_alpha=alpha,
                    n_estimators=280,
                    learning_rate=0.04,
                    max_depth=4,
                    min_child_weight=5,
                    subsample=0.85,
                    colsample_bytree=0.85,
                    reg_lambda=2.5,
                    random_state=RANDOM_SEED,
                    n_jobs=-1,
                ),
            ),
        ]
    )


def train_quantile_models() -> Dict[str, Any]:
    """Fit conditional quantile models strictly on `train` split (leaving `cal` for split conformal)."""
    ensure_adv_directories()
    df, splits, _ = load_and_split_energy_datasets()
    train_idx = splits["train"]

    X_train = df[RESIDUAL_FEATURE_COLUMNS].iloc[train_idx]
    y_phys_train = df["physics_energy_kwh"].to_numpy(dtype=float)[train_idx]
    y_act_train = df["actual_energy_kwh"].to_numpy(dtype=float)[train_idx]
    y_res_train = y_act_train - y_phys_train

    weights = 1.0 / np.sqrt(1.0 + np.maximum(0.1, y_phys_train))

    quantiles = {"q10": 0.10, "q50": 0.50, "q90": 0.90, "q95": 0.95}
    fitted: Dict[str, Pipeline] = {}

    for key, alpha in quantiles.items():
        logger.info("Training XGBoost quantile estimator %s (alpha=%.2f) on n=%d trips...", key, alpha, len(train_idx))
        pipe = _make_quantile_pipeline(alpha)
        pipe.fit(X_train, y_res_train, qxgb__sample_weight=weights)
        fitted[f"{key}_pipeline"] = pipe

    bundle = {
        "model_name": "evora_quantile_residual_xgboost",
        "model_version": MODEL_VERSION,
        "trained_at_utc": datetime.now(timezone.utc).isoformat(),
        "feature_columns": RESIDUAL_FEATURE_COLUMNS,
        "quantiles": quantiles,
        **fitted,
    }
    out_path = ARTIFACTS_DIR / "quantile_residual_xgb.joblib"
    joblib.dump(bundle, out_path)
    logger.info("Saved quantile XGBoost bundle -> %s", out_path)
    return bundle


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
    train_quantile_models()
