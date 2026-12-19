"""Train, cross-validate, and evaluate Random Forest & XGBoost EV energy models."""

from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Tuple

import joblib
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import seaborn as sns
from sklearn.ensemble import RandomForestRegressor
from sklearn.metrics import mean_absolute_error, median_absolute_error, r2_score, root_mean_squared_error
from sklearn.model_selection import GroupKFold, GroupShuffleSplit, cross_validate
from xgboost import XGBRegressor

from src.config import (
    BEST_MODEL_PATH,
    EVAL_OUTPUT_DIR,
    EVALUATION_METRICS_PATH,
    FEATURE_COLUMNS,
    MODEL_METADATA_PATH,
    PROCESSED_SEGMENTS_CSV,
    RANDOM_SEED,
    RF_MODEL_PATH,
    TARGET_COLUMN,
    XGB_MODEL_PATH,
    ensure_directories,
)
from src.energy_estimator import DistanceNormalizedEnergyRegressor, INTENSITY_FEATURE_NAMES

logger = logging.getLogger(__name__)


def _compute_regression_metrics(y_true: np.ndarray, y_pred: np.ndarray) -> Dict[str, float]:
    """Compute MAE, RMSE, R², MedAE, and MAPE for energy consumption predictions (kWh)."""
    mae = float(mean_absolute_error(y_true, y_pred))
    rmse = float(root_mean_squared_error(y_true, y_pred))
    r2 = float(r2_score(y_true, y_pred))
    medae = float(median_absolute_error(y_true, y_pred))
    nonzero = np.abs(y_true) > 1e-6
    mape = float(np.mean(np.abs((y_true[nonzero] - y_pred[nonzero]) / y_true[nonzero])) * 100.0)
    return {
        "mae_kwh": round(mae, 5),
        "rmse_kwh": round(rmse, 5),
        "r2": round(r2, 5),
        "median_ae_kwh": round(medae, 5),
        "mape_pct": round(mape, 2),
    }


def _build_models() -> Dict[str, DistanceNormalizedEnergyRegressor]:
    """Construct physics-informed Random Forest and XGBoost energy regressors."""
    rf_model = DistanceNormalizedEnergyRegressor(
        RandomForestRegressor(
            n_estimators=350,
            max_depth=16,
            min_samples_leaf=2,
            max_features="sqrt",
            random_state=RANDOM_SEED,
            n_jobs=-1,
        )
    )

    xgb_model = DistanceNormalizedEnergyRegressor(
        XGBRegressor(
            n_estimators=350,
            learning_rate=0.04,
            max_depth=5,
            min_child_weight=3,
            subsample=0.85,
            colsample_bytree=0.85,
            reg_alpha=0.1,
            reg_lambda=2.0,
            objective="reg:squarederror",
            random_state=RANDOM_SEED,
            n_jobs=-1,
        )
    )

    return {
        "random_forest": rf_model,
        "xgboost": xgb_model,
    }


