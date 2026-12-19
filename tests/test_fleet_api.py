from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def _sample_vehicles():
    return [
        {
            "vehicle_id": "EV-SMALL",
            "battery_capacity_kwh": 40.0,
            "current_soc_pct": 25.0,
            "min_reserve_soc_pct": 15.0,
            "max_payload_kg": 400.0,
            "consumption_kwh_per_km": 0.25,
            "max_dc_power_kw": 50.0,
            "max_ac_power_kw": 11.0,
            "supported_connectors": ["CCS2"],
        },
        {
            "vehicle_id": "EV-HEAVY",
            "battery_capacity_kwh": 60.0,
            "current_soc_pct": 70.0,
            "min_reserve_soc_pct": 15.0,
            "max_payload_kg": 1000.0,
            "consumption_kwh_per_km": 0.22,
            "max_dc_power_kw": 60.0,
            "max_ac_power_kw": 11.0,
            "supported_connectors": ["CCS2"],
        },
    ]


def test_routes_reliability_endpoint():
    payload = {
        "vehicle": _sample_vehicles()[1],
        "origin": {"lon": 77.2167, "lat": 28.6315},
        "destination": {"lon": 77.3261, "lat": 28.5708},
        "payload_kg": 500.0,
        "deadline_min": 90.0,
        "max_alternatives": 2,
    }
    resp = client.post("/routes/reliability", json=payload)
    assert resp.status_code == 200
    body = resp.json()
    assert body["energy_source"] == "mathematical_fallback"
    assert body["recommended_route_id"] is not None
    assert len(body["route_evaluations"]) == 2
    assert 0.0 <= body["route_evaluations"][0]["resilience_score"] <= 100.0


def test_fleet_optimize_and_outage_simulate_and_replan():
    vehicles = _sample_vehicles()
    opt_payload = {
        "vehicles": vehicles,
        "orders": [
            {
                "order_id": "ORD-HEAVY",
                "origin": {"lon": 77.2167, "lat": 28.6315},
                "destination": {"lon": 77.3261, "lat": 28.5708},
                "payload_kg": 800.0,  # Only EV-HEAVY can carry this
                "priority": 1,
                "deadline_min": 120.0,
            },
            {
                "order_id": "ORD-LIGHT",
                "origin": {"lon": 77.2167, "lat": 28.6315},
                "destination": {"lon": 77.2773, "lat": 28.6127},
                "payload_kg": 250.0,
                "priority": 2,
                "deadline_min": 90.0,
            },
        ],
        "max_alternatives": 2,
        "corridor_km": 5.0,
    }
    opt_resp = client.post("/fleet/optimize", json=opt_payload)
    assert opt_resp.status_code == 200
    opt_body = opt_resp.json()
    assert opt_body["fleet_summary"]["assigned_count"] == 2
    by_order = {a["order_id"]: a for a in opt_body["assignments"]}
    assert by_order["ORD-HEAVY"]["vehicle_id"] == "EV-HEAVY"

    primary_id = by_order["ORD-HEAVY"]["primary_station_id"]
    if primary_id is not None:
        sim_resp = client.post(
            "/resilience/simulate",
            json={
                "assignments": opt_body["assignments"],
                "failed_station_ids": [primary_id],
                "vehicles": vehicles,
                "corridor_km": 5.0,
            },
        )
        assert sim_resp.status_code == 200
        sim_body = sim_resp.json()
        assert len(sim_body["affected_assignments"]) >= 1

        replan_resp = client.post(
            "/fleet/replan",
            json={
                "assignments": opt_body["assignments"],
                "failed_station_ids": [primary_id],
                "vehicles": vehicles,
                "corridor_km": 5.0,
            },
        )
        assert replan_resp.status_code == 200
        replan_body = replan_resp.json()
        for item in replan_body["replanned_assignments"]:
            assert item["assignment"]["primary_station_id"] != primary_id
