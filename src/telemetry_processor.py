"""Preprocess real-world eVED datasets and recorded EV vehicle telemetry logs."""

from __future__ import annotations

import logging
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd

from src.config import (
    EVED_RAW_DIR,
    PROCESSED_DATA_DIR,
    PROCESSED_SEGMENTS_CSV,
    PROCESSED_SOH_CSV,
    PROCESSED_TRIPS_CSV,
    SAMPLE_REAL_TELEMETRY_CSV,
    SOH_RAW_DIR,
    ensure_directories,
)

logger = logging.getLogger(__name__)

LB_TO_KG = 0.45359237

EVED_USECOLS = [
    "DayNum",
    "VehId",
    "Trip",
    "Timestamp(ms)",
    "Latitude[deg]",
    "Longitude[deg]",
    "Vehicle Speed[km/h]",
    "Engine RPM[RPM]",
    "OAT[DegC]",
    "Fuel Rate[L/hr]",
    "Air Conditioning Power[kW]",
    "Air Conditioning Power[Watts]",
    "Heater Power[Watts]",
    "HV Battery Current[A]",
    "HV Battery SOC[%]",
    "HV Battery Voltage[V]",
    "Elevation Raw[m]",
    "Elevation Smoothed[m]",
    "Gradient",
    "Speed Limit[km/h]",
]


@dataclass
class TelemetrySummary:
    """Processed summary extracted from a recorded real EV telemetry file."""

    source_file: str
    vehicle_id: str
    trip_id: str
    num_samples: int
    duration_min: float
    distance_km: float
    avg_speed_kmh: float
    max_speed_kmh: float
    std_speed_kmh: float
    stop_ratio: float
    elevation_gain_m: float
    elevation_loss_m: float
    avg_gradient: float
    ambient_temp_c: float
    hvac_power_kw: float
    start_soc_pct: float
    end_soc_pct: float
    soc_delta_pct: float
    net_energy_consumed_kwh: float
    discharge_energy_kwh: float
    regen_energy_kwh: float
    regen_recovery_ratio: float
    energy_intensity_wh_per_km: float
    avg_battery_voltage_v: float
    peak_discharge_power_kw: float
    measured_soh_pct: Optional[float]
    soh_available: bool

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


def _haversine_km(lat1: np.ndarray, lon1: np.ndarray, lat2: np.ndarray, lon2: np.ndarray) -> np.ndarray:
    """Vectorized Haversine distance in kilometers."""
    r = 6371.0
    phi1 = np.radians(lat1)
    phi2 = np.radians(lat2)
    dphi = np.radians(lat2 - lat1)
    dlam = np.radians(lon2 - lon1)
    a = np.sin(dphi / 2.0) ** 2 + np.cos(phi1) * np.cos(phi2) * np.sin(dlam / 2.0) ** 2
    return 2.0 * r * np.arcsin(np.sqrt(np.clip(a, 0.0, 1.0)))


def _compute_hvac_kw(df: pd.DataFrame) -> pd.Series:
    """Combine AC (kW / Watts), Heater (Watts), or generic HVAC kW into total HVAC kW."""
    nan_series = pd.Series(np.nan, index=df.index, dtype=float)
    generic_hvac = (
        pd.to_numeric(df["hvac_power_kw"], errors="coerce")
        if "hvac_power_kw" in df.columns
        else nan_series
    )
    ac_kw = (
        pd.to_numeric(df["Air Conditioning Power[kW]"], errors="coerce")
        if "Air Conditioning Power[kW]" in df.columns
        else nan_series
    )
    ac_w = (
        pd.to_numeric(df["Air Conditioning Power[Watts]"], errors="coerce") / 1000.0
        if "Air Conditioning Power[Watts]" in df.columns
        else nan_series
    )
    heater_w = (
        pd.to_numeric(df["Heater Power[Watts]"], errors="coerce") / 1000.0
        if "Heater Power[Watts]" in df.columns
        else nan_series
    )

    # Some vehicles report AC in kW and others in Watts; take non-null value without double counting
    ac_combined = ac_kw.combine_first(ac_w).fillna(0.0).clip(lower=0.0, upper=8.0)
    heater_clean = heater_w.fillna(0.0).clip(lower=0.0, upper=8.0)
    combined = ac_combined + heater_clean
    return generic_hvac.combine_first(combined).fillna(0.0).clip(lower=0.0, upper=12.0)


