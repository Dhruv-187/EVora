from app.schemas.routes import ResolvedLocation
from app.services.ors_client import _build_fallback_matrix, _build_fallback_routes
from app.services.route_graph import compute_tsp_stop_order


def test_fallback_routes_generate_alternatives():
    coords = [[77.2167, 28.6315], [77.3261, 28.5708]]
    routes = _build_fallback_routes(coords, profile="driving-car", max_alternatives=3)
    assert len(routes) == 3
    assert routes[0].rank == 1
    assert routes[0].distance_km < routes[1].distance_km < routes[2].distance_km
    assert len(routes[0].geometry.coordinates) >= 2


def test_fallback_matrix_symmetric_with_zero_diagonal():
    coords = [[77.2167, 28.6315], [77.2773, 28.6127], [77.3261, 28.5708]]
    dist_m, dur_m = _build_fallback_matrix(coords, "driving-car", None, None)
    assert len(dist_m) == 3
    for i in range(3):
        assert dist_m[i][i] == 0.0
        assert dur_m[i][i] == 0.0


def test_networkx_tsp_orders_intermediate_stops_sensibly():
    # A (west) -> B (east) -> C (middle): optimal open tour from A visits C then B
    locs = [
        ResolvedLocation(id="A", lon=77.20, lat=28.61, label="A", source="provided_coords"),
        ResolvedLocation(id="B", lon=77.35, lat=28.61, label="B", source="provided_coords"),
        ResolvedLocation(id="C", lon=77.25, lat=28.61, label="C", source="provided_coords"),
    ]
    dist_m, dur_m = _build_fallback_matrix([[l.lon, l.lat] for l in locs], "driving-car", None, None)
    result = compute_tsp_stop_order(locs, dist_m, dur_m, fixed_end=False)
    assert result is not None
    assert result.order_ids == ["A", "C", "B"]
    assert result.total_distance_km > 0
