"""SQLite-persisted 1D Bayesian/Kalman per-vehicle efficiency adapter with strict telemetry gates."""

from __future__ import annotations

import contextlib
import hashlib
import re
import sqlite3
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Optional

import numpy as np

from ml.advanced_ev_intelligence.configs.settings import (
    ARTIFACTS_DIR,
    VEHICLE_CLASS_PRIORS,
)

DEFAULT_KALMAN_DB_PATH = ARTIFACTS_DIR / "vehicle_kalman_state.sqlite3"

# Physical bounds on vehicle efficiency multiplier theta_vehicle
THETA_MIN = 0.65
THETA_MAX = 1.55
PROCESS_VARIANCE_Q = 0.0004  # Small random-walk drift per completed trip

# Plausible battery-side energy intensity bounds (Wh/km) by vehicle class
CLASS_WH_PER_KM_BOUNDS = {
    "passenger_bev": (55.0, 580.0),
    "phev_electric_mode": (55.0, 580.0),
    "light_commercial_van": (110.0, 850.0),
    "heavy_electric_truck_ehgv": (550.0, 3400.0),
}

EMAIL_PATTERN = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]+")


def sanitize_pseudonymous_vehicle_id(raw_vehicle_id: str) -> str:
    """Enforce pseudonymous vehicle IDs; hash automatically if PII-like patterns appear."""
    cleaned = str(raw_vehicle_id).strip()
    if not cleaned:
        raise ValueError("vehicle_id must be non-empty.")
    if EMAIL_PATTERN.search(cleaned) or " " in cleaned and len(cleaned) > 24:
        digest = hashlib.sha256(cleaned.encode("utf-8")).hexdigest()[:12]
        return f"PSEUDO-VEH-{digest}"
    return cleaned


@dataclass
class VehicleKalmanState:
    """Persisted per-vehicle efficiency multiplier state and adaptation provenance."""

    vehicle_id: str
    vehicle_class: str
    theta_vehicle: float
    theta_std: float
    n_verified_trips: int
    adaptation_status: str  # "cold_start" | "calibrating" | "calibrated"
    last_updated_utc: Optional[str]

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass
class TripTelemetryObservation:
    """Completed-trip observation submitted to the online Kalman updater."""

    vehicle_id: str
    vehicle_class: str
    actual_battery_energy_kwh: Optional[float]
    physics_energy_kwh: float
    predicted_residual_kwh: float
    distance_km: Optional[float]
    duration_min: Optional[float]
    trip_timestamp_utc: Optional[str] = None
    energy_measurement_source: str = "verified_battery_sensor"
    is_synthetic_or_predicted: bool = False
    counter_frozen_or_corrupted: bool = False
    telemetry_stale_or_gapped: bool = False


@dataclass
class KalmanUpdateResult:
    """Outcome of a Kalman adaptation request, including audit rejection details if rejected."""

    accepted: bool
    rejection_reason: Optional[str]
    previous_theta: float
    updated_theta: float
    updated_theta_std: float
    kalman_gain: float
    innovation_kwh: float
    n_verified_trips: int
    adaptation_status: str
    vehicle_id: str

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