def _summarize_ev_window(
    grp: pd.DataFrame,
    veh_id: int,
    trip_id: int,
    segment_index: int,
    week_name: str,
    weight_kg: float,
    is_pure_ev: int,
    default_temp_c: float,
) -> Optional[Dict[str, Any]]:
    """Aggregate a cleaned electric-driving time-series window into an ML-ready feature record."""
    if len(grp) < 25:
        return None

    grp = grp.sort_values("Timestamp(ms)")
    ts_ms = grp["Timestamp(ms)"].to_numpy(dtype=float)
    dt_sec = np.diff(ts_ms, prepend=ts_ms[0]) / 1000.0
    # Clamp logger gaps > 10s so pauses don't distort integrated energy/distance
    dt_sec = np.where((dt_sec > 0.0) & (dt_sec <= 10.0), dt_sec, 0.0)
    dt_hr = dt_sec / 3600.0

    duration_min = float(dt_sec.sum() / 60.0)
    if duration_min < 1.5 or duration_min > 180.0:
        return None

    speed_kmh = grp["Vehicle Speed[km/h]"].to_numpy(dtype=float)
    distance_km = float(np.sum(speed_kmh * dt_hr))
    if distance_km < 0.8 or distance_km > 120.0:
        return None

    voltage_v = grp["HV Battery Voltage[V]"].to_numpy(dtype=float)
    current_a = grp["HV Battery Current[A]"].to_numpy(dtype=float)
    # In VED/eVED, negative current = discharging traction battery, positive = regen/charging
    power_kw = -(voltage_v * current_a) / 1000.0
    step_energy_kwh = power_kw * dt_hr

    net_energy_kwh = float(np.sum(step_energy_kwh))
    discharge_kwh = float(np.sum(np.clip(step_energy_kwh, 0.0, None)))
    regen_kwh = float(np.sum(np.clip(-step_energy_kwh, 0.0, None)))

    # Filter physically implausible or net-charging/stationary records
    if net_energy_kwh <= 0.05:
        return None
    wh_per_km = (net_energy_kwh * 1000.0) / distance_km
    if wh_per_km < 60.0 or wh_per_km > 550.0:
        return None

    # Check if PHEV engaged ICE during this window
    fuel_rate = pd.to_numeric(grp["Fuel Rate[L/hr]"], errors="coerce").fillna(0.0).to_numpy()
    engine_rpm = pd.to_numeric(grp["Engine RPM[RPM]"], errors="coerce").fillna(0.0).to_numpy()
    if is_pure_ev == 0:
        ice_active_ratio = float(np.mean((fuel_rate > 0.05) | (engine_rpm > 100.0)))
        if ice_active_ratio > 0.02:
            return None

    elev = pd.to_numeric(grp["Elevation Smoothed[m]"], errors="coerce")
    if elev.isna().all():
        elev = pd.to_numeric(grp["Elevation Raw[m]"], errors="coerce")
    elev_arr = elev.ffill().bfill().to_numpy(dtype=float)
    if np.isnan(elev_arr).all():
        elev_gain = 0.0
        elev_loss = 0.0
    else:
        delev = np.diff(elev_arr)
        # Filter single-step GPS altitude spikes (> 8 m per sample)
        delev = np.where(np.abs(delev) <= 8.0, delev, 0.0)
        elev_gain = float(np.sum(np.clip(delev, 0.0, None)))
        elev_loss = float(np.sum(np.clip(-delev, 0.0, None)))

    avg_gradient = (elev_gain - elev_loss) / (distance_km * 1000.0)

    oat = pd.to_numeric(grp["OAT[DegC]"], errors="coerce").dropna()
    ambient_temp_c = float(oat.median()) if len(oat) > 0 else float(default_temp_c)

    hvac_kw = float(_compute_hvac_kw(grp).mean())

    soc = pd.to_numeric(grp["HV Battery SOC[%]"], errors="coerce").dropna()
    start_soc = float(soc.iloc[0]) if len(soc) > 0 else 75.0
    end_soc = float(soc.iloc[-1]) if len(soc) > 0 else max(0.0, start_soc - 2.0)

    speed_limit = pd.to_numeric(grp["Speed Limit[km/h]"], errors="coerce").dropna()
    avg_speed_limit = float(speed_limit.mean()) if len(speed_limit) > 0 else float(np.mean(speed_kmh) * 1.1)

    avg_speed = float(distance_km / (duration_min / 60.0))
    max_speed = float(np.nanmax(speed_kmh))
    std_speed = float(np.nanstd(speed_kmh))
    stop_ratio = float(np.mean(speed_kmh < 2.0))
    regen_ratio = float(regen_kwh / discharge_kwh) if discharge_kwh > 0 else 0.0

    return {
        "week_file": week_name,
        "vehicle_id": int(veh_id),
        "trip_id": int(trip_id),
        "trip_group_id": f"{week_name}_{int(veh_id)}_{int(trip_id)}",
        "segment_index": int(segment_index),
        "is_pure_ev": int(is_pure_ev),
        "vehicle_weight_kg": round(weight_kg, 2),
        "distance_km": round(distance_km, 4),
        "duration_min": round(duration_min, 3),
        "avg_speed_kmh": round(avg_speed, 3),
        "max_speed_kmh": round(max_speed, 3),
        "std_speed_kmh": round(std_speed, 3),
        "stop_ratio": round(stop_ratio, 4),
        "elevation_gain_m": round(elev_gain, 3),
        "elevation_loss_m": round(elev_loss, 3),
        "avg_gradient": round(float(np.clip(avg_gradient, -0.15, 0.15)), 6),
        "ambient_temp_c": round(ambient_temp_c, 2),
        "hvac_power_kw": round(hvac_kw, 4),
        "start_soc_pct": round(start_soc, 2),
        "end_soc_pct": round(end_soc, 2),
        "soc_delta_pct": round(start_soc - end_soc, 2),
        "avg_speed_limit_kmh": round(avg_speed_limit, 2),
        "discharge_energy_kwh": round(discharge_kwh, 5),
        "regen_energy_kwh": round(regen_kwh, 5),
        "regen_recovery_ratio": round(regen_ratio, 4),
        "energy_consumed_kwh": round(net_energy_kwh, 5),
        "energy_intensity_wh_per_km": round(wh_per_km, 2),
        "avg_voltage_v": round(float(np.nanmean(voltage_v)), 2),
    }


