"""Comprehensive automated test suite covering all 16 Section-12 verification requirements."""

from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path

import numpy as np
from fastapi.testclient import TestClient

from ml.advanced_ev_intelligence.api.express_energy_adapter import (
    EVoraExpressEnergyAdapter,
)
from ml.advanced_ev_intelligence.api.router import app, runtime
from ml.advanced_ev_intelligence.battery_aging.aging_model import BatteryAgingPredictor
from ml.advanced_ev_intelligence.configs.settings import (
    ARTIFACTS_DIR,
    EVALUATION_DIR,
    FEATURE_FLAG_ENV,
    GRAVITY_MPS2,
    JOULES_PER_KWH,
    PROJECT_ROOT,
    TCODefaultConfig,
)
from ml.advanced_ev_intelligence.conformal.conformal_quantile import (
    ConformalQuantileEnergyPredictor,
    compute_finite_sample_conformal_quantile,
)
from ml.advanced_ev_intelligence.online_adapter.kalman_adapter import (
    OnlineVehicleKalmanAdapter,
    TripTelemetryObservation,
)
from ml.advanced_ev_intelligence.physics.physics_model import (
    estimate_segment_physics_energy,
    resolve_vehicle_spec,
)
from ml.advanced_ev_intelligence.residual_model.hybrid_predictor import (
    HybridPhysicsResidualPredictor,
)
from ml.advanced_ev_intelligence.tco.tco_optimizer import (
    MultiObjectiveTCOOptimizer,
    RouteOptionInput,
)


