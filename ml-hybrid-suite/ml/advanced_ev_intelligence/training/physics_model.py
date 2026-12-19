"""CLI entrypoint to evaluate and audit the longitudinal physics backbone on processed datasets."""

from __future__ import annotations

import json
import logging

import numpy as np
from sklearn.metrics import mean_absolute_error, r2_score, root_mean_squared_error

from ml.advanced_ev_intelligence.configs.settings import EVALUATION_DIR, ensure_adv_directories
from ml.advanced_ev_intelligence.physics.physics_model import (
    PhysicsEnergyResult,
    ResolvedVehicleSpec,
    air_density_from_temp_c,
    estimate_segment_physics_energy,
    resolve_vehicle_spec,
)
from ml.advanced_ev_intelligence.training.split_protocol import load_and_split_energy_datasets

__all__ = [
    "PhysicsEnergyResult",
    "ResolvedVehicleSpec",
    "air_density_from_temp_c",
    "estimate_segment_physics_energy",
    "resolve_vehicle_spec",
    "evaluate_physics_backbone",
]

logger = logging.getLogger(__name__)


def evaluate_physics_backbone() -> dict:
    """Compute physics-only baseline accuracy by dataset source and vehicle class."""
    ensure_adv_directories()
    df, splits, _ = load_and_split_energy_datasets()

    report: dict = {}
    for split_name, idx in splits.items():
        if len(idx) == 0:
            continue
        sub = df.iloc[idx]
        y_true = sub["actual_energy_kwh"].to_numpy(dtype=float)
        y_phys = sub["physics_energy_kwh"].to_numpy(dtype=float)
        report[split_name] = {
            "n_samples": int(len(sub)),
            "mae_kwh": round(float(mean_absolute_error(y_true, y_phys)), 5),
            "rmse_kwh": round(float(root_mean_squared_error(y_true, y_phys)), 5),
            "r2": round(float(r2_score(y_true, y_phys)), 5),
            "bias_kwh": round(float(np.mean(y_phys - y_true)), 5),
        }

    out = EVALUATION_DIR / "reports" / "physics_baseline_metrics.json"
    out.write_text(json.dumps(report, indent=2), encoding="utf-8")
    logger.info("Physics backbone evaluation saved -> %s", out)
    return report


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
    evaluate_physics_backbone()