def preprocess_eved_datasets(
    raw_dir: Path = EVED_RAW_DIR,
    segment_target_km: float = 2.0,
) -> Tuple[pd.DataFrame, pd.DataFrame]:
    """Preprocess downloaded real-world eVED weekly CSVs into trip & delivery-leg datasets.

    Also exports one real pure-EV trip time-series CSV (`sample_real_ev_telemetry.csv`)
    for recorded vehicle telemetry processing demos and tests.
    """
    ensure_directories()
    static_path = raw_dir / "VED_Static_Data_PHEV_EV.xlsx"
    if not static_path.exists():
        raise FileNotFoundError(f"Static EV metadata not found: {static_path}")

    static_df = pd.read_excel(static_path)
    static_df["VehId"] = pd.to_numeric(static_df["VehId"], errors="coerce").astype("Int64")
    static_df["weight_kg"] = pd.to_numeric(static_df["Generalized_Weight"], errors="coerce") * LB_TO_KG
    static_df["is_pure_ev"] = (static_df["EngineType"].astype(str).str.upper() == "EV").astype(int)

    ev_meta = {
        int(row["VehId"]): (float(row["weight_kg"]), int(row["is_pure_ev"]))
        for _, row in static_df.dropna(subset=["VehId", "weight_kg"]).iterrows()
    }
    ev_veh_ids = set(ev_meta.keys())

    week_files = sorted(raw_dir.glob("eVED_*_week.csv"))
    if not week_files:
        raise FileNotFoundError(f"No eVED weekly CSV files found in {raw_dir}")

    trip_records: List[Dict[str, Any]] = []
    segment_records: List[Dict[str, Any]] = []
    sample_exported = False

    for week_path in week_files:
        logger.info("Processing real telemetry week file: %s", week_path.name)
        ev_chunks: List[pd.DataFrame] = []
        oat_samples: List[float] = []

        for chunk in pd.read_csv(
            week_path,
            usecols=lambda c: c in EVED_USECOLS,
            chunksize=200_000,
            low_memory=False,
        ):
            oat_col = pd.to_numeric(chunk["OAT[DegC]"], errors="coerce").dropna()
            if len(oat_col) > 0:
                oat_samples.append(float(oat_col.median()))

            chunk["VehId"] = pd.to_numeric(chunk["VehId"], errors="coerce")
            ev_part = chunk[chunk["VehId"].isin(ev_veh_ids)].copy()
            if len(ev_part) > 0:
                ev_chunks.append(ev_part)

        if not ev_chunks:
            continue

        week_ev = pd.concat(ev_chunks, ignore_index=True)
        week_default_temp = float(np.median(oat_samples)) if oat_samples else 15.0

        # Ensure numeric types for core telemetry signals
        for col in [
            "VehId",
            "Trip",
            "Timestamp(ms)",
            "Vehicle Speed[km/h]",
            "HV Battery Current[A]",
            "HV Battery Voltage[V]",
        ]:
            week_ev[col] = pd.to_numeric(week_ev[col], errors="coerce")

        week_ev = week_ev.dropna(
            subset=["VehId", "Trip", "Timestamp(ms)", "Vehicle Speed[km/h]", "HV Battery Current[A]", "HV Battery Voltage[V]"]
        )

        for (veh_id, trip_id), grp in week_ev.groupby(["VehId", "Trip"], sort=False):
            veh_int = int(veh_id)
            trip_int = int(trip_id)
            weight_kg, is_pure_ev = ev_meta[veh_int]

            full_summary = _summarize_ev_window(
                grp=grp,
                veh_id=veh_int,
                trip_id=trip_int,
                segment_index=0,
                week_name=week_path.stem,
                weight_kg=weight_kg,
                is_pure_ev=is_pure_ev,
                default_temp_c=week_default_temp,
            )
            if full_summary is not None:
                trip_records.append(full_summary)
                segment_records.append(full_summary)

                # Export one rich pure-EV real trip as a sample recorded telemetry log
                if (
                    not sample_exported
                    and is_pure_ev == 1
                    and full_summary["distance_km"] >= 8.0
                    and len(grp) >= 200
                ):
                    grp.sort_values("Timestamp(ms)").to_csv(SAMPLE_REAL_TELEMETRY_CSV, index=False)
                    logger.info(
                        "Saved sample real EV telemetry log (%d rows, %.2f km) -> %s",
                        len(grp),
                        full_summary["distance_km"],
                        SAMPLE_REAL_TELEMETRY_CSV.name,
                    )
                    sample_exported = True

            # Also slice trips into electric-only delivery-leg segments (~2.0 km each)
            # This recovers pure-electric legs from PHEV trips where ICE only engaged elsewhere.
            if len(grp) >= 60:
                grp_sorted = grp.sort_values("Timestamp(ms)").reset_index(drop=True)
                ts = grp_sorted["Timestamp(ms)"].to_numpy(dtype=float)
                dt_s = np.diff(ts, prepend=ts[0]) / 1000.0
                dt_s = np.where((dt_s > 0.0) & (dt_s <= 10.0), dt_s, 0.0)
                cum_dist = np.cumsum(grp_sorted["Vehicle Speed[km/h]"].to_numpy(dtype=float) * (dt_s / 3600.0))
                if cum_dist[-1] >= segment_target_km * 1.4:
                    seg_ids = np.floor(cum_dist / segment_target_km).astype(int)
                    for seg_idx in np.unique(seg_ids):
                        sub = grp_sorted[seg_ids == seg_idx]
                        seg_summary = _summarize_ev_window(
                            grp=sub,
                            veh_id=veh_int,
                            trip_id=trip_int,
                            segment_index=int(seg_idx) + 1,
                            week_name=week_path.stem,
                            weight_kg=weight_kg,
                            is_pure_ev=is_pure_ev,
                            default_temp_c=week_default_temp,
                        )
                        if seg_summary is not None:
                            segment_records.append(seg_summary)

    trips_df = pd.DataFrame(trip_records)
    segments_df = pd.DataFrame(segment_records)

    if trips_df.empty or segments_df.empty:
        raise RuntimeError("No valid EV driving trips extracted from eVED files.")

    # Remove extreme statistical outliers in Wh/km while retaining genuine winter/highway variance
    q_low, q_high = segments_df["energy_intensity_wh_per_km"].quantile([0.005, 0.995])
    segments_df = segments_df[
        segments_df["energy_intensity_wh_per_km"].between(q_low, q_high)
    ].reset_index(drop=True)

    trips_df.to_csv(PROCESSED_TRIPS_CSV, index=False)
    segments_df.to_csv(PROCESSED_SEGMENTS_CSV, index=False)
    logger.info(
        "Saved %d full real EV trips -> %s and %d trip/leg training samples -> %s",
        len(trips_df),
        PROCESSED_TRIPS_CSV.name,
        len(segments_df),
        PROCESSED_SEGMENTS_CSV.name,
    )
    return trips_df, segments_df