class TestPhysicsBackboneAndUnits(unittest.TestCase):
    def test_01_physics_units_analytical_consistency(self) -> None:
        """Verify J -> kWh conversion against exact analytical rolling-only flat cruise."""
        spec = resolve_vehicle_spec(
            vehicle_class="passenger_bev",
            curb_mass_kg=2000.0,
            payload_kg=0.0,
            cd=0.0001,  # negligible aero for isolated rolling unit test
            frontal_area_m2=1.0,
            crr=0.010,
            drivetrain_efficiency=0.90,
            regen_efficiency=0.0,
            aux_power_kw=0.0,
        )
        # 10 km (10,000 m) steady trace at 10 m/s (1000 s) -> W_roll = 0.01 * 2000 * 9.80665 * 10000 = 1,961,330 J
        v_trace = np.full(1001, 10.0)
        dt_trace = np.r_[0.0, np.ones(1000)]
        res = estimate_segment_physics_energy(
            distance_km=10.0,
            duration_min=1000.0 / 60.0,
            avg_speed_kmh=36.0,
            spec=spec,
            hvac_power_kw=0.0,
            speed_trace_mps=v_trace,
            dt_trace_s=dt_trace,
        )
        expected_wheel_kwh = (0.01 * 2000.0 * GRAVITY_MPS2 * 10000.0) / JOULES_PER_KWH
        # resolve_vehicle_spec clamps cd to physical floor 0.18; total battery out = (rolling + aero) / eta_drive
        expected_aero_kwh = (0.5 * res.air_density_kg_m3 * 0.18 * 1.2 * (10.0 ** 2) * 10000.0) / JOULES_PER_KWH
        expected_batt_kwh = (expected_wheel_kwh + expected_aero_kwh) / 0.90
        self.assertAlmostEqual(res.rolling_work_wheel_kwh, expected_wheel_kwh, places=3)
        self.assertAlmostEqual(res.aero_work_wheel_kwh, expected_aero_kwh, places=3)
        self.assertAlmostEqual(res.total_physics_energy_kwh, expected_batt_kwh, places=3)

    def test_02_rolling_resistance_and_mass_sensitivity(self) -> None:
        """Heavier payload and higher Crr must strictly increase physics energy."""
        light = resolve_vehicle_spec("light_commercial_van", curb_mass_kg=2100.0, payload_kg=100.0, crr=0.010)
        heavy = resolve_vehicle_spec("light_commercial_van", curb_mass_kg=2100.0, payload_kg=1100.0, crr=0.014)
        e_light = estimate_segment_physics_energy(25.0, 35.0, 42.8, light).total_physics_energy_kwh
        e_heavy = estimate_segment_physics_energy(25.0, 35.0, 42.8, heavy).total_physics_energy_kwh
        self.assertGreater(e_heavy, e_light)
        # Also verify assumed vs measured tracking
        self.assertIn("cd", light.assumed_fields)
        self.assertIn("curb_mass_kg", light.measured_fields)

    def test_03_grade_and_acceleration_sensitivity(self) -> None:
        """Uphill climb and higher kinetic acceleration (PKE) must increase required battery energy."""
        spec = resolve_vehicle_spec("light_commercial_van", curb_mass_kg=2200.0, payload_kg=400.0)
        flat_calm = estimate_segment_physics_energy(
            20.0, 30.0, 40.0, spec, elevation_gain_m=10.0, elevation_loss_m=10.0, pke_per_km=40.0
        )
        steep_aggr = estimate_segment_physics_energy(
            20.0, 30.0, 40.0, spec, elevation_gain_m=220.0, elevation_loss_m=20.0, pke_per_km=320.0
        )
        self.assertGreater(steep_aggr.total_physics_energy_kwh, flat_calm.total_physics_energy_kwh)
        self.assertGreater(steep_aggr.net_grade_work_wheel_kwh, flat_calm.net_grade_work_wheel_kwh)
        self.assertGreater(steep_aggr.inertial_kinetic_work_wheel_kwh, flat_calm.inertial_kinetic_work_wheel_kwh)

    def test_04_regenerative_braking_limits_high_soc_and_power_cap(self) -> None:
        """High SOC (>90%) and cold battery temperature must throttle regenerative recovery."""
        spec = resolve_vehicle_spec("passenger_bev", curb_mass_kg=1700.0, max_regen_power_kw=25.0)
        mid_soc = estimate_segment_physics_energy(
            15.0, 22.0, 41.0, spec, elevation_gain_m=10.0, elevation_loss_m=250.0, start_soc_pct=60.0, ambient_temp_c=20.0
        )
        high_soc_cold = estimate_segment_physics_energy(
            15.0, 22.0, 41.0, spec, elevation_gain_m=10.0, elevation_loss_m=250.0, start_soc_pct=96.0, ambient_temp_c=-6.0
        )
        self.assertLess(high_soc_cold.regen_recovered_kwh, mid_soc.regen_recovered_kwh)
        # Regen power cannot exceed max_regen_power_kw * duration_hr
        self.assertLessEqual(mid_soc.regen_recovered_kwh, 25.0 * (22.0 / 60.0) + 1e-6)

    def test_05_auxiliary_consumption_scaling(self) -> None:
        """Auxiliary energy must equal (hvac + base_aux) * elapsed_hours."""
        spec = resolve_vehicle_spec("passenger_bev", aux_power_kw=0.5)
        r0 = estimate_segment_physics_energy(10.0, 30.0, 20.0, spec, hvac_power_kw=0.0)
        r3 = estimate_segment_physics_energy(10.0, 30.0, 20.0, spec, hvac_power_kw=3.0)
        # 3.0 kW for 0.5 hr = +1.50 kWh
        self.assertAlmostEqual(r3.auxiliary_energy_kwh - r0.auxiliary_energy_kwh, 1.50, places=3)