def _generate_evaluation_plots(
    y_test: np.ndarray,
    predictions: Dict[str, np.ndarray],
    metrics: Dict[str, Dict[str, Any]],
    best_model_name: str,
    best_pipeline: DistanceNormalizedEnergyRegressor,
    output_dir: Path,
) -> None:
    """Create diagnostic plots comparing Random Forest and XGBoost accuracy."""
    sns.set_theme(style="whitegrid")
    output_dir.mkdir(parents=True, exist_ok=True)

    # 1. Model Comparison Bar Chart (MAE, RMSE, R²)
    names = ["Random Forest", "XGBoost"]
    keys = ["random_forest", "xgboost"]
    maes = [metrics[k]["test"]["mae_kwh"] for k in keys]
    rmses = [metrics[k]["test"]["rmse_kwh"] for k in keys]
    r2s = [metrics[k]["test"]["r2"] for k in keys]

    fig, axes = plt.subplots(1, 3, figsize=(14, 4.5))
    axes[0].bar(names, maes, color=["#4c72b0", "#dd8452"])
    axes[0].set_title("Test MAE (kWh) — Lower is Better")
    for i, v in enumerate(maes):
        axes[0].text(i, v, f"{v:.4f}", ha="center", va="bottom", fontweight="bold")

    axes[1].bar(names, rmses, color=["#4c72b0", "#dd8452"])
    axes[1].set_title("Test RMSE (kWh) — Lower is Better")
    for i, v in enumerate(rmses):
        axes[1].text(i, v, f"{v:.4f}", ha="center", va="bottom", fontweight="bold")

    axes[2].bar(names, r2s, color=["#4c72b0", "#dd8452"])
    axes[2].set_ylim(0, 1.05)
    axes[2].set_title("Test R² — Higher is Better")
    for i, v in enumerate(r2s):
        axes[2].text(i, v, f"{v:.4f}", ha="center", va="bottom", fontweight="bold")

    plt.tight_layout()
    fig.savefig(output_dir / "01_model_comparison.png", dpi=150)
    plt.close(fig)

    # 2. Actual vs Predicted Parity Plots
    fig, axes = plt.subplots(1, 2, figsize=(13, 5.5))
    max_val = float(max(np.max(y_test), max(np.max(p) for p in predictions.values()))) * 1.05
    for ax, key, label, color in zip(
        axes, keys, names, ["#4c72b0", "#dd8452"]
    ):
        y_pred = predictions[key]
        m = metrics[key]["test"]
        ax.scatter(y_test, y_pred, alpha=0.55, s=24, color=color, edgecolors="none")
        ax.plot([0, max_val], [0, max_val], "r--", lw=1.5, label="Perfect Prediction")
        ax.set_xlim(0, max_val)
        ax.set_ylim(0, max_val)
        ax.set_xlabel("Actual Energy Consumed (kWh)")
        ax.set_ylabel("Predicted Energy Consumed (kWh)")
        ax.set_title(
            f"{label} Parity Plot\nMAE={m['mae_kwh']:.4f} kWh | RMSE={m['rmse_kwh']:.4f} kWh | R²={m['r2']:.4f}"
        )
        ax.legend()
    plt.tight_layout()
    fig.savefig(output_dir / "02_actual_vs_predicted_parity.png", dpi=150)
    plt.close(fig)

    # 3. Residual Distribution & Feature Importance of Best Model
    best_pred = predictions[best_model_name]
    residuals = y_test - best_pred
    importances = pd.Series(
        best_pipeline.feature_importances_, index=INTENSITY_FEATURE_NAMES
    ).sort_values(ascending=True)

    fig, axes = plt.subplots(1, 2, figsize=(14, 5.5))
    sns.histplot(residuals, bins=35, kde=True, ax=axes[0], color="#2ca02c")
    axes[0].axvline(0.0, color="red", linestyle="--")
    axes[0].set_title(f"{best_model_name.upper()} Holdout Residual Distribution (Actual - Predicted)")
    axes[0].set_xlabel("Prediction Error (kWh)")

    importances.plot(kind="barh", ax=axes[1], color="#1f77b4")
    axes[1].set_title(f"{best_model_name.upper()} Feature Importances")
    axes[1].set_xlabel("Importance Score")
    plt.tight_layout()
    fig.savefig(output_dir / "03_residuals_and_feature_importance.png", dpi=150)
    plt.close(fig)


