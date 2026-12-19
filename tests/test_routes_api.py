from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_routes_alternatives_with_coords():
    payload = {
        "origin": {"lon": 77.2167, "lat": 28.6315},
        "destination": {"lon": 77.3261, "lat": 28.5708},
        "max_alternatives": 3,
    }
    resp = client.post("/routes/alternatives", json=payload)
    assert resp.status_code == 200
    body = resp.json()
    assert len(body["routes"]) == 3
    assert body["data_source"] == "estimated_fallback"
    assert body["routes"][0]["geometry"]["type"] == "LineString"


def test_routes_matrix_returns_tsp_order():
    payload = {
        "locations": [
            {"id": "depot", "lon": 77.2167, "lat": 28.6315},
            {"id": "noida", "lon": 77.3261, "lat": 28.5708},
            {"id": "akshardham", "lon": 77.2773, "lat": 28.6127},
        ],
        "compute_tsp_order": True,
    }
    resp = client.post("/routes/matrix", json=payload)
    assert resp.status_code == 200
    body = resp.json()
    assert len(body["distance_matrix_km"]) == 3
    assert body["suggested_stop_order"]["order_ids"] == ["depot", "akshardham", "noida"]


def test_routes_detour_calculates_non_negative_extra():
    payload = {
        "origin": {"lon": 77.2167, "lat": 28.6315},
        "destination": {"lon": 77.3261, "lat": 28.5708},
        "charger_station_id": "ocm-1003",
        "charger_location": {"lon": 77.2773, "lat": 28.6127},
        "include_geometry": True,
    }
    resp = client.post("/routes/detour", json=payload)
    assert resp.status_code == 200
    body = resp.json()
    assert body["extra_distance_km"] >= 0.0
    assert body["extra_duration_min"] >= 0.0
    assert body["detour_geometry"]["type"] == "LineString"
    assert body["detour_total_distance_km"] == round(
        body["leg_to_charger"]["distance_km"] + body["leg_from_charger"]["distance_km"], 2
    )
