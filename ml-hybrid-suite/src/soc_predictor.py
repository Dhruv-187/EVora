"""Predict vehicle energy consumption (kWh) and SOC (%) across upcoming delivery stops."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any, Callable, Dict, List, Optional

import numpy as np

from src.battery_monitor import (
    BatterySpec,
    calculate_remaining_usable_capacity,
)
from src.config import (
    DEFAULT_REFERENCE_VEHICLE_WEIGHT_KG,
    DEFAULT_TARGET_CHARGE_SOC_PCT,
)


@dataclass
class DeliveryStop:
    """Single leg/stop in an upcoming EV logistics delivery route."""

    stop_id: str
    stop_name: str
    distance_from_prev_km: float
    avg_speed_kmh: float = 38.0
    max_speed_kmh: Optional[float] = None
    std_speed_kmh: Optional[float] = None
    stop_ratio: float = 0.15
    elevation_gain_m: float = 15.0
    elevation_loss_m: float = 15.0
    ambient_temp_c: float = 20.0
    hvac_power_kw: float = 0.8
    avg_speed_limit_kmh: Optional[float] = None
    cargo_drop_kg: float = 0.0
    has_charger: bool = False
    charger_power_kw: float = 0.0
    dwell_time_min: float = 10.0


@dataclass
class StopSOCPrediction:
    """Predicted energy usage and SOC status upon arrival/departure at a delivery stop."""

    stop_sequence: int
    stop_id: str
    stop_name: str
    distance_km: float
    active_vehicle_weight_kg: float
    start_soc_pct: float
    predicted_energy_kwh: float
    energy_intensity_wh_per_km: float
    soc_drop_pct: float
    arrival_soc_pct: float
    arrival_remaining_usable_kwh: float
    arrival_dispatchable_kwh: float
    status: str
    charging_recommended: bool
    charging_applied_kwh: float
    estimated_charge_time_min: float
    departure_soc_pct: float

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass
class RouteSOCForecast:
    """End-to-end delivery route energy and SOC forecast for a fleet EV."""

    vehicle_id: str
    model_name: str
    route_id: str
    initial_soc_pct: float
    initial_payload_kg: float
    soh_available: bool
    measured_soh_pct: Optional[float]
    soh_display: str
    full_usable_capacity_kwh: float
    total_distance_km: float
    total_predicted_energy_kwh: float
    avg_energy_intensity_wh_per_km: float
    final_soc_pct: float
    min_arrival_soc_pct: float
    route_feasible: bool
    charging_stops_recommended: List[str]
    stops: List[StopSOCPrediction]

    def to_dict(self) -> Dict[str, Any]:
        payload = asdict(self)
        payload["stops"] = [s.to_dict() for s in self.stops]
        return payload


def _estimate_charge_time_minutes(
    current_soc_pct: float,
    target_soc_pct: float,
    full_usable_kwh: float,
    effective_power_kw: float,
) -> tuple[float, float]:
    """Estimate kWh added and charging duration accounting for >80% CC-CV taper."""
    if target_soc_pct <= current_soc_pct or effective_power_kw <= 0:
        return 0.0, 0.0

    # Split energy below 80% SOC (full rate) and above 80% SOC (50% tapered rate)
    fast_band_end = min(target_soc_pct, 80.0)
    fast_soc = max(0.0, fast_band_end - current_soc_pct)
    taper_soc = max(0.0, target_soc_pct - max(current_soc_pct, 80.0))

    fast_kwh = full_usable_kwh * (fast_soc / 100.0)
    taper_kwh = full_usable_kwh * (taper_soc / 100.0)

    # Account for ~92% charger-to-battery efficiency on duration
    fast_hours = fast_kwh / (effective_power_kw * 0.92)
    taper_hours = taper_kwh / (effective_power_kw * 0.48)
    total_kwh = fast_kwh + taper_kwh
    total_min = (fast_hours + taper_hours) * 60.0
    return round(total_kwh, 3), round(total_min, 1)


def predict_route_soc(
    battery: BatterySpec,
    stops: List[DeliveryStop],
    start_soc_pct: float,
    energy_predictor_fn: Callable[[Dict[str, float]], float],
    initial_payload_kg: float = 0.0,
    route_id: str = "ROUTE-001",
    auto_charge_at_available_chargers: bool = True,
    target_charge_soc_pct: float = DEFAULT_TARGET_CHARGE_SOC_PCT,
) -> RouteSOCForecast:
    """Predict energy consumption (kWh) and SOC (%) sequentially across delivery stops.

    Args:
        battery: Fleet EV battery specification (including measured SOH if available).
        stops: Ordered list of delivery stops starting from current depot/location.
        start_soc_pct: Starting SOC percentage (0-100).
        energy_predictor_fn: Callable mapping a feature dict to predicted kWh.
        initial_payload_kg: Starting cargo load in kg (reduced after each cargo_drop_kg).
        route_id: Identifier for the route plan.
        auto_charge_at_available_chargers: Simulate opportunistic charging at stops with chargers
            whenever arrival SOC drops below reserve+10% or is needed for upcoming legs.
        target_charge_soc_pct: Target SOC when charging during route.

    Returns:
        RouteSOCForecast containing stop-by-stop energy, arrival SOC, warnings, and summary.
    """
    initial_cap = calculate_remaining_usable_capacity(battery, start_soc_pct)
    full_usable_kwh = initial_cap.current_full_usable_capacity_kwh

    current_soc = float(np.clip(start_soc_pct, 0.0, 100.0))
    remaining_payload = max(0.0, float(initial_payload_kg))
    stop_results: List[StopSOCPrediction] = []
    charging_recommendations: List[str] = []
    total_distance = 0.0
    total_energy = 0.0
    min_arrival_soc = current_soc
    route_feasible = True

    for idx, stop in enumerate(stops, start=1):
        dist = max(0.05, float(stop.distance_from_prev_km))
        avg_spd = max(5.0, float(stop.avg_speed_kmh))
        duration_min = (dist / avg_spd) * 60.0
        max_spd = float(stop.max_speed_kmh) if stop.max_speed_kmh is not None else min(120.0, avg_spd * 1.45)
        std_spd = float(stop.std_speed_kmh) if stop.std_speed_kmh is not None else avg_spd * 0.32
        spd_limit = (
            float(stop.avg_speed_limit_kmh)
            if stop.avg_speed_limit_kmh is not None
            else min(110.0, avg_spd * 1.15)
        )
        avg_gradient = (stop.elevation_gain_m - stop.elevation_loss_m) / (dist * 1000.0)
        active_weight_kg = battery.curb_weight_kg + remaining_payload

        # Build feature dictionary matching the ML regression pipeline
        features = {
            "distance_km": dist,
            "duration_min": duration_min,
            "avg_speed_kmh": avg_spd,
            "max_speed_kmh": max_spd,
            "std_speed_kmh": std_spd,
            "stop_ratio": float(np.clip(stop.stop_ratio, 0.0, 0.9)),
            "elevation_gain_m": max(0.0, float(stop.elevation_gain_m)),
            "elevation_loss_m": max(0.0, float(stop.elevation_loss_m)),
            "avg_gradient": float(np.clip(avg_gradient, -0.15, 0.15)),
            "ambient_temp_c": float(stop.ambient_temp_c),
            "hvac_power_kw": max(0.0, float(stop.hvac_power_kw)),
            "vehicle_weight_kg": active_weight_kg,
            "start_soc_pct": current_soc,
            "avg_speed_limit_kmh": spd_limit,
            "is_pure_ev": 1.0,
        }

        base_predicted_kwh = max(0.01, float(energy_predictor_fn(features)))

        # Physics-consistent mass adjustment for heavy commercial vans beyond passenger EV training mass
        # Rolling resistance + inertial + grade energy scales roughly ~0.55 with mass ratio above training range
        if active_weight_kg > 2100.0:
            mass_excess_ratio = (active_weight_kg - 2100.0) / DEFAULT_REFERENCE_VEHICLE_WEIGHT_KG
            predicted_kwh = base_predicted_kwh * (1.0 + 0.45 * mass_excess_ratio)
        else:
            predicted_kwh = base_predicted_kwh

        soc_drop_pct = (predicted_kwh / full_usable_kwh) * 100.0
        arrival_soc = current_soc - soc_drop_pct
        min_arrival_soc = min(min_arrival_soc, arrival_soc)

        arrival_cap = calculate_remaining_usable_capacity(battery, max(0.0, arrival_soc))

        charging_recommended = False
        if arrival_soc < 0.0:
            status = "INFEASIBLE_DEPLETED"
            route_feasible = False
            charging_recommended = True
            charging_recommendations.append(stop.stop_id)
        elif arrival_soc <= battery.critical_soc_pct:
            status = "CRITICAL_CHARGE_REQUIRED"
            route_feasible = False
            charging_recommended = True
            charging_recommendations.append(stop.stop_id)
        elif arrival_soc <= battery.reserve_soc_pct:
            status = "LOW_SOC_CHARGE_RECOMMENDED"
            charging_recommended = True
            charging_recommendations.append(stop.stop_id)
        else:
            status = "OK"

        # Opportunistic or required charging at stop if charger is available
        charging_applied_kwh = 0.0
        est_charge_min = 0.0
        departure_soc = max(0.0, arrival_soc)

        if stop.has_charger and stop.charger_power_kw > 0 and auto_charge_at_available_chargers:
            needs_charge = arrival_soc <= (battery.reserve_soc_pct + 12.0)
            if needs_charge and arrival_soc >= 0.0:
                eff_kw = min(stop.charger_power_kw, battery.max_charge_power_kw)
                # Compute max energy deliverable within dwell_time_min (or until target_charge_soc_pct)
                max_dwell_kwh = eff_kw * 0.92 * (stop.dwell_time_min / 60.0)
                desired_kwh, desired_min = _estimate_charge_time_minutes(
                    departure_soc, target_charge_soc_pct, full_usable_kwh, eff_kw
                )
                if desired_kwh <= max_dwell_kwh:
                    charging_applied_kwh = desired_kwh
                    est_charge_min = desired_min
                else:
                    charging_applied_kwh = round(max_dwell_kwh, 3)
                    est_charge_min = round(stop.dwell_time_min, 1)
                departure_soc = min(
                    100.0,
                    departure_soc + (charging_applied_kwh / full_usable_kwh) * 100.0,
                )
        elif charging_recommended:
            # Estimate required charge even if stop lacks a charger (for routing/charging planner)
            eff_kw = battery.max_charge_power_kw
            _, est_charge_min = _estimate_charge_time_minutes(
                max(0.0, arrival_soc), target_charge_soc_pct, full_usable_kwh, eff_kw
            )

        energy_wh_per_km = (predicted_kwh * 1000.0) / dist
        stop_results.append(
            StopSOCPrediction(
                stop_sequence=idx,
                stop_id=stop.stop_id,
                stop_name=stop.stop_name,
                distance_km=round(dist, 2),
                active_vehicle_weight_kg=round(active_weight_kg, 1),
                start_soc_pct=round(current_soc, 2),
                predicted_energy_kwh=round(predicted_kwh, 3),
                energy_intensity_wh_per_km=round(energy_wh_per_km, 1),
                soc_drop_pct=round(soc_drop_pct, 2),
                arrival_soc_pct=round(arrival_soc, 2),
                arrival_remaining_usable_kwh=arrival_cap.remaining_usable_capacity_kwh,
                arrival_dispatchable_kwh=arrival_cap.dispatchable_energy_kwh,
                status=status,
                charging_recommended=charging_recommended,
                charging_applied_kwh=round(charging_applied_kwh, 3),
                estimated_charge_time_min=round(est_charge_min, 1),
                departure_soc_pct=round(departure_soc, 2),
            )
        )

        total_distance += dist
        total_energy += predicted_kwh
        current_soc = departure_soc
        remaining_payload = max(0.0, remaining_payload - max(0.0, float(stop.cargo_drop_kg)))

    avg_wh_per_km = (total_energy * 1000.0 / total_distance) if total_distance > 0 else 0.0

    return RouteSOCForecast(
        vehicle_id=battery.vehicle_id,
        model_name=battery.model_name,
        route_id=route_id,
        initial_soc_pct=round(start_soc_pct, 2),
        initial_payload_kg=round(initial_payload_kg, 1),
        soh_available=initial_cap.soh_available,
        measured_soh_pct=initial_cap.measured_soh_pct,
        soh_display=initial_cap.soh_display,
        full_usable_capacity_kwh=round(full_usable_kwh, 3),
        total_distance_km=round(total_distance, 2),
        total_predicted_energy_kwh=round(total_energy, 3),
        avg_energy_intensity_wh_per_km=round(avg_wh_per_km, 1),
        final_soc_pct=round(current_soc, 2),
        min_arrival_soc_pct=round(min_arrival_soc, 2),
        route_feasible=route_feasible,
        charging_stops_recommended=charging_recommendations,
        stops=stop_results,
    )
