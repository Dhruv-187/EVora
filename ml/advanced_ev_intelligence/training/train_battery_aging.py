"""Train Model 3 (Cell-ID-Grouped Lithium-Ion Battery Degradation XGBoost with Monotonicity)."""

from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from typing import Any, Dict

import joblib
import numpy as np
import pandas as pd
from sklearn.impute import SimpleImputer
from sklearn.metrics import mean_absolute_error, r2_score, root_mean_squared_error
from sklearn.model_selection import GroupKFold, GroupShuffleSplit
from sklearn.pipeline import Pipeline
from xgboost import XGBRegressor

from ml.advanced_ev_intelligence.battery_aging.aging_model import (
    AGING_FEATURE_COLUMNS,
    build_aging_feature_dict,
)
from ml.advanced_ev_intelligence.configs.settings import (
    ARTIFACTS_DIR,
    EVALUATION_DIR,
    MODEL_VERSION,
    PROCESSED_DIR,
    RANDOM_SEED,
    ensure_adv_directories,
)

logger = logging.getLogger(__name__)


def _metrics(y_true: np.ndarray, y_pred: np.ndarray) -> Dict[str, float]:
    return {
        "mae_pct": round(float(mean_absolute_error(y_true, y_pred)), 4),
        "rmse_pct": round(float(root_mean_squared_error(y_true, y_pred)), 4),
        "r2": round(float(r2_score(y_true, y_pred)), 4),
    }


