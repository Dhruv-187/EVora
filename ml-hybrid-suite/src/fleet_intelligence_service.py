"""Unified Fleet ML & Battery Intelligence Service for platform integration."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, List, Optional

import joblib
import numpy as np
import pandas as pd

from src.battery_monitor import (
    BatteryCapacityReport,
    BatterySpec,
    calculate_remaining_usable_capacity,
    format_soh_display,
    get_latest_measured_soh_summary,
)
from src.config import (
    BEST_MODEL_PATH,
    EVALUATION_METRICS_PATH,
    FEATURE_COLUMNS,
    MODEL_METADATA_PATH,
    RF_MODEL_PATH,
    XGB_MODEL_PATH,
)
from src.soc_predictor import DeliveryStop, RouteSOCForecast, predict_route_soc
from src.telemetry_processor import TelemetrySummary, process_recorded_vehicle_telemetry


class EVBatteryIntelligenceService:
    """High-level API exposing Member 3 ML & Battery Intelligence to the fleet platform.

    Designed for direct import by Member 1/2/4 (route optimizer, vehicle-to-delivery
    assignment engine, charging scheduler, and centralized fleet dashboard).
    """

    def __init__(
        self,
        model_choice: str = "best",
        model_path: Optional[Path] = None,
        metadata_path: Path = MODEL_METADATA_PATH,
    ) -> None:
        if model_path is not None:
            resolved_path = Path(model_path)
        elif model_choice == "xgboost":
            resolved_path = XGB_MODEL_PATH
        elif model_choice == "random_forest":
            resolved_path = RF_MODEL_PATH
        else:
            resolved_path = BEST_MODEL_PATH

        if not resolved_path.exists():
            raise FileNotFoundError(
                f"Trained model not found at {resolved_path}. Run training first."
            )

        self.model_path = resolved_path
        self.model = joblib.load(resolved_path)

        if metadata_path.exists():
            self.metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
        else:
            self.metadata = {
                "feature_columns": FEATURE_COLUMNS,
                "feature_defaults": {},
            }
        self.feature_columns: List[str] = self.metadata.get("feature_columns", FEATURE_COLUMNS)
        self.feature_defaults: Dict[str, float] = self.metadata.get("feature_defaults", {})

    def predict_energy_kwh(self, trip_features: Dict[str, float]) -> float:
        """Predict EV energy consumption in kWh for a single trip or route segment."""
        row: Dict[str, float] = {}
        for col in self.feature_columns:
            if col in trip_features and trip_features[col] is not None:
                row[col] = float(trip_features[col])
            else:
                row[col] = float(self.feature_defaults.get(col, 0.0))

        # Auto-derive duration_min if distance & speed were supplied without explicit duration
        if "duration_min" not in trip_features and row.get("avg_speed_kmh", 0.0) > 0:
            row["duration_min"] = (row["distance_km"] / row["avg_speed_kmh"]) * 60.0

        X_df = pd.DataFrame([row], columns=self.feature_columns)
        pred_kwh = float(self.model.predict(X_df)[0])
        return round(max(0.01, pred_kwh), 4)

    def predict_batch_energy_kwh(self, records: List[Dict[str, float]]) -> List[float]:
        """Batch-predict energy consumption (kWh) for multiple route segments."""
        rows = []
        for rec in records:
            row = {
                col: float(rec[col]) if col in rec and rec[col] is not None else float(self.feature_defaults.get(col, 0.0))
                for col in self.feature_columns
            }
            rows.append(row)
        X_df = pd.DataFrame(rows, columns=self.feature_columns)
        preds = np.clip(self.model.predict(X_df), 0.01, None)
        return [round(float(v), 4) for v in preds]

    def get_battery_capacity_report(
        self,
        battery: BatterySpec,
        current_soc_pct: float,
        expected_efficiency_kwh_per_km: Optional[float] = 0.20,
    ) -> BatteryCapacityReport:
        """Compute remaining usable capacity, dispatchable energy, and SOH display."""
        return calculate_remaining_usable_capacity(
            battery=battery,
            current_soc_pct=current_soc_pct,
            expected_efficiency_kwh_per_km=expected_efficiency_kwh_per_km,
        )

    def predict_delivery_route_soc(
        self,
        battery: BatterySpec,
        stops: List[DeliveryStop],
        start_soc_pct: float,
        initial_payload_kg: float = 0.0,
        route_id: str = "ROUTE-001",
        auto_charge_at_available_chargers: bool = True,
    ) -> RouteSOCForecast:
        """Predict energy (kWh) and SOC (%) across all upcoming delivery stops."""
        return predict_route_soc(
            battery=battery,
            stops=stops,
            start_soc_pct=start_soc_pct,
            energy_predictor_fn=self.predict_energy_kwh,
            initial_payload_kg=initial_payload_kg,
            route_id=route_id,
            auto_charge_at_available_chargers=auto_charge_at_available_chargers,
        )

    def analyze_recorded_telemetry(
        self,
        telemetry_csv: Path | str,
        battery: Optional[BatterySpec] = None,
    ) -> Dict[str, Any]:
        """Process a real recorded vehicle telemetry CSV, compare ML prediction vs actual, and report SOH."""
        summary: TelemetrySummary = process_recorded_vehicle_telemetry(telemetry_csv)

        # Predict energy for the exact recorded driving profile to benchmark model accuracy live
        predicted_kwh = self.predict_energy_kwh(
            {
                "distance_km": summary.distance_km,
                "duration_min": summary.duration_min,
                "avg_speed_kmh": summary.avg_speed_kmh,
                "max_speed_kmh": summary.max_speed_kmh,
                "std_speed_kmh": summary.std_speed_kmh,
                "stop_ratio": summary.stop_ratio,
                "elevation_gain_m": summary.elevation_gain_m,
                "elevation_loss_m": summary.elevation_loss_m,
                "avg_gradient": summary.avg_gradient,
                "ambient_temp_c": summary.ambient_temp_c,
                "hvac_power_kw": summary.hvac_power_kw,
                "vehicle_weight_kg": battery.curb_weight_kg if battery else 1588.0,
                "start_soc_pct": summary.start_soc_pct,
                "avg_speed_limit_kmh": max(30.0, summary.avg_speed_kmh * 1.1),
                "is_pure_ev": 1.0,
            }
        )

        # Determine SOH from telemetry first, else fall back to battery spec if measured there
        measured_soh = summary.measured_soh_pct
        soh_source = "Onboard BMS Telemetry" if measured_soh is not None else None
        soh_date = None
        if measured_soh is None and battery is not None and battery.measured_soh_pct is not None:
            measured_soh = battery.measured_soh_pct
            soh_source = battery.soh_source or "Fleet Battery Registry"
            soh_date = battery.soh_measured_at

        soh_display = format_soh_display(measured_soh, measured_at=soh_date, source=soh_source)

        result: Dict[str, Any] = {
            "telemetry_summary": summary.to_dict(),
            "ml_predicted_energy_kwh": predicted_kwh,
            "actual_vs_predicted_error_kwh": round(summary.net_energy_consumed_kwh - predicted_kwh, 4),
            "soh_available": measured_soh is not None,
            "measured_soh_pct": measured_soh,
            "soh_display": soh_display,
        }

        if battery is not None:
            effective_battery = BatterySpec(
                vehicle_id=battery.vehicle_id,
                model_name=battery.model_name,
                nominal_capacity_kwh=battery.nominal_capacity_kwh,
                usable_capacity_ratio=battery.usable_capacity_ratio,
                curb_weight_kg=battery.curb_weight_kg,
                max_payload_kg=battery.max_payload_kg,
                max_charge_power_kw=battery.max_charge_power_kw,
                reserve_soc_pct=battery.reserve_soc_pct,
                critical_soc_pct=battery.critical_soc_pct,
                measured_soh_pct=measured_soh,
                soh_measured_at=soh_date,
                soh_source=soh_source,
            )
            eff_kwh_per_km = summary.energy_intensity_wh_per_km / 1000.0 if summary.energy_intensity_wh_per_km > 0 else 0.20
            result["post_trip_battery_capacity"] = self.get_battery_capacity_report(
                battery=effective_battery,
                current_soc_pct=summary.end_soc_pct,
                expected_efficiency_kwh_per_km=eff_kwh_per_km,
            ).to_dict()

        return result

    def get_model_evaluation_metrics(self) -> Dict[str, Any]:
        """Return stored MAE, RMSE, and R² evaluation metrics."""
        if not EVALUATION_METRICS_PATH.exists():
            raise FileNotFoundError(f"Evaluation metrics not found: {EVALUATION_METRICS_PATH}")
        return json.loads(EVALUATION_METRICS_PATH.read_text(encoding="utf-8"))

    def get_fleet_soh_registry_summary(self) -> List[Dict[str, Any]]:
        """Return latest measured SOH entries from the real EV battery health dataset."""
        return get_latest_measured_soh_summary()
