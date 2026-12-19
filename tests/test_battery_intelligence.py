"""Unit and integration tests for Member 3 ML & Battery Intelligence modules."""

from __future__ import annotations

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import pandas as pd

from src.battery_monitor import (
    BatterySpec,
    calculate_remaining_usable_capacity,
    format_soh_display,
)
from src.config import BEST_MODEL_PATH, PROCESSED_SEGMENTS_CSV, SAMPLE_REAL_TELEMETRY_CSV
from src.fleet_intelligence_service import EVBatteryIntelligenceService
from src.soc_predictor import DeliveryStop, predict_route_soc
from src.telemetry_processor import process_recorded_vehicle_telemetry


class TestBatteryMonitorAndSOH(unittest.TestCase):
    def test_measured_soh_scales_usable_capacity(self) -> None:
        spec = BatterySpec(
            vehicle_id="V-1",
            model_name="Test Van 100kWh",
            nominal_capacity_kwh=100.0,
            usable_capacity_ratio=0.90,
            reserve_soc_pct=15.0,
            measured_soh_pct=85.0,
            soh_measured_at="2025-01-15",
            soh_source="BMS RPT",
        )
        rep = calculate_remaining_usable_capacity(spec, current_soc_pct=50.0)
        # Factory usable = 90 kWh -> at 85% SOH = 76.5 kWh -> at 50% SOC = 38.25 kWh
        self.assertTrue(rep.soh_available)
        self.assertEqual(rep.measured_soh_pct, 85.0)
        self.assertAlmostEqual(rep.current_full_usable_capacity_kwh, 76.5, places=2)
        self.assertAlmostEqual(rep.remaining_usable_capacity_kwh, 38.25, places=2)
        self.assertAlmostEqual(rep.reserve_buffer_kwh, 11.475, places=3)
        self.assertAlmostEqual(rep.dispatchable_energy_kwh, 26.775, places=3)
        self.assertIn("85.00%", rep.soh_display)
        self.assertIn("Measured SOH", rep.soh_display)

    def test_unavailable_soh_is_explicitly_labeled(self) -> None:
        spec = BatterySpec(
            vehicle_id="V-2",
            model_name="Test EV 60kWh",
            nominal_capacity_kwh=60.0,
            usable_capacity_ratio=0.92,
            measured_soh_pct=None,
        )
        rep = calculate_remaining_usable_capacity(spec, current_soc_pct=80.0)
        self.assertFalse(rep.soh_available)
        self.assertIsNone(rep.measured_soh_pct)
        self.assertIsNone(rep.capacity_fade_kwh)
        self.assertIn("Unavailable", rep.soh_display)
        self.assertEqual(format_soh_display(None), rep.soh_display)


class TestTelemetryProcessor(unittest.TestCase):
    def test_process_custom_bms_csv_with_soh(self) -> None:
        with TemporaryDirectory() as tmpdir:
            csv_path = Path(tmpdir) / "bms_log.csv"
            # 60 seconds at 36 km/h (0.6 km), 400V, -50A (20 kW discharge -> 0.333 kWh)
            t = np.arange(0, 61, 1)
            df = pd.DataFrame(
                {
                    "time_s": t,
                    "speed_kmh": np.full_like(t, 36.0, dtype=float),
                    "voltage_v": np.full_like(t, 400.0, dtype=float),
                    "current_a": np.full_like(t, -50.0, dtype=float),
                    "soc_pct": np.linspace(80.0, 79.0, len(t)),
                    "soh_pct": np.full_like(t, 91.4, dtype=float),
                    "ambient_temp_c": np.full_like(t, 18.0, dtype=float),
                }
            )
            df.to_csv(csv_path, index=False)
            summary = process_recorded_vehicle_telemetry(csv_path, vehicle_id_override="BMS-TEST")
            self.assertEqual(summary.vehicle_id, "BMS-TEST")
            self.assertTrue(summary.soh_available)
            self.assertAlmostEqual(summary.measured_soh_pct, 91.4, places=2)
            self.assertAlmostEqual(summary.distance_km, 0.6, places=2)
            self.assertAlmostEqual(summary.net_energy_consumed_kwh, 0.3333, places=2)


class TestSOCRoutePredictor(unittest.TestCase):
    def test_multi_stop_soc_progression_and_charging(self) -> None:
        spec = BatterySpec(
            vehicle_id="EV-TEST",
            model_name="Van 50kWh",
            nominal_capacity_kwh=50.0,
            usable_capacity_ratio=1.0,
            curb_weight_kg=1800.0,
            reserve_soc_pct=15.0,
            measured_soh_pct=90.0,  # 45 kWh full usable
        )
        stops = [
            DeliveryStop(stop_id="S1", stop_name="Stop 1", distance_from_prev_km=50.0, cargo_drop_kg=100.0),
            DeliveryStop(
                stop_id="S2",
                stop_name="Stop 2 Charger",
                distance_from_prev_km=100.0,
                has_charger=True,
                charger_power_kw=50.0,
                dwell_time_min=30.0,
            ),
            DeliveryStop(stop_id="S3", stop_name="Depot", distance_from_prev_km=40.0),
        ]
        # Deterministic 0.20 kWh/km mock predictor
        forecast = predict_route_soc(
            battery=spec,
            stops=stops,
            start_soc_pct=80.0,
            energy_predictor_fn=lambda f: f["distance_km"] * 0.20,
            initial_payload_kg=200.0,
        )
        self.assertEqual(len(forecast.stops), 3)
        # Stop 1: 50 km * 0.20 = 10 kWh -> 10/45 = 22.22% drop -> ~57.78%
        self.assertAlmostEqual(forecast.stops[0].arrival_soc_pct, 57.78, places=1)
        # Stop 2: 100 km * 0.20 = 20 kWh -> 44.44% drop -> ~13.33% (triggers low SOC + charger!)
        self.assertTrue(forecast.stops[1].charging_recommended)
        self.assertGreater(forecast.stops[1].charging_applied_kwh, 0.0)
        self.assertGreater(forecast.stops[1].departure_soc_pct, forecast.stops[1].arrival_soc_pct)


class TestEndToEndTrainedPipeline(unittest.TestCase):
    def test_trained_model_and_real_telemetry_integration(self) -> None:
        if not BEST_MODEL_PATH.exists():
            self.skipTest("Trained model not yet generated.")
        service = EVBatteryIntelligenceService(model_choice="best")
        metrics = service.get_model_evaluation_metrics()
        best_name = metrics["selected_best_model"]
        best_r2 = metrics["models"][best_name]["test"]["r2"]
        self.assertGreater(best_r2, 0.75)

        pred = service.predict_energy_kwh(
            {
                "distance_km": 15.0,
                "avg_speed_kmh": 45.0,
                "elevation_gain_m": 40.0,
                "elevation_loss_m": 35.0,
                "ambient_temp_c": 18.0,
                "hvac_power_kw": 0.6,
                "vehicle_weight_kg": 1600.0,
                "start_soc_pct": 75.0,
                "is_pure_ev": 1.0,
            }
        )
        self.assertTrue(1.0 <= pred <= 6.0, f"Unexpected 15 km prediction: {pred} kWh")

        if SAMPLE_REAL_TELEMETRY_CSV.exists():
            analysis = service.analyze_recorded_telemetry(SAMPLE_REAL_TELEMETRY_CSV)
            self.assertGreater(analysis["telemetry_summary"]["distance_km"], 1.0)
            self.assertFalse(analysis["soh_available"])  # eVED has no SOH PID


if __name__ == "__main__":
    unittest.main()
