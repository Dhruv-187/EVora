"""End-to-end fleet demonstration of Member 3 ML & Battery Intelligence capabilities."""

from __future__ import annotations

import json
import logging
from pathlib import Path

from src.battery_monitor import BatterySpec
from src.config import REPORTS_OUTPUT_DIR, SAMPLE_REAL_TELEMETRY_CSV, ensure_directories
from src.fleet_intelligence_service import EVBatteryIntelligenceService
from src.soc_predictor import DeliveryStop

logger = logging.getLogger(__name__)


def run_fleet_demo() -> dict:
    """Demonstrate telemetry processing, SOH display (measured & unavailable), capacity, and stop SOC prediction."""
    ensure_directories()
    service = EVBatteryIntelligenceService(model_choice="best")
    soh_registry = service.get_fleet_soh_registry_summary()

    # Pick two real measured SOH batteries from the real RPT dataset (one healthy, one degraded)
    sorted_soh = sorted(soh_registry, key=lambda x: x["measured_soh_pct"])
    degraded_pack = sorted_soh[0]
    healthy_pack = sorted_soh[-1]

    # Vehicle A: Commercial EV Van with REAL measured SOH from battery RPT dataset
    van_with_soh = BatterySpec(
        vehicle_id="EV-VAN-101",
        model_name="e-Delivery Van 68 kWh",
        nominal_capacity_kwh=68.0,
        usable_capacity_ratio=0.92,
        curb_weight_kg=2250.0,
        max_payload_kg=900.0,
        max_charge_power_kw=75.0,
        reserve_soc_pct=15.0,
        measured_soh_pct=degraded_pack["measured_soh_pct"],
        soh_measured_at=degraded_pack["test_date"],
        soh_source=f"RPT Pack {degraded_pack['battery_id']}",
    )

    # Vehicle B: Fleet EV without an SOH measurement (e.g. eVED OBD logger without SOH PID)
    ev_without_soh = BatterySpec(
        vehicle_id="EV-LEAF-455",
        model_name="Nissan Leaf 24 kWh (eVED Telemetry)",
        nominal_capacity_kwh=24.0,
        usable_capacity_ratio=0.90,
        curb_weight_kg=1588.0,
        max_payload_kg=400.0,
        max_charge_power_kw=50.0,
        reserve_soc_pct=15.0,
        measured_soh_pct=None,  # Explicitly unavailable!
    )

    # 1. Process real recorded eVED EV vehicle telemetry CSV
    telemetry_analysis = service.analyze_recorded_telemetry(
        telemetry_csv=SAMPLE_REAL_TELEMETRY_CSV,
        battery=ev_without_soh,
    )

    # 2. Remaining usable battery capacity comparison (measured SOH vs unavailable SOH)
    cap_with_soh = service.get_battery_capacity_report(
        battery=van_with_soh, current_soc_pct=78.0, expected_efficiency_kwh_per_km=0.24
    )
    cap_without_soh = service.get_battery_capacity_report(
        battery=ev_without_soh, current_soc_pct=65.0, expected_efficiency_kwh_per_km=0.18
    )

    # 3. Predict SOC at upcoming delivery stops for a winter multi-stop logistics route
    delivery_stops = [
        DeliveryStop(
            stop_id="STOP-01",
            stop_name="North Industrial Hub",
            distance_from_prev_km=18.5,
            avg_speed_kmh=46.0,
            elevation_gain_m=65.0,
            elevation_loss_m=30.0,
            ambient_temp_c=4.0,
            hvac_power_kw=2.2,
            cargo_drop_kg=180.0,
        ),
        DeliveryStop(
            stop_id="STOP-02",
            stop_name="Downtown Medical Depot",
            distance_from_prev_km=24.0,
            avg_speed_kmh=34.0,
            stop_ratio=0.28,
            elevation_gain_m=95.0,
            elevation_loss_m=55.0,
            ambient_temp_c=3.0,
            hvac_power_kw=2.5,
            cargo_drop_kg=220.0,
        ),
        DeliveryStop(
            stop_id="STOP-03",
            stop_name="Westside Logistics Park (DC Charger)",
            distance_from_prev_km=32.5,
            avg_speed_kmh=62.0,
            elevation_gain_m=120.0,
            elevation_loss_m=90.0,
            ambient_temp_c=2.5,
            hvac_power_kw=2.6,
            cargo_drop_kg=150.0,
            has_charger=True,
            charger_power_kw=60.0,
            dwell_time_min=25.0,
        ),
        DeliveryStop(
            stop_id="STOP-04",
            stop_name="East Retail Distribution Center",
            distance_from_prev_km=28.0,
            avg_speed_kmh=52.0,
            elevation_gain_m=80.0,
            elevation_loss_m=110.0,
            ambient_temp_c=4.0,
            hvac_power_kw=2.1,
            cargo_drop_kg=170.0,
        ),
        DeliveryStop(
            stop_id="DEPOT-RETURN",
            stop_name="Central Fleet Depot",
            distance_from_prev_km=21.0,
            avg_speed_kmh=48.0,
            elevation_gain_m=45.0,
            elevation_loss_m=60.0,
            ambient_temp_c=5.0,
            hvac_power_kw=1.8,
            cargo_drop_kg=0.0,
        ),
    ]

    route_forecast = service.predict_delivery_route_soc(
        battery=van_with_soh,
        stops=delivery_stops,
        start_soc_pct=62.0,
        initial_payload_kg=720.0,
        route_id="WINTER-LOGISTICS-R42",
        auto_charge_at_available_chargers=True,
    )

    demo_report = {
        "model_metrics": service.get_model_evaluation_metrics(),
        "real_soh_registry_highlights": {
            "total_measured_packs": len(soh_registry),
            "lowest_soh_pack": degraded_pack,
            "highest_soh_pack": healthy_pack,
        },
        "battery_capacity_reports": {
            "vehicle_with_measured_soh": cap_with_soh.to_dict(),
            "vehicle_without_measured_soh": cap_without_soh.to_dict(),
        },
        "recorded_real_telemetry_analysis": telemetry_analysis,
        "delivery_route_soc_forecast": route_forecast.to_dict(),
    }

    report_path = REPORTS_OUTPUT_DIR / "fleet_intelligence_demo_report.json"
    report_path.write_text(json.dumps(demo_report, indent=2), encoding="utf-8")

    # Print clean operational summary
    print("\n" + "=" * 78)
    print("MEMBER 3 — EV ML & BATTERY INTELLIGENCE OPERATIONAL SUMMARY")
    print("=" * 78)
    print(f"\n[1] Battery Capacity & SOH Monitoring:")
    print(f"  - {cap_with_soh.vehicle_id} ({cap_with_soh.model_name}) @ {cap_with_soh.current_soc_pct}% SOC:")
    print(f"      {cap_with_soh.soh_display}")
    print(
        f"      Full Usable: {cap_with_soh.current_full_usable_capacity_kwh:.2f} kWh | "
        f"Remaining: {cap_with_soh.remaining_usable_capacity_kwh:.2f} kWh | "
        f"Dispatchable (above reserve): {cap_with_soh.dispatchable_energy_kwh:.2f} kWh"
    )
    print(f"  - {cap_without_soh.vehicle_id} ({cap_without_soh.model_name}) @ {cap_without_soh.current_soc_pct}% SOC:")
    print(f"      {cap_without_soh.soh_display}")
    print(
        f"      Full Usable: {cap_without_soh.current_full_usable_capacity_kwh:.2f} kWh | "
        f"Remaining: {cap_without_soh.remaining_usable_capacity_kwh:.2f} kWh | "
        f"Dispatchable: {cap_without_soh.dispatchable_energy_kwh:.2f} kWh"
    )

    ts = telemetry_analysis["telemetry_summary"]
    print(f"\n[2] Real Recorded EV Telemetry Processing ({ts['source_file']}):")
    print(
        f"  - VehId {ts['vehicle_id']} Trip {ts['trip_id']} | Samples: {ts['num_samples']} | "
        f"Distance: {ts['distance_km']:.2f} km | Duration: {ts['duration_min']:.1f} min"
    )
    print(
        f"  - Actual Net Energy: {ts['net_energy_consumed_kwh']:.3f} kWh "
        f"(Discharge: {ts['discharge_energy_kwh']:.3f}, Regen: {ts['regen_energy_kwh']:.3f} kWh) | "
        f"ML Predicted: {telemetry_analysis['ml_predicted_energy_kwh']:.3f} kWh"
    )
    print(f"  - {telemetry_analysis['soh_display']}")

    print(
        f"\n[3] Multi-Stop Delivery SOC Forecast ({route_forecast.route_id} | "
        f"{route_forecast.vehicle_id} | Start SOC: {route_forecast.initial_soc_pct}%):"
    )
    print(f"  - {route_forecast.soh_display}")
    for s in route_forecast.stops:
        charge_note = (
            f" -> Charged +{s.charging_applied_kwh:.2f} kWh ({s.estimated_charge_time_min:.0f} min) -> Dep SOC: {s.departure_soc_pct:.1f}%"
            if s.charging_applied_kwh > 0
            else ""
        )
        print(
            f"  Stop {s.stop_sequence}: {s.stop_name:<38} | {s.distance_km:5.1f} km | "
            f"Pred: {s.predicted_energy_kwh:5.2f} kWh | Arr SOC: {s.arrival_soc_pct:5.1f}% | "
            f"{s.status}{charge_note}"
        )
    print(
        f"\n  Route Total: {route_forecast.total_distance_km:.1f} km | "
        f"Total Energy: {route_forecast.total_predicted_energy_kwh:.2f} kWh "
        f"({route_forecast.avg_energy_intensity_wh_per_km:.1f} Wh/km) | "
        f"Final SOC: {route_forecast.final_soc_pct:.1f}% | Feasible: {route_forecast.route_feasible}"
    )
    print(f"\nSaved full JSON report -> {report_path}")
    return demo_report


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
    run_fleet_demo()