def preprocess_soh_dataset(raw_dir: Path = SOH_RAW_DIR) -> pd.DataFrame:
    """Clean and standardize the real-world EV battery RPT SOH dataset."""
    ensure_directories()
    raw_path = raw_dir / "final_battery_health_dataset.csv"
    if not raw_path.exists():
        raise FileNotFoundError(f"Raw battery SOH dataset not found: {raw_path}")

    df = pd.read_csv(raw_path)
    df.columns = [c.strip().lower() for c in df.columns]
    df["test_date"] = pd.to_datetime(df["test_date"], errors="coerce")
    df["soh_percent"] = pd.to_numeric(df["soh_percent"], errors="coerce")
    df["capacity_ah"] = pd.to_numeric(df["capacity_ah"], errors="coerce")
    df["reference_capacity_ah"] = pd.to_numeric(df["reference_capacity_ah"], errors="coerce")
    df["rpt_number"] = pd.to_numeric(df["rpt_number"], errors="coerce").astype("Int64")

    df = df.dropna(subset=["battery_id", "soh_percent", "capacity_ah"]).copy()
    df = df[df["soh_percent"].between(40.0, 105.0)]
    df = df.sort_values(["battery_id", "test_date", "rpt_number"]).reset_index(drop=True)

    df.to_csv(PROCESSED_SOH_CSV, index=False)
    logger.info(
        "Saved %d measured SOH records across %d batteries -> %s",
        len(df),
        df["battery_id"].nunique(),
        PROCESSED_SOH_CSV.name,
    )
    return df


