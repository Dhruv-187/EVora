"""Battery feasibility checks and preventive charging recommendations."""

from dataclasses import dataclass
from typing import Optional

from app.schemas.fleet import FleetVehicle

CRITICAL_SOC_FLOOR_PCT = 5.0
PREVENTIVE_BUFFER_PCT = 10.0


@dataclass
class FeasibilityResult:
    arrival_soc_without_charge_pct: float
    is_battery_feasible: bool
    needs_mandatory_charging: bool
    needs_preventive_charging: bool
    preventive_charge_reason: Optional[str]


def evaluate_battery_feasibility(
    *,
    vehicle: FleetVehicle,
    energy_kwh: float,
    has_reachable_charger: bool,
) -> FeasibilityResult:
    """
    Evaluate whether a vehicle can complete a trip while respecting reserve SOC.

    - If arrival SOC < min_reserve_soc_pct: mandatory charging is required.
      The route is feasible only if a compatible charger is reachable.
    - If arrival SOC is within 10% above min_reserve_soc_pct: recommend preventive charging
      to protect battery health and absorb unexpected detours or congestion.
    """
    soc_drop_pct = (energy_kwh / max(vehicle.battery_capacity_kwh, 0.1)) * 100.0
    arrival_soc = round(vehicle.current_soc_pct - soc_drop_pct, 2)

    needs_mandatory = arrival_soc < vehicle.min_reserve_soc_pct
    preventive_threshold = vehicle.min_reserve_soc_pct + PREVENTIVE_BUFFER_PCT

    if needs_mandatory:
        is_feasible = has_reachable_charger or arrival_soc >= CRITICAL_SOC_FLOOR_PCT
        needs_preventive = False
        reason = (
            f"Projected arrival SOC ({arrival_soc:.1f}%) falls below reserve "
            f"({vehicle.min_reserve_soc_pct:.1f}%); charging stop required."
        )
    elif arrival_soc < preventive_threshold:
        is_feasible = True
        needs_preventive = True
        reason = (
            f"Projected arrival SOC ({arrival_soc:.1f}%) is within {PREVENTIVE_BUFFER_PCT:.0f}% "
            f"of reserve ({vehicle.min_reserve_soc_pct:.1f}%); preventive charging recommended."
        )
    else:
        is_feasible = True
        needs_preventive = False
        reason = None

    return FeasibilityResult(
        arrival_soc_without_charge_pct=arrival_soc,
        is_battery_feasible=is_feasible,
        needs_mandatory_charging=needs_mandatory,
        needs_preventive_charging=needs_preventive,
        preventive_charge_reason=reason,
    )