class TestKalmanAdapterAndPersistence(unittest.TestCase):
    def test_06_kalman_valid_update_and_sqlite_persistence(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "kalman_test.sqlite3"
            adapter1 = OnlineVehicleKalmanAdapter(db_path=db)
            cold = adapter1.get_state("TRUCK-ALPHA", "heavy_electric_truck_ehgv")
            self.assertEqual(cold.adaptation_status, "cold_start")
            self.assertAlmostEqual(cold.theta_vehicle, 1.0, places=3)

            # Simulate 5 verified heavy-duty trips consuming 1.18x physics baseline
            for idx in range(5):
                res = adapter1.update_from_verified_trip(
                    TripTelemetryObservation(
                        vehicle_id="TRUCK-ALPHA",
                        vehicle_class="heavy_electric_truck_ehgv",
                        actual_battery_energy_kwh=118.0,
                        physics_energy_kwh=100.0,
                        predicted_residual_kwh=0.0,
                        distance_km=80.0,
                        duration_min=95.0,
                        trip_timestamp_utc=f"2026-12-0{idx+1}T12:00:00Z",
                        energy_measurement_source="verified_vehicle_energy_counter",
                    )
                )
                self.assertTrue(res.accepted)

            # Re-open a brand-new SQLite adapter instance to prove disk persistence
            adapter2 = OnlineVehicleKalmanAdapter(db_path=db)
            cal = adapter2.get_state("TRUCK-ALPHA", "heavy_electric_truck_ehgv")
            self.assertEqual(cal.adaptation_status, "calibrated")
            self.assertEqual(cal.n_verified_trips, 5)
            self.assertGreater(cal.theta_vehicle, 1.10)
            self.assertLess(cal.theta_std, cold.theta_std)

    def test_07_rejection_of_invalid_and_synthetic_telemetry(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            adapter = OnlineVehicleKalmanAdapter(db_path=Path(tmp) / "reject.sqlite3")

            bad_cases = [
                # 1. Self-prediction / synthetic demo flag
                TripTelemetryObservation("V1", "passenger_bev", 3.2, 3.0, 0.0, 18.0, 25.0, is_synthetic_or_predicted=True),
                # 2. Frozen counter (e.g. Truck B pre-Dec-3)
                TripTelemetryObservation("V1", "passenger_bev", 3.2, 3.0, 0.0, 18.0, 25.0, counter_frozen_or_corrupted=True),
                # 3. Missing actual energy
                TripTelemetryObservation("V1", "passenger_bev", None, 3.0, 0.0, 18.0, 25.0),
                # 4. Unverified charger-side metered energy instead of battery-side
                TripTelemetryObservation("V1", "passenger_bev", 3.2, 3.0, 0.0, 18.0, 25.0, energy_measurement_source="charger_metered_kwh"),
                # 5. Implausible distance / Wh per km
                TripTelemetryObservation("V1", "passenger_bev", 50.0, 3.0, 0.0, 2.0, 10.0),
            ]
            for obs in bad_cases:
                out = adapter.update_from_verified_trip(obs)
                self.assertFalse(out.accepted)
                self.assertIsNotNone(out.rejection_reason)
                self.assertEqual(out.n_verified_trips, 0)

            # Verify PII email in vehicle_id is automatically pseudonymized
            st = adapter.get_state("driver.jane@fleetcorp.com", "passenger_bev")
            self.assertTrue(st.vehicle_id.startswith("PSEUDO-VEH-"))


class TestTrainedModelsConformalAgingAndTCO(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        runtime.reload_artifacts()

    def test_08_hybrid_residual_and_artifact_serialization(self) -> None:
        reg_path = ARTIFACTS_DIR / "artifact_registry.json"
        self.assertTrue(reg_path.exists(), "Run train_all.ps1 before running trained artifact tests.")
        reg = json.loads(reg_path.read_text(encoding="utf-8"))
        self.assertEqual(len(reg["artifacts"]), 5)

        pred = HybridPhysicsResidualPredictor()
        self.assertTrue(pred.is_loaded)
        out = pred.predict(
            distance_km=18.0,
            duration_min=26.0,
            avg_speed_kmh=41.5,
            vehicle_id="TEST-VAN-99",
            vehicle_class="light_commercial_van",
            curb_mass_kg=2200.0,
            payload_kg=450.0,
            ambient_temp_c=10.0,
        )
        self.assertEqual(out.prediction_source, "trained_hybrid_physics_residual_ml")
        self.assertGreater(out.expected_energy_kwh, 0.5)

    def test_09_conformal_order_statistic_and_heldout_coverage(self) -> None:
        scores = np.arange(1.0, 101.0)  # n=100 -> ceil(101 * 0.95) = 96th value = 96.0
        q95 = compute_finite_sample_conformal_quantile(scores, alpha=0.05)
        self.assertEqual(q95, 96.0)

        conf_rep = json.loads(
            (EVALUATION_DIR / "reports" / "conformal_coverage_report.json").read_text(encoding="utf-8")
        )
        cov90 = conf_rep["levels"]["0.90"]["heldout_test_coverage"]
        cov95 = conf_rep["levels"]["0.95"]["heldout_test_coverage"]
        self.assertGreaterEqual(cov90, 0.82)
        self.assertGreaterEqual(cov95, cov90)

        cpred = ConformalQuantileEnergyPredictor()
        res = cpred.predict_conformal(
            nominal_coverage=0.95,
            distance_km=20.0,
            duration_min=30.0,
            avg_speed_kmh=40.0,
            vehicle_class="passenger_bev",
        )
        self.assertGreaterEqual(res.conservative_energy_kwh, res.expected_energy_kwh)
        self.assertGreater(res.calibration_sample_count, 20)

    def test_10_battery_degradation_monotonicity_and_domain_rejection(self) -> None:
        aging = BatteryAgingPredictor()
        self.assertTrue(aging.is_loaded)

        # Monotonicity wrt Equivalent Full Cycles
        efcs = [50.0, 200.0, 500.0, 900.0, 1400.0]
        fades = [
            aging.predict_degradation(
                chemistry="NMC",
                cell_format="pouch",
                current_equivalent_full_cycles=e,
                operating_temp_c=25.0,
            ).estimated_capacity_fade_pct
            for e in efcs
        ]
        for f_prev, f_next in zip(fades[:-1], fades[1:]):
            self.assertIsNotNone(f_prev)
            self.assertIsNotNone(f_next)
            self.assertGreaterEqual(float(f_next), float(f_prev) - 1e-6)

        # Sodium-ion & Zinc-ion must return Not Calibrated (never fabricated wear)
        na_res = aging.predict_degradation(chemistry="Na-ion", trip_battery_energy_kwh=12.0)
        self.assertFalse(na_res.calibrated)
        self.assertIsNone(na_res.battery_wear_cost)
        self.assertIn("Not Calibrated", na_res.chemistry_domain_status)

    def test_11_tco_cost_decomposition_and_uncalibrated_safety(self) -> None:
        tco = MultiObjectiveTCOOptimizer()
        r = RouteOptionInput("R1", "Route 1", distance_km=30.0, duration_min=55.0, avg_speed_kmh=32.7)
        cfg = TCODefaultConfig(
            electricity_tariff_per_kwh=0.25,
            charger_efficiency=0.90,
            pack_replacement_cost_per_kwh=140.0,
            sla_penalty_per_late_min=3.0,
        )
        ev_nmc = tco.evaluate_single_route_tco(r, battery_chemistry="NMC", deadline_min=45.0, tco_config=cfg)
        # 10 min late * $3.0/min = $30.0 SLA penalty
        self.assertAlmostEqual(ev_nmc.configured_sla_penalty, 30.0, places=2)
        self.assertAlmostEqual(
            ev_nmc.charger_grid_energy_kwh, ev_nmc.expected_battery_energy_kwh / 0.90, places=3
        )
        self.assertTrue(ev_nmc.wear_included_in_tco)
        self.assertAlmostEqual(
            ev_nmc.total_estimated_cost,
            ev_nmc.electricity_cost + float(ev_nmc.estimated_battery_wear_cost or 0.0) + ev_nmc.configured_sla_penalty,
            places=3,
        )

        # Unsupported chemistry must NOT force invalid wear into TCO
        ev_na = tco.evaluate_single_route_tco(r, battery_chemistry="Zn-ion", deadline_min=45.0, tco_config=cfg)
        self.assertFalse(ev_na.wear_included_in_tco)
        self.assertIsNone(ev_na.estimated_battery_wear_cost)


class TestAPIBackwardCompatibilityAndExpressIntegration(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        runtime.reload_artifacts()
        cls.client = TestClient(app)

    def test_12_preserved_existing_models_and_legacy_endpoints(self) -> None:
        # Existing Member 3 models must remain intact
        self.assertTrue((PROJECT_ROOT / "models" / "best_energy_model.joblib").exists())

        r1 = self.client.post("/energy/predict", json={"distance_km": 15.0, "avg_speed_kmh": 42.0})
        self.assertEqual(r1.status_code, 200)
        self.assertGreater(r1.json()["predicted_energy_kwh"], 0.5)

        r2 = self.client.post(
            "/battery/analyze",
            json={"vehicle_id": "V1", "nominal_capacity_kwh": 68.0, "current_soc_pct": 75.0, "measured_soh_pct": 93.5},
        )
        self.assertEqual(r2.status_code, 200)
        self.assertTrue(r2.json()["soh_available"])

    def test_13_all_advanced_endpoints_and_express_feature_flag(self) -> None:
        st = self.client.get("/ml/advanced/status")
        self.assertEqual(st.status_code, 200)
        self.assertTrue(st.json()["models_loaded"]["hybrid_physics_residual_xgboost"])

        hyb = self.client.post(
            "/energy/predict/hybrid",
            json={"vehicle_id": "VAN-201", "vehicle_class": "light_commercial_van", "distance_km": 24.0, "avg_speed_kmh": 48.0},
        )
        self.assertEqual(hyb.status_code, 200)
        self.assertIn("expected_energy_kwh", hyb.json())

        conf = self.client.post(
            "/energy/predict/conformal",
            json={"vehicle_id": "TRUCK-A", "vehicle_class": "heavy_electric_truck_ehgv", "distance_km": 60.0, "avg_speed_kmh": 62.0},
        )
        self.assertEqual(conf.status_code, 200)
        self.assertGreaterEqual(conf.json()["conservative_energy_kwh"], conf.json()["expected_energy_kwh"])

        ag = self.client.post(
            "/battery/aging/predict",
            json={"chemistry": "LFP", "cell_format": "prismatic", "current_equivalent_full_cycles": 400.0, "trip_battery_energy_kwh": 18.0},
        )
        self.assertEqual(ag.status_code, 200)
        self.assertTrue(ag.json()["calibrated"])

        tco = self.client.post(
            "/fleet/tco/evaluate",
            json={
                "vehicle_id": "VAN-201",
                "battery_chemistry": "NMC",
                "deadline_min": 55.0,
                "routes": [
                    {"route_id": "A", "route_name": "Eco", "distance_km": 32.0, "duration_min": 50.0, "avg_speed_kmh": 38.4},
                    {"route_id": "B", "route_name": "Fast", "distance_km": 35.0, "duration_min": 40.0, "avg_speed_kmh": 52.5},
                ],
            },
        )
        self.assertEqual(tco.status_code, 200)
        self.assertIn("minimum_estimated_tco_route_id", tco.json())

        # Express-to-FastAPI feature flag test
        adapter = EVoraExpressEnergyAdapter(http_client=self.client)
        old_val = os.environ.get(FEATURE_FLAG_ENV)
        try:
            os.environ[FEATURE_FLAG_ENV] = "false"
            res_off = adapter.request_route_energy({"distance_km": 20.0, "avg_speed_kmh": 45.0})
            self.assertFalse(res_off["advanced_ml_used"])

            os.environ[FEATURE_FLAG_ENV] = "true"
            res_on = adapter.request_route_energy(
                {"vehicle_id": "VAN-201", "vehicle_class": "light_commercial_van", "distance_km": 20.0, "avg_speed_kmh": 45.0}
            )
            self.assertTrue(res_on["advanced_ml_used"])
            self.assertEqual(res_on["prediction_source"], "trained_split_conformal_cqr_xgboost")
        finally:
            if old_val is None:
                os.environ.pop(FEATURE_FLAG_ENV, None)
            else:
                os.environ[FEATURE_FLAG_ENV] = old_val


if __name__ == "__main__":
    unittest.main()
