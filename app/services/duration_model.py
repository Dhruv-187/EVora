"""Realistic EV charging duration calculator with efficiency loss and CC-CV taper."""

from dataclasses import dataclass
from typing import Optional

from app.schemas.charger import ConnectorInfo


@dataclass
class ChargeEstimate:
    effective_power_kw: float
    energy_to_deliver_kwh: float
    estimated_duration_min: float
    estimated_end_soc_pct: float


def compute_effective_power_kw(
    connector: ConnectorInfo,
    max_dc_power_kw: float,
    max_ac_power_kw: float,
) -> float:
    """Effective charging power is bounded by both the charger and the vehicle's onboard limit."""
    vehicle_limit = max_dc_power_kw if connector.current_type == "DC" else max_ac_power_kw
    if connector.power_kw is None or connector.power_kw <= 0:
        return round(min(7.4, vehicle_limit), 2)
    return round(min(connector.power_kw, vehicle_limit), 2)


def _segment_duration_hours(
    segment_kwh: float,
    effective_power_kw: float,
    efficiency: float,
    taper_factor: float,
) -> float:
    delivered_kw = effective_power_kw * efficiency * taper_factor
    if delivered_kw <= 0:
        return 0.0
    return segment_kwh / delivered_kw


def estimate_charge_duration(
    *,
    battery_capacity_kwh: float,
    current_soc_pct: float,
    target_soc_pct: float,
    connector: ConnectorInfo,
    max_dc_power_kw: float,
    max_ac_power_kw: float,
    energy_required_kwh: Optional[float] = None,
    charger_efficiency: float = 0.90,
    plug_in_overhead_min: float = 2.0,
) -> ChargeEstimate:
    """
    Estimate charging duration using a piecewise CC-CV taper model.

    DC charging slows down above 80% SOC (55% effective rate) and 90% SOC (25% effective rate).
    AC charging stays nearly flat until close to 100%, so we apply only a mild taper above 90%.
    """
    effective_kw = compute_effective_power_kw(connector, max_dc_power_kw, max_ac_power_kw)
    start_soc = max(0.0, min(100.0, current_soc_pct))

    if energy_required_kwh is not None:
        energy_needed = max(0.0, min(energy_required_kwh, ((100.0 - start_soc) / 100.0) * battery_capacity_kwh))
    else:
        desired_soc = max(start_soc, min(100.0, target_soc_pct))
        energy_needed = ((desired_soc - start_soc) / 100.0) * battery_capacity_kwh

    if energy_needed <= 0.01:
        return ChargeEstimate(
            effective_power_kw=effective_kw,
            energy_to_deliver_kwh=0.0,
            estimated_duration_min=0.0,
            estimated_end_soc_pct=round(start_soc, 1),
        )

    end_soc = min(100.0, start_soc + (energy_needed / battery_capacity_kwh) * 100.0)

    if connector.current_type == "DC":
        bands = [(0.0, 80.0, 1.00), (80.0, 90.0, 0.55), (90.0, 100.0, 0.25)]
    else:
        bands = [(0.0, 90.0, 1.00), (90.0, 100.0, 0.65)]

    total_hours = 0.0
    for low, high, factor in bands:
        overlap_low = max(start_soc, low)
        overlap_high = min(end_soc, high)
        if overlap_high > overlap_low:
            seg_kwh = ((overlap_high - overlap_low) / 100.0) * battery_capacity_kwh
            total_hours += _segment_duration_hours(seg_kwh, effective_kw, charger_efficiency, factor)

    total_min = total_hours * 60.0 + plug_in_overhead_min
    return ChargeEstimate(
        effective_power_kw=effective_kw,
        energy_to_deliver_kwh=round(energy_needed, 2),
        estimated_duration_min=round(total_min, 1),
        estimated_end_soc_pct=round(end_soc, 1),
    )