def process_recorded_vehicle_telemetry(
    csv_path: Path | str,
    vehicle_id_override: Optional[str] = None,
) -> TelemetrySummary:
    """Process any recorded real EV vehicle telemetry CSV (eVED or standard OBD/BMS log).

    Supports flexible column names (eVED schema or standard BMS telemetry schemas),
    calculates real net/discharge/regen kWh, Wh/km, speed/elevation stats, and
    extracts measured SOH if an SOH column is present in the telemetry file.
    """
    path = Path(csv_path)
    if not path.exists():
        raise FileNotFoundError(f"Telemetry file not found: {path}")

    df = pd.read_csv(path, low_memory=False)
    if df.empty:
        raise ValueError(f"Telemetry file is empty: {path}")

    # Normalize column lookup for eVED or generic BMS CSVs
    col_map = {c.strip().lower(): c for c in df.columns}

    def _pick(candidates: List[str]) -> Optional[str]:
        for cand in candidates:
            if cand.lower() in col_map:
                return col_map[cand.lower()]
        return None

    ts_col = _pick(["Timestamp(ms)", "timestamp_ms", "time_s", "timestamp", "time"])
    spd_col = _pick(["Vehicle Speed[km/h]", "speed_kmh", "vehicle_speed_kmh", "speed"])
    volt_col = _pick(["HV Battery Voltage[V]", "battery_voltage_v", "voltage_v", "voltage"])
    curr_col = _pick(["HV Battery Current[A]", "battery_current_a", "current_a", "current"])
    soc_col = _pick(["HV Battery SOC[%]", "soc_pct", "soc", "battery_soc"])
    soh_col = _pick(["SOH[%]", "soh_pct", "soh_percent", "battery_soh", "soh", "measured_soh_pct"])
    oat_col = _pick(["OAT[DegC]", "ambient_temp_c", "outside_temp_c", "ambient_temp"])
    elev_col = _pick(["Elevation Smoothed[m]", "Elevation Raw[m]", "elevation_m", "altitude_m"])
    veh_col = _pick(["VehId", "vehicle_id"])
    trip_col = _pick(["Trip", "trip_id"])

    if not all([ts_col, spd_col, volt_col, curr_col]):
        raise ValueError(
            "Telemetry CSV must include timestamp, vehicle speed, battery voltage, and battery current columns."
        )

    ts_vals = pd.to_numeric(df[ts_col], errors="coerce")
    df = df.loc[ts_vals.notna()].copy()
    ts_num = pd.to_numeric(df[ts_col], errors="coerce").to_numpy(dtype=float)

    # Auto-detect ms vs seconds
    is_ms = "ms" in ts_col.lower() or (len(ts_num) > 1 and np.nanmedian(np.diff(ts_num)) > 20.0)
    dt_sec = np.diff(ts_num, prepend=ts_num[0]) / (1000.0 if is_ms else 1.0)
    dt_sec = np.where((dt_sec > 0.0) & (dt_sec <= 15.0), dt_sec, 0.0)
    dt_hr = dt_sec / 3600.0

    speed_kmh = pd.to_numeric(df[spd_col], errors="coerce").fillna(0.0).clip(lower=0.0).to_numpy()
    voltage_v = pd.to_numeric(df[volt_col], errors="coerce").ffill().bfill().to_numpy()
    current_a = pd.to_numeric(df[curr_col], errors="coerce").fillna(0.0).to_numpy()

    # Determine current sign convention: if SOC drops while mean current is negative, discharge = -I*V
    soc_series = pd.to_numeric(df[soc_col], errors="coerce").dropna() if soc_col else pd.Series(dtype=float)
    start_soc = float(soc_series.iloc[0]) if len(soc_series) > 0 else 80.0
    end_soc = float(soc_series.iloc[-1]) if len(soc_series) > 0 else start_soc
    soc_delta = start_soc - end_soc

    # Convention check: eVED uses negative current for discharge
    if soc_delta > 0.2 and float(np.nanmean(current_a)) > 0:
        power_kw = (voltage_v * current_a) / 1000.0
    else:
        power_kw = -(voltage_v * current_a) / 1000.0

    step_kwh = power_kw * dt_hr
    net_kwh = float(np.sum(step_kwh))
    discharge_kwh = float(np.sum(np.clip(step_kwh, 0.0, None)))
    regen_kwh = float(np.sum(np.clip(-step_kwh, 0.0, None)))

    distance_km = float(np.sum(speed_kmh * dt_hr))
    duration_min = float(dt_sec.sum() / 60.0)
    avg_speed = (distance_km / (duration_min / 60.0)) if duration_min > 0 else 0.0
    wh_per_km = (net_kwh * 1000.0 / distance_km) if distance_km > 0 else 0.0

    if elev_col:
        elev = pd.to_numeric(df[elev_col], errors="coerce").ffill().bfill().to_numpy(dtype=float)
        delev = np.diff(elev)
        delev = np.where(np.abs(delev) <= 8.0, delev, 0.0)
        elev_gain = float(np.sum(np.clip(delev, 0.0, None)))
        elev_loss = float(np.sum(np.clip(-delev, 0.0, None)))
    else:
        elev_gain, elev_loss = 0.0, 0.0

    avg_grad = (elev_gain - elev_loss) / (distance_km * 1000.0) if distance_km > 0 else 0.0
    oat = pd.to_numeric(df[oat_col], errors="coerce").dropna() if oat_col else pd.Series(dtype=float)
    ambient_temp_c = float(oat.median()) if len(oat) > 0 else 20.0
    hvac_kw = float(_compute_hvac_kw(df).mean())

    measured_soh: Optional[float] = None
    if soh_col:
        soh_vals = pd.to_numeric(df[soh_col], errors="coerce").dropna()
        if len(soh_vals) > 0:
            measured_soh = round(float(soh_vals.iloc[-1]), 2)

    veh_id_str = (
        vehicle_id_override
        if vehicle_id_override
        else (str(int(float(df[veh_col].iloc[0]))) if veh_col else path.stem)
    )
    trip_id_str = str(int(float(df[trip_col].iloc[0]))) if trip_col else "TRIP-1"

    return TelemetrySummary(
        source_file=path.name,
        vehicle_id=veh_id_str,
        trip_id=trip_id_str,
        num_samples=int(len(df)),
        duration_min=round(duration_min, 2),
        distance_km=round(distance_km, 3),
        avg_speed_kmh=round(avg_speed, 2),
        max_speed_kmh=round(float(np.nanmax(speed_kmh)), 2),
        std_speed_kmh=round(float(np.nanstd(speed_kmh)), 2),
        stop_ratio=round(float(np.mean(speed_kmh < 2.0)), 4),
        elevation_gain_m=round(elev_gain, 2),
        elevation_loss_m=round(elev_loss, 2),
        avg_gradient=round(float(avg_grad), 6),
        ambient_temp_c=round(ambient_temp_c, 2),
        hvac_power_kw=round(hvac_kw, 3),
        start_soc_pct=round(start_soc, 2),
        end_soc_pct=round(end_soc, 2),
        soc_delta_pct=round(soc_delta, 2),
        net_energy_consumed_kwh=round(net_kwh, 4),
        discharge_energy_kwh=round(discharge_kwh, 4),
        regen_energy_kwh=round(regen_kwh, 4),
        regen_recovery_ratio=round(regen_kwh / discharge_kwh, 4) if discharge_kwh > 0 else 0.0,
        energy_intensity_wh_per_km=round(wh_per_km, 2),
        avg_battery_voltage_v=round(float(np.nanmean(voltage_v)), 2),
        peak_discharge_power_kw=round(float(np.nanmax(power_kw)), 2),
        measured_soh_pct=measured_soh,
        soh_available=measured_soh is not None,
    )


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
    preprocess_eved_datasets()
    preprocess_soh_dataset()
