"""Ready-to-run REST API server (Flask) to connect Member 3 ML engine to any backend."""

from __future__ import annotations

import tempfile
from pathlib import Path
from typing import Any, Dict, List

from flask import Flask, Response, jsonify, request

from src.battery_monitor import BatterySpec
from src.fleet_intelligence_service import EVBatteryIntelligenceService
from src.soc_predictor import DeliveryStop

app = Flask(__name__)
service = EVBatteryIntelligenceService(model_choice="best")


@app.after_request
def _add_cors_headers(response: Response) -> Response:
    """Allow cross-origin calls from frontend dashboards or external backend services."""
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization"
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    return response


def _parse_battery_spec(data: Dict[str, Any]) -> BatterySpec:
    return BatterySpec(
        vehicle_id=str(data.get("vehicle_id", "EV-001")),
        model_name=str(data.get("model_name", "Fleet EV")),
        nominal_capacity_kwh=float(data["nominal_capacity_kwh"]),
        usable_capacity_ratio=float(data.get("usable_capacity_ratio", 0.92)),
        curb_weight_kg=float(data.get("curb_weight_kg", 1800.0)),
        max_payload_kg=float(data.get("max_payload_kg", 750.0)),
        max_charge_power_kw=float(data.get("max_charge_power_kw", 50.0)),
        reserve_soc_pct=float(data.get("reserve_soc_pct", 15.0)),
        critical_soc_pct=float(data.get("critical_soc_pct", 10.0)),
        measured_soh_pct=(
            float(data["measured_soh_pct"])
            if data.get("measured_soh_pct") is not None
            else None
        ),
        soh_measured_at=data.get("soh_measured_at"),
        soh_source=data.get("soh_source"),
    )


@app.route("/api/health", methods=["GET"])
def health() -> Response:
    return jsonify(
        {
            "status": "ok",
            "service": "ev-battery-intelligence",
            "loaded_model": service.model_path.name,
            "best_model_name": service.metadata.get("best_model_name"),
        }
    )


@app.route("/api/metrics", methods=["GET"])
def metrics() -> Response:
    return jsonify(service.get_model_evaluation_metrics())


@app.route("/api/soh-registry", methods=["GET"])
def soh_registry() -> Response:
    return jsonify({"batteries": service.get_fleet_soh_registry_summary()})


@app.route("/api/predict-energy", methods=["POST"])
def predict_energy() -> tuple[Response, int] | Response:
    payload = request.get_json(force=True, silent=True) or {}
    if "segments" in payload and isinstance(payload["segments"], list):
        preds = service.predict_batch_energy_kwh(payload["segments"])
        return jsonify({"predicted_energy_kwh_list": preds, "total_kwh": round(sum(preds), 4)})
    if "distance_km" not in payload:
        return jsonify({"error": "Missing required field 'distance_km' (or 'segments' list)."}), 400
    kwh = service.predict_energy_kwh(payload)
    return jsonify({"predicted_energy_kwh": kwh})


@app.route("/api/battery-capacity", methods=["POST"])
def battery_capacity() -> tuple[Response, int] | Response:
    payload = request.get_json(force=True, silent=True) or {}
    if "battery" not in payload or "current_soc_pct" not in payload:
        return jsonify({"error": "Provide 'battery' object and 'current_soc_pct'."}), 400
    spec = _parse_battery_spec(payload["battery"])
    eff = float(payload.get("expected_efficiency_kwh_per_km", 0.20))
    report = service.get_battery_capacity_report(spec, float(payload["current_soc_pct"]), eff)
    return jsonify(report.to_dict())


@app.route("/api/predict-route-soc", methods=["POST"])
def predict_route_soc_endpoint() -> tuple[Response, int] | Response:
    payload = request.get_json(force=True, silent=True) or {}
    if "battery" not in payload or "stops" not in payload or "start_soc_pct" not in payload:
        return jsonify({"error": "Provide 'battery', 'start_soc_pct', and 'stops' list."}), 400

    spec = _parse_battery_spec(payload["battery"])
    stops: List[DeliveryStop] = [
        DeliveryStop(
            stop_id=str(s.get("stop_id", f"STOP-{i}")),
            stop_name=str(s.get("stop_name", f"Stop {i}")),
            distance_from_prev_km=float(s["distance_from_prev_km"]),
            avg_speed_kmh=float(s.get("avg_speed_kmh", 40.0)),
            max_speed_kmh=float(s["max_speed_kmh"]) if s.get("max_speed_kmh") is not None else None,
            stop_ratio=float(s.get("stop_ratio", 0.15)),
            elevation_gain_m=float(s.get("elevation_gain_m", 15.0)),
            elevation_loss_m=float(s.get("elevation_loss_m", 15.0)),
            ambient_temp_c=float(s.get("ambient_temp_c", 20.0)),
            hvac_power_kw=float(s.get("hvac_power_kw", 0.8)),
            cargo_drop_kg=float(s.get("cargo_drop_kg", 0.0)),
            has_charger=bool(s.get("has_charger", False)),
            charger_power_kw=float(s.get("charger_power_kw", 0.0)),
            dwell_time_min=float(s.get("dwell_time_min", 10.0)),
        )
        for i, s in enumerate(payload["stops"], start=1)
    ]

    forecast = service.predict_delivery_route_soc(
        battery=spec,
        stops=stops,
        start_soc_pct=float(payload["start_soc_pct"]),
        initial_payload_kg=float(payload.get("initial_payload_kg", 0.0)),
        route_id=str(payload.get("route_id", "API-ROUTE-1")),
        auto_charge_at_available_chargers=bool(payload.get("auto_charge_at_available_chargers", True)),
    )
    return jsonify(forecast.to_dict())


@app.route("/api/analyze-telemetry", methods=["POST"])
def analyze_telemetry() -> tuple[Response, int] | Response:
    if "file" in request.files:
        uploaded = request.files["file"]
        with tempfile.NamedTemporaryFile(suffix=".csv", delete=False) as tmp:
            uploaded.save(tmp.name)
            tmp_path = Path(tmp.name)
        try:
            res = service.analyze_recorded_telemetry(tmp_path)
        finally:
            tmp_path.unlink(missing_ok=True)
        return jsonify(res)

    payload = request.get_json(force=True, silent=True) or {}
    csv_path = payload.get("csv_path")
    if not csv_path:
        return jsonify({"error": "Upload a CSV as multipart 'file' or provide JSON 'csv_path'."}), 400
    battery = _parse_battery_spec(payload["battery"]) if "battery" in payload else None
    return jsonify(service.analyze_recorded_telemetry(Path(csv_path), battery=battery))


if __name__ == "__main__":
    print("Starting EV ML & Battery Intelligence API on http://127.0.0.1:5000 ...")
    app.run(host="0.0.0.0", port=5000, debug=False)
