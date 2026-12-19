from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_along_route_with_road_detours_enabled():
    payload = {
        "route_id": "route-bridge-test",
        "geometry": {
            "type": "LineString",
            "coordinates": [
                [77.2167, 28.6315],
                [77.2412, 28.6279],
                [77.2773, 28.6127],
                [77.3261, 28.5708],
            ],
        },
        "corridor_km": 5.0,
        "include_road_detours": True,
        "vehicle": {
            "vehicle_id": "EV-01",
            "battery_capacity_kwh": 60.0,
            "max_dc_power_kw": 60.0,
            "max_ac_power_kw": 11.0,
            "supported_connectors": ["CCS2"],
            "current_soc_pct": 30.0,
            "target_soc_pct": 80.0,
        },
        "max_backups_per_primary": 1,
    }
    resp = client.post("/chargers/along-route", json=payload)
    assert resp.status_code == 200
    body = resp.json()
    primary = body["primary_station"]
    assert primary is not None
    assert primary["road_detour"] is not None
    assert primary["road_detour"]["extra_distance_km"] >= 0.0
    assert primary["road_detour"]["extra_duration_min"] >= 0.0


def test_plan_with_charging_end_to_end():
    payload = {
        "origin": {"lon": 77.2167, "lat": 28.6315},
        "destination": {"lon": 77.3261, "lat": 28.5708},
        "max_alternatives": 2,
        "corridor_km": 5.0,
        "include_road_detours": True,
        "include_schedule": True,
        "arrival_time": "2026-12-19T09:00:00Z",
        "latest_departure_time": "2026-12-19T12:00:00Z",
        "vehicle": {
            "vehicle_id": "EV-99",
            "battery_capacity_kwh": 60.0,
            "max_dc_power_kw": 60.0,
            "max_ac_power_kw": 11.0,
            "supported_connectors": ["CCS2"],
            "current_soc_pct": 30.0,
            "target_soc_pct": 80.0,
        },
    }
    resp = client.post("/routes/plan-with-charging", json=payload)
    assert resp.status_code == 200
    body = resp.json()
    assert len(body["plans"]) == 2
    assert body["recommended_route_id"] is not None
    assert body["plans"][0]["charging"]["primary_station"] is not None
    assert body["plans"][0]["charging"]["primary_station"]["road_detour"] is not None
    assert body["proposed_schedule"] is not None
    assert len(body["proposed_schedule"]["scheduled_sessions"]) == 1
