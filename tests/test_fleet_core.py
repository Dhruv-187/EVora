from app.schemas.fleet import FleetVehicle
from app.services.energy_adapter import MathematicalEnergyFallback
from app.services.feasibility import evaluate_battery_feasibility
from app.services.fleet_optimizer import _solve_assignment


def _vehicle(soc: float = 50.0, payload_kg: float = 1000.0) -> FleetVehicle:
    return FleetVehicle(
        vehicle_id="EV-T",
        battery_capacity_kwh=60.0,
        current_soc_pct=soc,
        min_reserve_soc_pct=15.0,
        max_payload_kg=payload_kg,
        consumption_kwh_per_km=0.25,
    )


def test_energy_fallback_scales_with_payload_and_traffic():
    est = MathematicalEnergyFallback()
    v = _vehicle()
    empty = est.estimate_kwh(vehicle=v, distance_km=40.0, payload_kg=0.0, traffic_factor=1.0)
    heavy = est.estimate_kwh(vehicle=v, distance_km=40.0, payload_kg=1000.0, traffic_factor=1.2)
    assert empty.source == "mathematical_fallback"
    assert heavy.energy_kwh > empty.energy_kwh


def test_feasibility_triggers_preventive_and_mandatory_charging():
    v = _vehicle(soc=35.0)
    # 9 kWh = 15% drop -> arrival 20% (within 10% above 15% reserve -> preventive)
    prev = evaluate_battery_feasibility(vehicle=v, energy_kwh=9.0, has_reachable_charger=True)
    assert prev.is_battery_feasible is True
    assert prev.needs_preventive_charging is True
    assert prev.needs_mandatory_charging is False

    # 15 kWh = 25% drop -> arrival 10% (< 15% reserve -> mandatory)
    mand = evaluate_battery_feasibility(vehicle=v, energy_kwh=15.0, has_reachable_charger=True)
    assert mand.needs_mandatory_charging is True
    assert mand.is_battery_feasible is True


def test_assignment_solver_respects_one_order_per_vehicle():
    candidates = {
        (0, 0): 100.0,
        (0, 1): 90.0,
        (1, 0): 70.0,
        (1, 1): 85.0,
    }
    chosen, status = _solve_assignment(
        num_vehicles=2,
        num_orders=2,
        candidates=candidates,
        max_orders_per_vehicle=1,
    )
    assert status in {"OPTIMAL", "FEASIBLE", "GREEDY_FALLBACK"}
    assert len(chosen) == 2
    assert len({v for v, _ in chosen}) == 2
    assert len({o for _, o in chosen}) == 2