def train_battery_aging_model() -> Dict[str, Any]:
    """Train cell-grouped Li-ion capacity fade model and evaluate on held-out battery cells."""
    ensure_adv_directories()
    parquet_path = PROCESSED_DIR / "batterylife_li_ion_aging.parquet"
    if not parquet_path.exists():
        raise FileNotFoundError(f"Processed battery aging Parquet not found: {parquet_path}")

    df = pd.read_parquet(parquet_path)

    feat_rows = [
        build_aging_feature_dict(
            equivalent_full_cycles=float(r["equivalent_full_cycles"]),
            chemistry=str(r["chemistry"]),
            cell_format=str(r["form_factor"]),
            operating_temp_c=float(r["operating_temp_c"]),
            charge_c_rate=float(r["charge_c_rate"]),
            discharge_c_rate=float(r["discharge_c_rate"]),
            dod_pct=float(r["dod_pct"]),
            soc_mean_pct=float(r["soc_mean_pct"]),
            nominal_cell_capacity_ah=float(r["nominal_cell_capacity_ah"]),
        )
        for _, r in df.iterrows()
    ]
    X = pd.DataFrame(feat_rows, columns=AGING_FEATURE_COLUMNS)
    y_fade = df["capacity_fade_pct"].to_numpy(dtype=float)
    cell_groups = df["cell_id"].astype(str).to_numpy()

    # Strict cell_id group split: 0 cycles from held-out test cells ever enter training!
    splitter = GroupShuffleSplit(n_splits=1, test_size=0.22, random_state=RANDOM_SEED)
    train_idx, test_idx = next(splitter.split(X, y_fade, groups=cell_groups))

    X_train, X_test = X.iloc[train_idx], X.iloc[test_idx]
    y_train, y_test = y_fade[train_idx], y_fade[test_idx]
    df_test = df.iloc[test_idx].copy()

    # Enforce physical monotonicity: capacity_fade_pct must be non-decreasing (+1) wrt equivalent_full_cycles!
    monotone_tuple = tuple(1 if c == "equivalent_full_cycles" else 0 for c in AGING_FEATURE_COLUMNS)

    def _make_aging_pipe() -> Pipeline:
        return Pipeline(
            steps=[
                ("imputer", SimpleImputer(strategy="median")),
                (
                    "xgb",
                    XGBRegressor(
                        n_estimators=320,
                        learning_rate=0.04,
                        max_depth=5,
                        min_child_weight=4,
                        subsample=0.85,
                        colsample_bytree=0.85,
                        reg_lambda=2.0,
                        monotone_constraints=monotone_tuple,
                        objective="reg:squarederror",
                        random_state=RANDOM_SEED,
                        n_jobs=-1,
                    ),
                ),
            ]
        )

    # 5-fold Cell-Grouped Cross-Validation on train cells
    gkf = GroupKFold(n_splits=min(5, len(np.unique(cell_groups[train_idx]))))
    cv_maes, cv_rmses, cv_r2s = [], [], []
    for tr_f, va_f in gkf.split(X_train, y_train, groups=cell_groups[train_idx]):
        p = _make_aging_pipe()
        p.fit(X_train.iloc[tr_f], y_train[tr_f])
        pr = np.clip(p.predict(X_train.iloc[va_f]), 0.0, 65.0)
        m = _metrics(y_train[va_f], pr)
        cv_maes.append(m["mae_pct"])
        cv_rmses.append(m["rmse_pct"])
        cv_r2s.append(m["r2"])

    final_pipe = _make_aging_pipe()
    final_pipe.fit(X_train, y_train)

    y_pred_test = np.clip(final_pipe.predict(X_test), 0.0, 65.0)
    overall_test = _metrics(y_test, y_pred_test)
    logger.info(
        "Held-Out Battery Cells Test (n_samples=%d, n_cells=%d) -> MAE=%.3f%% | RMSE=%.3f%% | R²=%.4f",
        len(y_test),
        df_test["cell_id"].nunique(),
        overall_test["mae_pct"],
        overall_test["rmse_pct"],
        overall_test["r2"],
    )

    by_chemistry: Dict[str, Any] = {}
    rmse_by_chem: Dict[str, float] = {}
    for chem, grp in df_test.groupby("chemistry"):
        local_pos = [df_test.index.get_loc(i) for i in grp.index]
        yt = y_test[local_pos]
        yp = y_pred_test[local_pos]
        if len(yt) >= 3:
            cm = _metrics(yt, yp)
            by_chemistry[str(chem)] = {
                "n_test_samples": int(len(yt)),
                "n_heldout_cells": int(grp["cell_id"].nunique()),
                **cm,
            }
            rmse_by_chem[str(chem)] = cm["rmse_pct"]

    by_cohort: Dict[str, Any] = {}
    for coh, grp in df_test.groupby("cohort"):
        local_pos = [df_test.index.get_loc(i) for i in grp.index]
        yt = y_test[local_pos]
        yp = y_pred_test[local_pos]
        if len(yt) >= 3:
            by_cohort[str(coh)] = {
                "n_test_samples": int(len(yt)),
                "n_heldout_cells": int(grp["cell_id"].nunique()),
                **_metrics(yt, yp),
            }

    median_ah_by_chem = (
        df.groupby("chemistry")["nominal_cell_capacity_ah"].median().round(4).to_dict()
    )

    eval_report = {
        "model_name": "evora_batterylife_li_ion_xgb",
        "model_version": MODEL_VERSION,
        "trained_at_utc": datetime.now(timezone.utc).isoformat(),
        "total_samples": int(len(df)),
        "total_unique_cells": int(df["cell_id"].nunique()),
        "train_cells": int(pd.Series(cell_groups[train_idx]).nunique()),
        "heldout_test_cells": int(pd.Series(cell_groups[test_idx]).nunique()),
        "cohorts_included": sorted(df["cohort"].unique().tolist()),
        "chemistries_included": sorted(df["chemistry"].unique().tolist()),
        "cell_grouped_5fold_cv": {
            "mae_pct_mean": round(float(np.mean(cv_maes)), 4),
            "rmse_pct_mean": round(float(np.mean(cv_rmses)), 4),
            "r2_mean": round(float(np.mean(cv_r2s)), 4),
        },
        "heldout_cells_test_overall": overall_test,
        "heldout_test_by_chemistry": by_chemistry,
        "heldout_test_by_cohort": by_cohort,
        "domain_limitations": [
            "Trained on standardized laboratory Lithium-Ion cell cycling (LFP, NMC, NCA, LCO, NMC_LCO); non-Li-ion (Na-ion, Zn-ion) excluded.",
            "Laboratory constant-protocol chamber cycling differs from dynamic multi-cell EV pack duty cycles with active thermal BMS.",
            "Per-trip vehicle degradation allocation requires valid energy throughput and configurable pack thermal scaling.",
        ],
    }

    artifact = {
        "model_name": "evora_batterylife_li_ion_xgb",
        "model_version": MODEL_VERSION,
        "feature_columns": AGING_FEATURE_COLUMNS,
        "aging_xgb_pipeline": final_pipe,
        "overall_heldout_rmse_pct": overall_test["rmse_pct"],
        "heldout_rmse_by_chemistry": rmse_by_chem,
        "median_cell_ah_by_chemistry": median_ah_by_chem,
        "evaluation_summary": eval_report,
    }
    joblib.dump(artifact, ARTIFACTS_DIR / "battery_aging_xgb.joblib")
    rep_path = EVALUATION_DIR / "reports" / "battery_aging_evaluation.json"
    rep_path.write_text(json.dumps(eval_report, indent=2), encoding="utf-8")
    logger.info("Saved battery aging model & evaluation -> %s", rep_path)
    return eval_report


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
    train_battery_aging_model()
