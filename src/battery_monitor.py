"""Battery health (SOH) monitoring and remaining usable capacity calculations."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional

import numpy as np
import pandas as pd

from src.config import (
    DEFAULT_CRITICAL_SOC_PCT,
    DEFAULT_RESERVE_SOC_PCT,
    DEFAULT_USABLE_WINDOW_RATIO,
    PROCESSED_SOH_CSV,
)


@dataclass
class BatterySpec:
    """Battery & vehicle physical specification for a fleet EV."""

    vehicle_id: str
    model_name: str
    nominal_capacity_kwh: float
    usable_capacity_ratio: float = DEFAULT_USABLE_WINDOW_RATIO
    curb_weight_kg: float = 1650.0
    max_payload_kg: float = 650.0
    max_charge_power_kw: float = 50.0
    reserve_soc_pct: float = DEFAULT_RESERVE_SOC_PCT
    critical_soc_pct: float = DEFAULT_CRITICAL_SOC_PCT
    measured_soh_pct: Optional[float] = None
    soh_measured_at: Optional[str] = None
    soh_source: Optional[str] = None


@dataclass
class BatteryCapacityReport:
    """Computed remaining usable battery capacity and transparent SOH status."""

    vehicle_id: str
    model_name: str
    current_soc_pct: float
    nominal_capacity_kwh: float
    factory_usable_capacity_kwh: float
    soh_available: bool
    measured_soh_pct: Optional[float]
    effective_soh_pct: float
    soh_health_tier: str
    soh_display: str
    soh_measured_at: Optional[str]
    soh_source: Optional[str]
    current_full_usable_capacity_kwh: float
    remaining_usable_capacity_kwh: float
    reserve_buffer_kwh: float
    dispatchable_energy_kwh: float
    capacity_fade_kwh: Optional[float]
    estimated_range_km: Optional[float]
    battery_status: str

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


def classify_soh_tier(soh_pct: Optional[float]) -> str:
    """Classify measured SOH percentage into fleet maintenance tiers."""
    if soh_pct is None or (isinstance(soh_pct, float) and np.isnan(soh_pct)):
        return "Unmeasured"
    if soh_pct >= 92.0:
        return "Excellent"
    if soh_pct >= 85.0:
        return "Good"
    if soh_pct >= 80.0:
        return "Degraded (Monitor)"
    return "End-of-First-Life (<80% SOH)"


def format_soh_display(
    measured_soh_pct: Optional[float],
    measured_at: Optional[str] = None,
    source: Optional[str] = None,
) -> str:
    """Format SOH cleanly for dashboards/CLI, strictly distinguishing measured vs unavailable."""
    if measured_soh_pct is None or (isinstance(measured_soh_pct, float) and np.isnan(measured_soh_pct)):
        return "Measured SOH: Unavailable (using 100.0% nominal baseline — unverified)"

    tier = classify_soh_tier(measured_soh_pct)
    details: List[str] = [tier]
    if measured_at:
        details.append(f"measured {measured_at}")
    if source:
        details.append(f"source: {source}")
    return f"Measured SOH: {measured_soh_pct:.2f}% ({', '.join(details)})"


def calculate_remaining_usable_capacity(
    battery: BatterySpec,
    current_soc_pct: float,
    expected_efficiency_kwh_per_km: Optional[float] = None,
) -> BatteryCapacityReport:
    """Calculate remaining usable and dispatchable EV battery capacity in kWh.

    When measured SOH is available, full pack capacity is scaled by SOH%.
    When measured SOH is unavailable, calculations explicitly report unmeasured status
    and use nominal 100% capacity as a baseline so downstream services know it is unverified.
    """
    soc = float(np.clip(current_soc_pct, 0.0, 100.0))
    factory_usable_kwh = battery.nominal_capacity_kwh * battery.usable_capacity_ratio

    soh_val = battery.measured_soh_pct
    soh_available = soh_val is not None and not (isinstance(soh_val, float) and np.isnan(soh_val))

    if soh_available:
        measured_soh = float(np.clip(soh_val, 40.0, 105.0))
        effective_soh = measured_soh
        capacity_fade_kwh: Optional[float] = round(
            max(0.0, factory_usable_kwh * (1.0 - effective_soh / 100.0)), 3
        )
    else:
        measured_soh = None
        effective_soh = 100.0
        capacity_fade_kwh = None

    current_full_usable_kwh = factory_usable_kwh * (effective_soh / 100.0)
    remaining_usable_kwh = current_full_usable_kwh * (soc / 100.0)
    reserve_buffer_kwh = current_full_usable_kwh * (battery.reserve_soc_pct / 100.0)
    dispatchable_kwh = max(0.0, remaining_usable_kwh - reserve_buffer_kwh)

    est_range_km: Optional[float] = None
    if expected_efficiency_kwh_per_km is not None and expected_efficiency_kwh_per_km > 0:
        est_range_km = round(dispatchable_kwh / expected_efficiency_kwh_per_km, 2)

    if soc <= battery.critical_soc_pct:
        status = "CRITICAL_CHARGE_NOW"
    elif soc <= battery.reserve_soc_pct:
        status = "LOW_RESERVE_BUFFER"
    elif soh_available and measured_soh is not None and measured_soh < 80.0:
        status = "SOH_SERVICE_REQUIRED"
    else:
        status = "HEALTHY_OPERATIONAL"

    return BatteryCapacityReport(
        vehicle_id=battery.vehicle_id,
        model_name=battery.model_name,
        current_soc_pct=round(soc, 2),
        nominal_capacity_kwh=round(battery.nominal_capacity_kwh, 3),
        factory_usable_capacity_kwh=round(factory_usable_kwh, 3),
        soh_available=soh_available,
        measured_soh_pct=round(measured_soh, 2) if measured_soh is not None else None,
        effective_soh_pct=round(effective_soh, 2),
        soh_health_tier=classify_soh_tier(measured_soh),
        soh_display=format_soh_display(measured_soh, battery.soh_measured_at, battery.soh_source),
        soh_measured_at=battery.soh_measured_at if soh_available else None,
        soh_source=battery.soh_source if soh_available else None,
        current_full_usable_capacity_kwh=round(current_full_usable_kwh, 3),
        remaining_usable_capacity_kwh=round(remaining_usable_kwh, 3),
        reserve_buffer_kwh=round(reserve_buffer_kwh, 3),
        dispatchable_energy_kwh=round(dispatchable_kwh, 3),
        capacity_fade_kwh=capacity_fade_kwh,
        estimated_range_km=est_range_km,
        battery_status=status,
    )


def load_measured_soh_registry(soh_csv_path: Path = PROCESSED_SOH_CSV) -> pd.DataFrame:
    """Load processed real-world battery SOH records (latest measurement per battery ID)."""
    if not soh_csv_path.exists():
        raise FileNotFoundError(
            f"Processed SOH dataset not found at {soh_csv_path}. Run preprocessing first."
        )
    df = pd.read_csv(soh_csv_path)
    if "test_date" in df.columns:
        df["test_date"] = pd.to_datetime(df["test_date"], errors="coerce")
        df = df.sort_values(["battery_id", "test_date", "rpt_number"])
    return df


def get_latest_measured_soh_summary(soh_csv_path: Path = PROCESSED_SOH_CSV) -> List[Dict[str, Any]]:
    """Return latest measured SOH record for every battery pack in the SOH dataset."""
    df = load_measured_soh_registry(soh_csv_path)
    summaries: List[Dict[str, Any]] = []
    for battery_id, grp in df.groupby("battery_id"):
        latest = grp.iloc[-1]
        first = grp.iloc[0]
        soh_pct = float(latest["soh_percent"])
        date_str = (
            latest["test_date"].strftime("%Y-%m-%d")
            if pd.notna(latest.get("test_date"))
            else None
        )
        total_fade = float(first["soh_percent"]) - soh_pct
        summaries.append(
            {
                "battery_id": str(battery_id),
                "latest_rpt_number": int(latest["rpt_number"]),
                "measured_soh_pct": round(soh_pct, 2),
                "capacity_ah": round(float(latest["capacity_ah"]), 4),
                "reference_capacity_ah": round(float(latest["reference_capacity_ah"]), 4),
                "total_soh_fade_pct": round(total_fade, 2),
                "test_date": date_str,
                "soh_health_tier": classify_soh_tier(soh_pct),
                "soh_display": format_soh_display(
                    soh_pct, measured_at=date_str, source="RPT Capacity Test"
                ),
            }
        )
    return summaries
