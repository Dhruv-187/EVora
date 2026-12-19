"""Physics-informed scikit-learn regressor wrapper for EV energy consumption (kWh).

Tree ensembles (Random Forest / XGBoost) cannot extrapolate linearly beyond their
maximum training distance when trained directly on total kWh. By learning specific
energy intensity (kWh/km) from scale-invariant physics features (aerodynamic v²,
elevation gain/loss per km, cold-weather deficit, HVAC energy per km, stop ratio,
weight) and multiplying by distance_km, this estimator achieves higher accuracy on
holdout trips AND generalizes cleanly to long commercial delivery legs (e.g., 30-100 km).
"""

from __future__ import annotations

from typing import Any, List, Optional

import numpy as np
import pandas as pd
from sklearn.base import BaseEstimator, RegressorMixin, clone
from sklearn.impute import SimpleImputer


INTENSITY_FEATURE_NAMES: List[str] = [
    "avg_speed_kmh",
    "max_speed_kmh",
    "std_speed_kmh",
    "speed_sq_norm",
    "stop_ratio",
    "elev_gain_per_km",
    "elev_loss_per_km",
    "avg_gradient",
    "ambient_temp_c",
    "cold_temp_deficit",
    "hvac_power_kw",
    "hvac_kwh_per_km",
    "vehicle_weight_kg",
    "start_soc_pct",
    "avg_speed_limit_kmh",
    "is_pure_ev",
]


def _extract_intensity_features(X: pd.DataFrame) -> pd.DataFrame:
    """Transform raw trip/leg features into scale-invariant EV physics features."""
    df = X if isinstance(X, pd.DataFrame) else pd.DataFrame(X)
    dist = np.clip(pd.to_numeric(df["distance_km"], errors="coerce").to_numpy(dtype=float), 0.1, None)
    avg_spd = np.clip(pd.to_numeric(df["avg_speed_kmh"], errors="coerce").to_numpy(dtype=float), 3.0, None)
    elev_gain = pd.to_numeric(df["elevation_gain_m"], errors="coerce").fillna(0.0).to_numpy(dtype=float)
    elev_loss = pd.to_numeric(df["elevation_loss_m"], errors="coerce").fillna(0.0).to_numpy(dtype=float)
    temp_c = pd.to_numeric(df["ambient_temp_c"], errors="coerce").fillna(18.0).to_numpy(dtype=float)
    hvac_kw = pd.to_numeric(df["hvac_power_kw"], errors="coerce").fillna(0.0).to_numpy(dtype=float)

    out = pd.DataFrame(
        {
            "avg_speed_kmh": avg_spd,
            "max_speed_kmh": pd.to_numeric(df["max_speed_kmh"], errors="coerce").to_numpy(dtype=float),
            "std_speed_kmh": pd.to_numeric(df["std_speed_kmh"], errors="coerce").to_numpy(dtype=float),
            "speed_sq_norm": (avg_spd ** 2) / 1000.0,
            "stop_ratio": pd.to_numeric(df["stop_ratio"], errors="coerce").to_numpy(dtype=float),
            "elev_gain_per_km": elev_gain / dist,
            "elev_loss_per_km": elev_loss / dist,
            "avg_gradient": pd.to_numeric(df["avg_gradient"], errors="coerce").to_numpy(dtype=float),
            "ambient_temp_c": temp_c,
            "cold_temp_deficit": np.maximum(0.0, 18.0 - temp_c),
            "hvac_power_kw": hvac_kw,
            "hvac_kwh_per_km": hvac_kw / avg_spd,
            "vehicle_weight_kg": pd.to_numeric(df["vehicle_weight_kg"], errors="coerce").to_numpy(dtype=float),
            "start_soc_pct": pd.to_numeric(df["start_soc_pct"], errors="coerce").to_numpy(dtype=float),
            "avg_speed_limit_kmh": pd.to_numeric(df["avg_speed_limit_kmh"], errors="coerce").to_numpy(dtype=float),
            "is_pure_ev": pd.to_numeric(df["is_pure_ev"], errors="coerce").to_numpy(dtype=float),
        },
        index=df.index,
    )
    return out


class DistanceNormalizedEnergyRegressor(BaseEstimator, RegressorMixin):
    """Wraps a tree regressor to learn kWh/km and predict total energy consumption in kWh."""

    def __init__(self, estimator: Any) -> None:
        self.estimator = estimator

    def fit(self, X: pd.DataFrame, y: np.ndarray, sample_weight: Optional[np.ndarray] = None) -> "DistanceNormalizedEnergyRegressor":
        dist = np.clip(pd.to_numeric(X["distance_km"], errors="coerce").to_numpy(dtype=float), 0.1, None)
        y_arr = np.asarray(y, dtype=float)
        y_kwh_per_km = y_arr / dist

        X_phys = _extract_intensity_features(X)
        self.imputer_ = SimpleImputer(strategy="median")
        X_imp = self.imputer_.fit_transform(X_phys)

        self.estimator_ = clone(self.estimator)
        # Weight longer segments slightly higher so fit reflects total kWh accuracy
        weights = sample_weight if sample_weight is not None else np.sqrt(dist)
        self.estimator_.fit(X_imp, y_kwh_per_km, sample_weight=weights)
        self.feature_names_out_ = list(INTENSITY_FEATURE_NAMES)
        return self

    def predict(self, X: pd.DataFrame) -> np.ndarray:
        dist = np.clip(pd.to_numeric(X["distance_km"], errors="coerce").to_numpy(dtype=float), 0.05, None)
        X_phys = _extract_intensity_features(X)
        X_imp = self.imputer_.transform(X_phys)
        pred_kwh_per_km = np.clip(self.estimator_.predict(X_imp), 0.06, 0.60)
        return pred_kwh_per_km * dist

    @property
    def feature_importances_(self) -> np.ndarray:
        return self.estimator_.feature_importances_
