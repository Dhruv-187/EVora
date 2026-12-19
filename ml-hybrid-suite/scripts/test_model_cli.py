"""Standalone CLI tool to test the trained EV energy & battery model without a backend."""

from __future__ import annotations

import argparse
from pathlib import Path

from src.battery_monitor import BatterySpec
from src.fleet_intelligence_service import EVBatteryIntelligenceService
from src.soc_predictor import DeliveryStop


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Test EV energy prediction, remaining capacity, SOH, and stop SOC from the terminal."
    )
    parser.add_argument("--model", choices=["best", "xgboost", "random_forest"], default="best", help="Which saved Joblib model to use")
    parser.add_argument("--distance", type=float, default=22.5, help="Trip / delivery leg distance in km")
    parser.add_argument("--speed", type=float, default=45.0, help="Average vehicle speed in km/h")
    parser.add_argument("--temp", type=float, default=12.0, help="Ambient temperature in °C")
    parser.add_argument("--elev-gain", type=float, default=55.0, help="Elevation gain in meters")
    parser.add_argument("--elev-loss", type=float, default=40.0, help="Elevation loss in meters")
    parser.add_argument("--hvac", type=float, default=1.2, help="HVAC (AC/Heater) power in kW")
    parser.add_argument("--weight", type=float, default=1900.0, help="Vehicle curb weight in kg")
    parser.add_argument("--payload", type=float, default=350.0, help="Cargo payload weight in kg")
    parser.add_argument("--capacity", type=float, default=60.0, help="Nominal battery capacity in kWh")
    parser.add_argument("--soc", type=float, default=75.0, help="Starting battery SOC (%)")
    parser.add_argument("--soh", type=float, default=None, help="Measured SOH (%) — omit to test unavailable SOH")
    parser.add_argument("--telemetry", type=str, default=None, help="Optional path to a recorded telemetry CSV to test")
    args = parser.parse_args()

    service = EVBatteryIntelligenceService(model_choice=args.model)

    battery = BatterySpec(
        vehicle_id="CLI-TEST-EV",
        model_name=f"EV ({args.capacity:.1f} kWh)",
        nominal_capacity_kwh=args.capacity,
        curb_weight_kg=args.weight,
        measured_soh_pct=args.soh,
        soh_source="CLI Input" if args.soh is not None else None,
    )

    if args.telemetry:
        res = service.analyze_recorded_telemetry(Path(args.telemetry), battery=battery)
        ts = res["telemetry_summary"]
        print("\n=== RECORDED TELEMETRY TEST RESULT ===")
        print(f"File             : {ts['source_file']} ({ts['num_samples']} samples)")
        print(f"Distance / Speed : {ts['distance_km']:.2f} km @ {ts['avg_speed_kmh']:.1f} km/h")
        print(f"Actual Energy    : {ts['net_energy_consumed_kwh']:.3f} kWh ({ts['energy_intensity_wh_per_km']:.1f} Wh/km)")
        print(f"ML Predicted     : {res['ml_predicted_energy_kwh']:.3f} kWh (Error: {res['actual_vs_predicted_error_kwh']:+.3f} kWh)")
        print(f"SOH Status       : {res['soh_display']}")
        return

    cap = service.get_battery_capacity_report(battery, current_soc_pct=args.soc)
    stop = DeliveryStop(
        stop_id="TEST-STOP-1",
        stop_name="Target Delivery Stop",
        distance_from_prev_km=args.distance,
        avg_speed_kmh=args.speed,
        elevation_gain_m=args.elev_gain,
        elevation_loss_m=args.elev_loss,
        ambient_temp_c=args.temp,
        hvac_power_kw=args.hvac,
        cargo_drop_kg=args.payload,
    )
    forecast = service.predict_delivery_route_soc(
        battery=battery,
        stops=[stop],
        start_soc_pct=args.soc,
        initial_payload_kg=args.payload,
        route_id="CLI-TEST",
    )
    leg = forecast.stops[0]

    print("\n================ EV MODEL CLI TEST ================")
    print(f"Model Loaded          : {service.model_path.name}")
    print(f"Inputs                : {args.distance:.1f} km | {args.speed:.1f} km/h | {args.temp:.1f} °C | Weight {args.weight + args.payload:.0f} kg")
    print(f"SOH                   : {cap.soh_display}")
    print(f"Full Usable Capacity  : {cap.current_full_usable_capacity_kwh:.2f} kWh")
    print(f"Start Remaining kWh   : {cap.remaining_usable_capacity_kwh:.2f} kWh (Dispatchable: {cap.dispatchable_energy_kwh:.2f} kWh)")
    print("---------------------------------------------------")
    print(f"Predicted Energy Used : {leg.predicted_energy_kwh:.3f} kWh ({leg.energy_intensity_wh_per_km:.1f} Wh/km)")
    print(f"SOC Progression       : {leg.start_soc_pct:.1f}%  -->  {leg.arrival_soc_pct:.1f}% (Drop: -{leg.soc_drop_pct:.1f}%)")
    print(f"Arrival Remaining kWh : {leg.arrival_remaining_usable_kwh:.2f} kWh | Status: {leg.status}")
    print("===================================================\n")


if __name__ == "__main__":
    main()