class OnlineVehicleKalmanAdapter:
    """Lightweight recursive 1D Kalman state estimator persisted in SQLite."""

    def __init__(self, db_path: Path = DEFAULT_KALMAN_DB_PATH) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    @contextlib.contextmanager
    def _connect(self):
        conn = sqlite3.connect(str(self.db_path), timeout=15.0)
        conn.row_factory = sqlite3.Row
        try:
            yield conn
        finally:
            conn.close()

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS vehicle_kalman_state (
                    vehicle_id TEXT PRIMARY KEY,
                    vehicle_class TEXT NOT NULL,
                    theta_mean REAL NOT NULL,
                    theta_variance REAL NOT NULL,
                    n_verified_trips INTEGER NOT NULL,
                    last_trip_timestamp_utc TEXT,
                    last_updated_utc TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS kalman_update_audit (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    vehicle_id TEXT NOT NULL,
                    accepted INTEGER NOT NULL,
                    rejection_reason TEXT,
                    actual_energy_kwh REAL,
                    physics_energy_kwh REAL,
                    theta_before REAL,
                    theta_after REAL,
                    logged_at_utc TEXT NOT NULL
                )
                """
            )
            conn.commit()

    @staticmethod
    def _status_label(n_trips: int) -> str:
        if n_trips < 2:
            return "cold_start"
        if n_trips < 5:
            return "calibrating"
        return "calibrated"

    def get_state(self, vehicle_id: str, vehicle_class: str = "passenger_bev") -> VehicleKalmanState:
        """Retrieve current vehicle state, returning the class Cold-Start prior if unseen."""
        vid = sanitize_pseudonymous_vehicle_id(vehicle_id)
        prior = VEHICLE_CLASS_PRIORS.get(vehicle_class, VEHICLE_CLASS_PRIORS["passenger_bev"])

        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM vehicle_kalman_state WHERE vehicle_id = ?", (vid,)
            ).fetchone()

        if row is None:
            return VehicleKalmanState(
                vehicle_id=vid,
                vehicle_class=prior.vehicle_class,
                theta_vehicle=round(prior.theta_prior_mean, 5),
                theta_std=round(prior.theta_prior_std, 5),
                n_verified_trips=0,
                adaptation_status="cold_start",
                last_updated_utc=None,
            )

        n_trips = int(row["n_verified_trips"])
        return VehicleKalmanState(
            vehicle_id=vid,
            vehicle_class=str(row["vehicle_class"]),
            theta_vehicle=round(float(row["theta_mean"]), 5),
            theta_std=round(float(np.sqrt(max(1e-8, float(row["theta_variance"])))), 5),
            n_verified_trips=n_trips,
            adaptation_status=self._status_label(n_trips),
            last_updated_utc=str(row["last_updated_utc"]),
        )

    def _validate_observation(
        self, obs: TripTelemetryObservation, last_trip_ts: Optional[str]
    ) -> Optional[str]:
        """Enforce mandatory Section 03C telemetry quality & anti-feedback rejection rules."""
        if obs.is_synthetic_or_predicted:
            return "rejected_synthetic_or_self_prediction"

        valid_sources = {"verified_battery_sensor", "verified_vehicle_energy_counter"}
        if obs.energy_measurement_source not in valid_sources:
            return f"rejected_unverified_energy_source:{obs.energy_measurement_source}"

        if obs.counter_frozen_or_corrupted:
            return "rejected_frozen_or_corrupted_counter"

        if obs.telemetry_stale_or_gapped:
            return "rejected_stale_or_gapped_telemetry"

        if obs.actual_battery_energy_kwh is None or np.isnan(float(obs.actual_battery_energy_kwh)):
            return "rejected_missing_actual_energy"

        if obs.actual_battery_energy_kwh <= 0.02:
            return "rejected_non_positive_or_zero_energy"

        if obs.physics_energy_kwh <= 0.02 or np.isnan(float(obs.physics_energy_kwh)):
            return "rejected_invalid_physics_baseline"

        if obs.distance_km is None or np.isnan(float(obs.distance_km)) or obs.distance_km < 0.5 or obs.distance_km > 1500.0:
            return "rejected_implausible_distance"

        if obs.duration_min is None or np.isnan(float(obs.duration_min)) or obs.duration_min < 1.0 or obs.duration_min > 1200.0:
            return "rejected_invalid_duration"

        implied_speed_kmh = obs.distance_km / (obs.duration_min / 60.0)
        if implied_speed_kmh < 2.0 or implied_speed_kmh > 135.0:
            return "rejected_implausible_average_speed"

        low_wh, high_wh = CLASS_WH_PER_KM_BOUNDS.get(obs.vehicle_class, (50.0, 3500.0))
        actual_wh_per_km = (obs.actual_battery_energy_kwh * 1000.0) / obs.distance_km
        if actual_wh_per_km < low_wh or actual_wh_per_km > high_wh:
            return f"rejected_implausible_wh_per_km:{actual_wh_per_km:.1f}"

        if obs.trip_timestamp_utc is not None:
            try:
                ts_parsed = datetime.fromisoformat(obs.trip_timestamp_utc.replace("Z", "+00:00"))
                if last_trip_ts is not None:
                    prev_parsed = datetime.fromisoformat(last_trip_ts.replace("Z", "+00:00"))
                    if ts_parsed <= prev_parsed:
                        return "rejected_non_monotonic_or_duplicate_timestamp"
            except ValueError:
                return "rejected_malformed_timestamp"

        return None

    def update_from_verified_trip(self, obs: TripTelemetryObservation) -> KalmanUpdateResult:
        """Update per-vehicle theta_vehicle via 1D Kalman filtering if observation passes all gates."""
        vid = sanitize_pseudonymous_vehicle_id(obs.vehicle_id)
        prior = VEHICLE_CLASS_PRIORS.get(obs.vehicle_class, VEHICLE_CLASS_PRIORS["passenger_bev"])
        now_utc = datetime.now(timezone.utc).isoformat()

        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM vehicle_kalman_state WHERE vehicle_id = ?", (vid,)
            ).fetchone()

            if row is None:
                theta_prev = prior.theta_prior_mean
                var_prev = prior.theta_prior_std ** 2
                n_prev = 0
                last_ts = None
            else:
                theta_prev = float(row["theta_mean"])
                var_prev = float(row["theta_variance"])
                n_prev = int(row["n_verified_trips"])
                last_ts = row["last_trip_timestamp_utc"]

            rejection = self._validate_observation(obs, last_ts)
            if rejection is not None:
                conn.execute(
                    """
                    INSERT INTO kalman_update_audit
                    (vehicle_id, accepted, rejection_reason, actual_energy_kwh, physics_energy_kwh,
                     theta_before, theta_after, logged_at_utc)
                    VALUES (?, 0, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        vid,
                        rejection,
                        obs.actual_battery_energy_kwh,
                        obs.physics_energy_kwh,
                        theta_prev,
                        theta_prev,
                        now_utc,
                    ),
                )
                conn.commit()
                return KalmanUpdateResult(
                    accepted=False,
                    rejection_reason=rejection,
                    previous_theta=round(theta_prev, 5),
                    updated_theta=round(theta_prev, 5),
                    updated_theta_std=round(float(np.sqrt(var_prev)), 5),
                    kalman_gain=0.0,
                    innovation_kwh=0.0,
                    n_verified_trips=n_prev,
                    adaptation_status=self._status_label(n_prev),
                    vehicle_id=vid,
                )

            assert obs.actual_battery_energy_kwh is not None
            # 1D Kalman Filter update for y_obs = E_actual - r_hat = theta * E_phys + eps
            H = float(obs.physics_energy_kwh)
            y_obs = float(obs.actual_battery_energy_kwh) - float(obs.predicted_residual_kwh)

            # Measurement noise variance R accounts for route stochasticity + hourly counter quantization floor
            if obs.energy_measurement_source == "verified_vehicle_energy_counter":
                R = (0.28 * H) ** 2 + 18.0
            else:
                R = (0.18 * H) ** 2 + 0.08

            var_pred = var_prev + PROCESS_VARIANCE_Q
            innovation = y_obs - (theta_prev * H)
            S = (H ** 2) * var_pred + R
            K = (var_pred * H) / max(1e-9, S)

            theta_post = float(np.clip(theta_prev + K * innovation, THETA_MIN, THETA_MAX))
            var_post = max(1e-5, (1.0 - K * H) * var_pred)
            n_post = n_prev + 1

            conn.execute(
                """
                INSERT INTO vehicle_kalman_state
                (vehicle_id, vehicle_class, theta_mean, theta_variance, n_verified_trips,
                 last_trip_timestamp_utc, last_updated_utc)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(vehicle_id) DO UPDATE SET
                    vehicle_class = excluded.vehicle_class,
                    theta_mean = excluded.theta_mean,
                    theta_variance = excluded.theta_variance,
                    n_verified_trips = excluded.n_verified_trips,
                    last_trip_timestamp_utc = COALESCE(excluded.last_trip_timestamp_utc, vehicle_kalman_state.last_trip_timestamp_utc),
                    last_updated_utc = excluded.last_updated_utc
                """,
                (vid, prior.vehicle_class, theta_post, var_post, n_post, obs.trip_timestamp_utc, now_utc),
            )
            conn.execute(
                """
                INSERT INTO kalman_update_audit
                (vehicle_id, accepted, rejection_reason, actual_energy_kwh, physics_energy_kwh,
                 theta_before, theta_after, logged_at_utc)
                VALUES (?, 1, NULL, ?, ?, ?, ?, ?)
                """,
                (vid, obs.actual_battery_energy_kwh, H, theta_prev, theta_post, now_utc),
            )
            conn.commit()

        return KalmanUpdateResult(
            accepted=True,
            rejection_reason=None,
            previous_theta=round(theta_prev, 5),
            updated_theta=round(theta_post, 5),
            updated_theta_std=round(float(np.sqrt(var_post)), 5),
            kalman_gain=round(float(K), 6),
            innovation_kwh=round(float(innovation), 5),
            n_verified_trips=n_post,
            adaptation_status=self._status_label(n_post),
            vehicle_id=vid,
        )
