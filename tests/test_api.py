from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health_endpoint():
    resp = client.get("/health")
    assert resp.status_code == 200
    assert resp.json()["status"] == "ok"


def test_get_chargers_filters_and_honesty():
    resp = client.get(
        "/chargers",
        params={"lat": 28.62, "lon": 77.26, "radius_km": 20, "connectors": "CCS2"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["meta"]["total_returned"] >= 1
    assert body["meta"]["live_feed_active"] is False
    for ch in body["chargers"]:
        assert ch["operational_status"] == "operational"
        assert ch["live_availability_status"] == "unknown"


def test_get_chargers_requires_location_or_bbox():
    resp = client.get("/chargers")
    assert resp.status_code == 400


def test_along_route_returns_primary_and_backups():
    payload = {
        "route_id": "route-delhi-noida",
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
        "vehicle": {
            "vehicle_id": "EV-01",
            "battery_capacity_kwh": 60.0,
            "max_dc_power_kw": 60.0,
            "max_ac_power_kw": 11.0,
            "supported_connectors": ["CCS2"],
            "current_soc_pct": 30.0,
            "target_soc_pct": 80.0,
        },
        "max_backups_per_primary": 2,
    }
    resp = client.post("/chargers/along-route", json=payload)
    assert resp.status_code == 200
    body = resp.json()
    assert body["primary_station"] is not None
    assert len(body["backup_stations"]) >= 1
    assert body["primary_station"]["is_live_verified"] is False


def test_charging_schedule_endpoint_using_snapshot_ids():
    payload = {
        "jobs": [
            {
                "job_id": "job-a",
                "vehicle_id": "EV-01",
                "route_id": "route-1",
                "arrival_time": "2026-12-19T09:00:00Z",
                "latest_departure_time": "2026-12-19T11:00:00Z",
                "current_soc_pct": 30.0,
                "target_soc_pct": 80.0,
                "battery_capacity_kwh": 60.0,
                "max_dc_power_kw": 60.0,
                "max_ac_power_kw": 11.0,
                "supported_connectors": ["CCS2"],
                "priority": 1,
                "candidate_station_ids": ["ocm-1003", "ocm-1001"],
            }
        ],
        "turnaround_buffer_min": 5,
    }
    resp = client.post("/charging/schedule", json=payload)
    assert resp.status_code == 200
    body = resp.json()
    assert len(body["scheduled_sessions"]) == 1
    assert len(body["station_utilization"]) == 1