def train_and_evaluate(
    dataset_csv: Path = PROCESSED_SEGMENTS_CSV,
) -> Tuple[str, Dict[str, Any]]:
    """Train Random Forest and XGBoost on real eVED segments, evaluate, and persist via Joblib."""
    ensure_directories()
    if not dataset_csv.exists():
        raise FileNotFoundError(f"Processed dataset not found: {dataset_csv}")

    df = pd.read_csv(dataset_csv)
    X = df[FEATURE_COLUMNS].copy()
    y = df[TARGET_COLUMN].to_numpy(dtype=float)
    groups = df["trip_group_id"].astype(str).to_numpy()

    # Trip-grouped 80/20 split to prevent segments from the same real trip leaking across splits
    splitter = GroupShuffleSplit(n_splits=1, test_size=0.20, random_state=RANDOM_SEED)
    train_idx, test_idx = next(splitter.split(X, y, groups))

    X_train, X_test = X.iloc[train_idx], X.iloc[test_idx]
    y_train, y_test = y[train_idx], y[test_idx]
    groups_train = groups[train_idx]

    models = _build_models()
    cv = GroupKFold(n_splits=5)
    scoring = {
        "mae": "neg_mean_absolute_error",
        "rmse": "neg_root_mean_squared_error",
        "r2": "r2",
    }

    evaluation_results: Dict[str, Any] = {
        "evaluated_at_utc": datetime.now(timezone.utc).isoformat(),
        "dataset_path": str(dataset_csv),
        "total_samples": int(len(df)),
        "train_samples": int(len(X_train)),
        "test_samples": int(len(X_test)),
        "unique_trip_groups": int(pd.Series(groups).nunique()),
        "models": {},
    }

    fitted_models: Dict[str, DistanceNormalizedEnergyRegressor] = {}
    test_predictions: Dict[str, np.ndarray] = {}

    for name, pipeline in models.items():
        logger.info("Running 5-fold trip-grouped cross-validation for %s...", name)
        cv_out = cross_validate(
            pipeline,
            X_train,
            y_train,
            groups=groups_train,
            cv=cv,
            scoring=scoring,
            n_jobs=-1,
        )

        logger.info("Fitting %s on full training split (%d samples)...", name, len(X_train))
        pipeline.fit(X_train, y_train)
        y_pred_test = np.clip(pipeline.predict(X_test), 0.0, None)
        y_pred_train = np.clip(pipeline.predict(X_train), 0.0, None)

        fitted_models[name] = pipeline
        test_predictions[name] = y_pred_test

        test_metrics = _compute_regression_metrics(y_test, y_pred_test)
        train_metrics = _compute_regression_metrics(y_train, y_pred_train)

        evaluation_results["models"][name] = {
            "cv_5fold": {
                "mae_kwh_mean": round(float(-np.mean(cv_out["test_mae"])), 5),
                "mae_kwh_std": round(float(np.std(cv_out["test_mae"])), 5),
                "rmse_kwh_mean": round(float(-np.mean(cv_out["test_rmse"])), 5),
                "rmse_kwh_std": round(float(np.std(cv_out["test_rmse"])), 5),
                "r2_mean": round(float(np.mean(cv_out["test_r2"])), 5),
                "r2_std": round(float(np.std(cv_out["test_r2"])), 5),
            },
            "train": train_metrics,
            "test": test_metrics,
        }
        logger.info(
            "%s Test Metrics -> MAE: %.4f kWh | RMSE: %.4f kWh | R²: %.4f | MAPE: %.2f%%",
            name.upper(),
            test_metrics["mae_kwh"],
            test_metrics["rmse_kwh"],
            test_metrics["r2"],
            test_metrics["mape_pct"],
        )

    # Select winning model by lowest holdout RMSE
    best_model_name = min(
        evaluation_results["models"].keys(),
        key=lambda k: evaluation_results["models"][k]["test"]["rmse_kwh"],
    )
    best_pipeline = fitted_models[best_model_name]
    evaluation_results["selected_best_model"] = best_model_name

    # Persist all models with Joblib
    joblib.dump(fitted_models["random_forest"], RF_MODEL_PATH)
    joblib.dump(fitted_models["xgboost"], XGB_MODEL_PATH)
    joblib.dump(best_pipeline, BEST_MODEL_PATH)

    # Save metadata (feature schema + training medians for inference defaults)
    feature_defaults = X_train.median(numeric_only=True).round(4).to_dict()
    metadata = {
        "best_model_name": best_model_name,
        "feature_columns": FEATURE_COLUMNS,
        "target_column": TARGET_COLUMN,
        "feature_defaults": feature_defaults,
        "trained_at_utc": evaluation_results["evaluated_at_utc"],
        "train_samples": int(len(X_train)),
        "test_samples": int(len(X_test)),
        "best_model_test_metrics": evaluation_results["models"][best_model_name]["test"],
    }

    MODEL_METADATA_PATH.write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    EVALUATION_METRICS_PATH.write_text(json.dumps(evaluation_results, indent=2), encoding="utf-8")

    _generate_evaluation_plots(
        y_test=y_test,
        predictions=test_predictions,
        metrics=evaluation_results["models"],
        best_model_name=best_model_name,
        best_pipeline=best_pipeline,
        output_dir=EVAL_OUTPUT_DIR,
    )

    logger.info(
        "Saved models via Joblib (best=%s) -> %s",
        best_model_name,
        BEST_MODEL_PATH,
    )
    return best_model_name, evaluation_results


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
    train_and_evaluate()
