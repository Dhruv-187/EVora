"""Preprocess eVED and Open eHGV datasets into separate domain-tagged Parquet tables with physics baselines."""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd

from ml.advanced_ev_intelligence.configs.settings import (
    EXISTING_EVED_RAW_DIR,
    PROCESSED_DIR,
    RAW_DIR,
    ensure_adv_directories,
)
from ml.advanced_ev_intelligence.physics.physics_model import (
    estimate_segment_physics_energy,
    resolve_vehicle_spec,
)

logger = logging.getLogger(__name__)

LB_TO_KG = 0.45359237

EVED_COLS = [
    "DayNum",
    "VehId",
    "Trip",
    "Timestamp(ms)",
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
    "Intersection",
]


def _extract_eved_segment_record(
    grp: pd.DataFrame,
    week_name: str,
    veh_id: int,
    trip_id: int,
    seg_idx: int,
    curb_mass_kg: float,
    is_pure_bev: bool,
    fallback_temp_c: float,
) -> Optional[Dict[str, Any]]:
    """Convert one contiguous electric driving window into a physics-annotated record."""
    if len(grp) < 25:
        return None
    grp = grp.sort_values("Timestamp(ms)")
    ts_ms = grp["Timestamp(ms)"].to_numpy(dtype=float)
    raw_dt_s = np.diff(ts_ms, prepend=ts_ms[0]) / 1000.0

    # Reject windows with large missing logger gaps (>15s) instead of interpolating across them
    if np.nanmax(raw_dt_s) > 25.0:
        valid_dt_s = np.where((raw_dt_s > 0.0) & (raw_dt_s <= 10.0), raw_dt_s, 0.0)
        if float(np.sum(raw_dt_s > 25.0)) > 2:
            return None
    else:
        valid_dt_s = np.where((raw_dt_s > 0.0) & (raw_dt_s <= 10.0), raw_dt_s, 0.0)

    dur_s = float(np.sum(valid_dt_s))
    dur_min = dur_s / 60.0
    if dur_min < 1.5 or dur_min > 180.0:
        return None

    # Exclude PHEV segments where ICE operated (never train EV battery target on fuel-assisted segments)
    if not is_pure_bev:
        fuel = pd.to_numeric(grp["Fuel Rate[L/hr]"], errors="coerce").fillna(0.0).to_numpy()
        rpm = pd.to_numeric(grp["Engine RPM[RPM]"], errors="coerce").fillna(0.0).to_numpy()
        if float(np.mean((fuel > 0.03) | (rpm > 80.0))) > 0.01:
            return None

    spd_kmh = pd.to_numeric(grp["Vehicle Speed[km/h]"], errors="coerce").to_numpy(dtype=float)
    if np.isnan(spd_kmh).any():
        return None
    spd_mps = np.clip(spd_kmh / 3.6, 0.0, 45.0)
    dist_km = float(np.sum(spd_mps * valid_dt_s) / 1000.0)
    if dist_km < 0.8 or dist_km > 120.0:
        return None

    volt_v = pd.to_numeric(grp["HV Battery Voltage[V]"], errors="coerce").to_numpy(dtype=float)
    curr_a = pd.to_numeric(grp["HV Battery Current[A]"], errors="coerce").to_numpy(dtype=float)
    if np.isnan(volt_v).any() or np.isnan(curr_a).any():
        return None

    # Detect frozen current/voltage sensor pathology
    if float(np.nanstd(curr_a)) < 0.05:
        return None

    # eVED sign convention: negative current = battery discharge, positive = regen/charging
    power_kw = -(volt_v * curr_a) / 1000.0
    step_kwh = power_kw * (valid_dt_s / 3600.0)
    actual_kwh = float(np.sum(step_kwh))
    measured_regen_kwh = float(np.sum(np.clip(-step_kwh, 0.0, None)))

    if actual_kwh <= 0.04:
        return None
    wh_per_km = (actual_kwh * 1000.0) / dist_km
    if wh_per_km < 55.0 or wh_per_km > 560.0:
        return None

    # Kinematics: longitudinal acceleration, braking deceleration, and Positive Kinetic Energy (PKE)
    dv_mps = np.diff(spd_mps, prepend=spd_mps[0])
    safe_dt = np.where(valid_dt_s > 0.05, valid_dt_s, np.nan)
    accel_mps2 = np.clip(np.nan_to_num(dv_mps / safe_dt, nan=0.0), -6.0, 6.0)
    pos_acc = accel_mps2[accel_mps2 > 0.05]
    neg_dec = -accel_mps2[accel_mps2 < -0.05]
    pos_accel_mean = float(np.mean(pos_acc)) if len(pos_acc) > 0 else 0.35
    neg_decel_mean = float(np.mean(neg_dec)) if len(neg_dec) > 0 else 0.38

    dv2 = np.diff(spd_mps ** 2, prepend=spd_mps[0] ** 2)
    pke_per_km = float(np.sum(np.clip(dv2, 0.0, None)) / dist_km)

    # Elevation & gradient
    elev = pd.to_numeric(grp["Elevation Smoothed[m]"], errors="coerce")
    if elev.isna().all():
        elev = pd.to_numeric(grp["Elevation Raw[m]"], errors="coerce")
    elev_arr = elev.ffill().bfill().to_numpy(dtype=float)
    if np.isnan(elev_arr).all():
        delev = np.zeros_like(spd_mps)
    else:
        delev = np.diff(elev_arr, prepend=elev_arr[0])
        delev = np.where(np.abs(delev) <= 8.0, delev, 0.0)
    elev_gain = float(np.sum(np.clip(delev, 0.0, None)))
    elev_loss = float(np.sum(np.clip(-delev, 0.0, None)))

    oat = pd.to_numeric(grp["OAT[DegC]"], errors="coerce").dropna()
    ambient_temp_c = float(oat.median()) if len(oat) > 0 else fallback_temp_c

    ac_kw = pd.to_numeric(grp["Air Conditioning Power[kW]"], errors="coerce")
    ac_w = pd.to_numeric(grp["Air Conditioning Power[Watts]"], errors="coerce") / 1000.0
    heat_kw = pd.to_numeric(grp["Heater Power[Watts]"], errors="coerce").fillna(0.0) / 1000.0
    hvac_kw = float((ac_kw.combine_first(ac_w).fillna(0.0).clip(0.0, 8.0) + heat_kw.clip(0.0, 8.0)).mean())

    soc_s = pd.to_numeric(grp["HV Battery SOC[%]"], errors="coerce").dropna()
    start_soc = float(soc_s.iloc[0]) if len(soc_s) > 0 else 70.0

    inter_col = pd.to_numeric(grp["Intersection"], errors="coerce").fillna(0.0).to_numpy()
    # Count transitions onto intersection nodes
    inter_events = float(np.sum(np.diff((inter_col > 0).astype(int), prepend=0) > 0))
    intersections_per_km = inter_events / dist_km

    day_num = float(pd.to_numeric(grp["DayNum"], errors="coerce").dropna().iloc[0])
    vclass = "passenger_bev" if is_pure_bev else "phev_electric_mode"
    avg_speed_kmh = dist_km / (dur_min / 60.0)
    std_speed_kmh = float(np.std(spd_kmh))
    stop_ratio = float(np.mean(spd_kmh < 2.0))

    spec = resolve_vehicle_spec(
        vehicle_class=vclass,
        curb_mass_kg=curb_mass_kg,
        payload_kg=90.0,  # Standard driver+instrument mass assumed
    )
    phys = estimate_segment_physics_energy(
        distance_km=dist_km,
        duration_min=dur_min,
        avg_speed_kmh=avg_speed_kmh,
        spec=spec,
        std_speed_kmh=std_speed_kmh,
        elevation_gain_m=elev_gain,
        elevation_loss_m=elev_loss,
        pke_per_km=pke_per_km,
        stop_ratio=stop_ratio,
        ambient_temp_c=ambient_temp_c,
        hvac_power_kw=hvac_kw,
        start_soc_pct=start_soc,
        speed_trace_mps=spd_mps,
        dt_trace_s=valid_dt_s,
        elev_diff_trace_m=delev,
    )

    residual_kwh = actual_kwh - phys.total_physics_energy_kwh

    return {
        "dataset_source": "eved",
        "week_file": week_name,
        "chronological_sort_key": round(day_num, 6),
        "vehicle_id": f"EVED-V{veh_id}",
        "vehicle_class": vclass,
        "trip_group_id": f"{week_name}_V{veh_id}_T{trip_id}",
        "segment_index": int(seg_idx),
        "energy_measurement_type": "battery_side_vi_integrated",
        "actual_energy_kwh": round(actual_kwh, 5),
        "physics_energy_kwh": round(phys.total_physics_energy_kwh, 5),
        "residual_energy_kwh": round(residual_kwh, 5),
        "measured_regen_kwh": round(measured_regen_kwh, 5),
        "physics_regen_kwh": round(phys.regen_recovered_kwh, 5),
        "distance_km": round(dist_km, 4),
        "duration_min": round(dur_min, 3),
        "avg_speed_kmh": round(avg_speed_kmh, 3),
        "max_speed_kmh": round(float(np.max(spd_kmh)), 3),
        "std_speed_kmh": round(std_speed_kmh, 3),
        "pos_accel_mean_mps2": round(pos_accel_mean, 4),
        "neg_decel_mean_mps2": round(neg_decel_mean, 4),
        "pke_per_km": round(pke_per_km, 3),
        "stop_ratio": round(stop_ratio, 4),
        "elevation_gain_m": round(elev_gain, 3),
        "elevation_loss_m": round(elev_loss, 3),
        "avg_gradient": round(float(np.clip((elev_gain - elev_loss) / (dist_km * 1000.0), -0.20, 0.20)), 6),
        "curb_mass_kg": round(curb_mass_kg, 2),
        "payload_kg": 90.0,
        "total_mass_kg": round(spec.total_mass_kg, 2),
        "ambient_temp_c": round(ambient_temp_c, 2),
        "hvac_power_kw": round(hvac_kw, 4),
        "start_soc_pct": round(start_soc, 2),
        "intersections_per_km": round(intersections_per_km, 3),
        "is_commercial_truck": 0.0,
        "is_pure_bev": 1.0 if is_pure_bev else 0.0,
    }


def preprocess_eved_to_parquet() -> pd.DataFrame:
    """Stream-process cached eVED CSVs into data/processed/eved_energy_segments.parquet."""
    ensure_adv_directories()
    static_df = pd.read_excel(EXISTING_EVED_RAW_DIR / "VED_Static_Data_PHEV_EV.xlsx")
    static_df["VehId"] = pd.to_numeric(static_df["VehId"], errors="coerce").astype("Int64")
    static_df["curb_kg"] = pd.to_numeric(static_df["Generalized_Weight"], errors="coerce") * LB_TO_KG
    static_df["is_bev"] = static_df["EngineType"].astype(str).str.upper() == "EV"

    meta = {
        int(r["VehId"]): (float(r["curb_kg"]), bool(r["is_bev"]))
        for _, r in static_df.dropna(subset=["VehId", "curb_kg"]).iterrows()
    }
    ev_ids = set(meta.keys())

    records: List[Dict[str, Any]] = []
    for wf in sorted(EXISTING_EVED_RAW_DIR.glob("eVED_*_week.csv")):
        logger.info("Preprocessing eVED week: %s", wf.name)
        chunks = []
        temps = []
        for ch in pd.read_csv(wf, usecols=lambda c: c in EVED_COLS, chunksize=200_000, low_memory=False):
            t_s = pd.to_numeric(ch["OAT[DegC]"], errors="coerce").dropna()
            if len(t_s) > 0:
                temps.append(float(t_s.median()))
            ch["VehId"] = pd.to_numeric(ch["VehId"], errors="coerce")
            sub = ch[ch["VehId"].isin(ev_ids)].copy()
            if len(sub) > 0:
                chunks.append(sub)

        if not chunks:
            continue
        df_w = pd.concat(chunks, ignore_index=True)
        fb_temp = float(np.median(temps)) if temps else 14.0

        for col in ["VehId", "Trip", "Timestamp(ms)", "Vehicle Speed[km/h]", "HV Battery Current[A]", "HV Battery Voltage[V]"]:
            df_w[col] = pd.to_numeric(df_w[col], errors="coerce")
        df_w = df_w.dropna(subset=["VehId", "Trip", "Timestamp(ms)", "Vehicle Speed[km/h]", "HV Battery Current[A]", "HV Battery Voltage[V]"])

        for (vid, tid), grp in df_w.groupby(["VehId", "Trip"], sort=False):
            v_int, t_int = int(vid), int(tid)
            curb_kg, is_bev = meta[v_int]

            # Slice into ~2.2 km non-overlapping segments (avoiding duplicate full+sub segment overlap!)
            grp_s = grp.sort_values("Timestamp(ms)").reset_index(drop=True)
            ts = grp_s["Timestamp(ms)"].to_numpy(dtype=float)
            dt = np.diff(ts, prepend=ts[0]) / 1000.0
            dt = np.where((dt > 0.0) & (dt <= 10.0), dt, 0.0)
            cum_km = np.cumsum((grp_s["Vehicle Speed[km/h]"].to_numpy(dtype=float) / 3.6) * dt) / 1000.0
            if len(cum_km) == 0 or cum_km[-1] < 0.8:
                continue

            if cum_km[-1] < 3.2:
                rec = _extract_eved_segment_record(grp_s, wf.stem, v_int, t_int, 0, curb_kg, is_bev, fb_temp)
                if rec is not None:
                    records.append(rec)
            else:
                seg_ids = np.floor(cum_km / 2.2).astype(int)
                for s_id in np.unique(seg_ids):
                    sub_g = grp_s[seg_ids == s_id]
                    rec = _extract_eved_segment_record(sub_g, wf.stem, v_int, t_int, int(s_id), curb_kg, is_bev, fb_temp)
                    if rec is not None:
                        records.append(rec)

    out_df = pd.DataFrame(records).sort_values(["chronological_sort_key", "trip_group_id", "segment_index"]).reset_index(drop=True)
    out_path = PROCESSED_DIR / "eved_energy_segments.parquet"
    out_df.to_parquet(out_path, index=False)
    logger.info("Saved %d clean non-overlapping eVED segments -> %s", len(out_df), out_path.name)
    return out_df


def preprocess_open_ehgv_to_parquet() -> Tuple[pd.DataFrame, pd.DataFrame]:
    """Process Open eHGV commercial truck tables enforcing all mandatory Section 02 QA rules."""
    ensure_adv_directories()
    ehgv_root = RAW_DIR / "open_ehgv" / "extracted"
    parquet_map = {p.name: p for p in ehgv_root.rglob("*.parquet")}
    if "energy_counters.parquet" not in parquet_map:
        raise FileNotFoundError(f"Open eHGV Parquet tables not found under {ehgv_root}")

    counters = pd.read_parquet(parquet_map["energy_counters.parquet"])
    status = pd.read_parquet(parquet_map["vehicle_status.parquet"])
    positions = pd.read_parquet(parquet_map["positions.parquet"])
    daily = pd.read_parquet(parquet_map["daily_summary.parquet"])
    charger_sess = pd.read_parquet(parquet_map["charger_sessions.parquet"])
    charging_sess = pd.read_parquet(parquet_map["charging_sessions.parquet"])
    tariff = pd.read_parquet(parquet_map["tariff.parquet"])

    # Mandatory Rule 1: Deduplicate vehicle_status and positions on (truck_id, timestamp_utc)
    status["timestamp_utc"] = pd.to_datetime(status["timestamp_utc"], utc=True)
    positions["timestamp_utc"] = pd.to_datetime(positions["timestamp_utc"], utc=True)
    counters["timestamp_utc"] = pd.to_datetime(counters["timestamp_utc"], utc=True)

    status = status.sort_values(["truck_id", "timestamp_utc"]).drop_duplicates(
        subset=["truck_id", "timestamp_utc"], keep="first"
    )
    positions = positions.sort_values(["truck_id", "timestamp_utc"]).drop_duplicates(
        subset=["truck_id", "timestamp_utc"], keep="first"
    )

    # Mandatory Rule 2: Use ONLY verified energy_counters rows (counter_reliable == True)
    # Excludes corrupted/frozen Truck B counters prior to Dec 3 reset!
    verified_counters = counters[counters["counter_reliable"] == True].copy()  # noqa: E712
    verified_counters = verified_counters.sort_values(["truck_id", "timestamp_utc"]).drop_duplicates(
        subset=["truck_id", "timestamp_utc"], keep="first"
    )

    # Map daily TMS payload weight where available
    daily_payload: Dict[Tuple[str, str], float] = {}
    for _, dr in daily.iterrows():
        d_key = (str(dr["truck_id"]), str(dr["date"])[:10])
        w_kg = pd.to_numeric(dr.get("tms_max_weight_kg"), errors="coerce")
        if pd.notna(w_kg) and float(w_kg) > 0:
            daily_payload[d_key] = float(w_kg)

    driving_records: List[Dict[str, Any]] = []

    for truck_id, grp in verified_counters.groupby("truck_id"):
        grp = grp.sort_values("timestamp_utc").reset_index(drop=True)
        st_truck = status[status["truck_id"] == truck_id]
        pos_truck = positions[positions["truck_id"] == truck_id]

        # Truck A: Renault E-Tech T 4x2 tractor (~10,800 kg tractor + ~7,500 kg semi-trailer tare when coupled)
        # Truck B: Renault D Wide Z.E. rigid (~10,500 kg rigid curb weight)
        base_curb_kg = 11200.0 if str(truck_id) == "A" else 10500.0

        for k in range(1, len(grp)):
            prev_r = grp.iloc[k - 1]
            curr_r = grp.iloc[k]

            t0 = prev_r["timestamp_utc"]
            t1 = curr_r["timestamp_utc"]
            dur_min = (t1 - t0).total_seconds() / 60.0
            if dur_min < 3.0 or dur_min > 360.0:
                continue

            # Mandatory Rule 3: Use odometer_km for distance (never blurred H3 GPS distance!)
            d_odo_km = float(curr_r["odometer_km"] - prev_r["odometer_km"])
            if np.isnan(d_odo_km) or d_odo_km < 2.0 or d_odo_km > 350.0:
                continue

            # Mandatory Rule 4: Separate driving from charging phases (skip intervals with AC/DC charge gain)
            dc_gain = float((curr_r.get("charged_dc_kwh") or 0.0) - (prev_r.get("charged_dc_kwh") or 0.0))
            ac_gain = float((curr_r.get("charged_ac_kwh") or 0.0) - (prev_r.get("charged_ac_kwh") or 0.0))
            if dc_gain > 0.5 or ac_gain > 0.5:
                continue

            # Mandatory Rule 5: Battery-side energy counter difference; reject frozen/zero counters
            e_used_kwh = float(curr_r["energy_used_kwh"] - prev_r["energy_used_kwh"])
            if np.isnan(e_used_kwh) or e_used_kwh <= 0.5:
                continue

            wh_per_km = (e_used_kwh * 1000.0) / d_odo_km
            if wh_per_km < 450.0 or wh_per_km > 3200.0:
                continue

            regen_diff = pd.to_numeric(curr_r.get("regen_kwh"), errors="coerce") - pd.to_numeric(
                prev_r.get("regen_kwh"), errors="coerce"
            )
            measured_regen_kwh = max(0.0, float(regen_diff)) if pd.notna(regen_diff) else 0.0

            aux_hv = float((curr_r.get("aux_hv_kwh") or 0.0) - (prev_r.get("aux_hv_kwh") or 0.0))
            bat_heat = float((curr_r.get("battery_heating_kwh") or 0.0) - (prev_r.get("battery_heating_kwh") or 0.0))
            aux_total_kwh = max(0.0, aux_hv + bat_heat)
            aux_kw_obs = aux_total_kwh / (dur_min / 60.0)

            # Slice status & exact_on_road positions inside [t0, t1]
            st_win = st_truck[(st_truck["timestamp_utc"] >= t0) & (st_truck["timestamp_utc"] <= t1)]
            pos_win = pos_truck[(pos_truck["timestamp_utc"] >= t0) & (pos_truck["timestamp_utc"] <= t1)]

            # Estimate active driving time from moving positions if window includes brief stops
            spd_vals = pd.to_numeric(pos_win["speed_kmh"], errors="coerce").dropna().to_numpy(dtype=float)
            avg_spd = d_odo_km / (dur_min / 60.0)
            if avg_spd < 6.0 or avg_spd > 105.0:
                continue
            max_spd = float(np.max(spd_vals)) if len(spd_vals) > 0 else min(90.0, avg_spd * 1.35)
            std_spd = float(np.std(spd_vals)) if len(spd_vals) > 1 else avg_spd * 0.28
            stop_ratio = float(np.mean(spd_vals < 2.0)) if len(spd_vals) > 2 else 0.12

            # Respect location_precision: only compute elevation diffs from exact_on_road points!
            exact_pos = pos_win[pos_win["location_precision"] == "exact_on_road"]
            alt_vals = pd.to_numeric(exact_pos["altitude_m"], errors="coerce").dropna().to_numpy(dtype=float)
            if len(alt_vals) >= 3:
                d_alt = np.diff(alt_vals)
                d_alt = np.where(np.abs(d_alt) <= 25.0, d_alt, 0.0)
                elev_gain = float(np.sum(np.clip(d_alt, 0.0, None)))
                elev_loss = float(np.sum(np.clip(-d_alt, 0.0, None)))
            else:
                elev_gain, elev_loss = 0.0, 0.0

            # Payload & tractor-trailer mass from axle sensors or daily TMS weight
            date_str = t1.strftime("%Y-%m-%d")
            ax_front = pd.to_numeric(st_win["axle_front_kg"], errors="coerce").dropna()
            ax_rear = pd.to_numeric(st_win["axle_rear_kg"], errors="coerce").dropna()
            tr_wt = pd.to_numeric(st_win["trailer_weight_kg"], errors="coerce").dropna()

            if len(tr_wt) > 0 and float(tr_wt.median()) > 1000.0:
                payload_kg = float(tr_wt.median())
                curb_kg = base_curb_kg
            elif len(ax_rear) > 0 and float(ax_rear.median()) > 5500.0:
                # Trailer coupled on Truck A: tractor (~10.8t) + semi-trailer tare (~7.2t) + TMS cargo
                tms_w = daily_payload.get((str(truck_id), date_str), 8500.0)
                curb_kg = 18000.0
                payload_kg = tms_w
            else:
                curb_kg = base_curb_kg
                payload_kg = daily_payload.get((str(truck_id), date_str), 3500.0)

            oat_s = pd.to_numeric(st_win["ambient_temp_c"], errors="coerce").dropna()
            ambient_temp_c = float(oat_s.median()) if len(oat_s) > 0 else 7.0  # Late Nov UK climate

            soc_s = pd.to_numeric(st_win["soc_pct"], errors="coerce").dropna()
            start_soc = float(soc_s.iloc[0]) if len(soc_s) > 0 else 75.0

            nom_kwh = 540.0 if str(truck_id) == "A" else 265.0
            spec = resolve_vehicle_spec(
                vehicle_class="heavy_electric_truck_ehgv",
                curb_mass_kg=curb_kg,
                payload_kg=payload_kg,
                nominal_battery_kwh=nom_kwh,
            )
            phys = estimate_segment_physics_energy(
                distance_km=d_odo_km,
                duration_min=dur_min,
                avg_speed_kmh=avg_spd,
                spec=spec,
                std_speed_kmh=std_spd,
                elevation_gain_m=elev_gain,
                elevation_loss_m=elev_loss,
                stop_ratio=stop_ratio,
                ambient_temp_c=ambient_temp_c,
                hvac_power_kw=aux_kw_obs,
                start_soc_pct=start_soc,
            )
            res_kwh = e_used_kwh - phys.total_physics_energy_kwh

            driving_records.append(
                {
                    "dataset_source": "open_ehgv",
                    "week_file": f"ehgv_{date_str}",
                    "chronological_sort_key": float(t1.timestamp()),
                    "timestamp_utc": t1.isoformat(),
                    "vehicle_id": f"EHGV-TRUCK-{truck_id}",
                    "vehicle_class": "heavy_electric_truck_ehgv",
                    "trip_group_id": f"EHGV_{truck_id}_{date_str}_{k}",
                    "segment_index": 0,
                    "energy_measurement_type": "verified_vehicle_energy_counter",
                    "actual_energy_kwh": round(e_used_kwh, 4),
                    "physics_energy_kwh": round(phys.total_physics_energy_kwh, 4),
                    "residual_energy_kwh": round(res_kwh, 4),
                    "measured_regen_kwh": round(measured_regen_kwh, 4),
                    "physics_regen_kwh": round(phys.regen_recovered_kwh, 4),
                    "distance_km": round(d_odo_km, 3),
                    "duration_min": round(dur_min, 2),
                    "avg_speed_kmh": round(avg_spd, 3),
                    "max_speed_kmh": round(max_spd, 3),
                    "std_speed_kmh": round(std_spd, 3),
                    "pos_accel_mean_mps2": 0.32,
                    "neg_decel_mean_mps2": 0.35,
                    "pke_per_km": round((0.4 + 2.4 * stop_ratio) * ((0.8 * (avg_spd / 3.6)) ** 2), 3),
                    "stop_ratio": round(stop_ratio, 4),
                    "elevation_gain_m": round(elev_gain, 2),
                    "elevation_loss_m": round(elev_loss, 2),
                    "avg_gradient": round(float(np.clip((elev_gain - elev_loss) / (d_odo_km * 1000.0), -0.15, 0.15)), 6),
                    "curb_mass_kg": round(curb_kg, 1),
                    "payload_kg": round(payload_kg, 1),
                    "total_mass_kg": round(spec.total_mass_kg, 1),
                    "ambient_temp_c": round(ambient_temp_c, 2),
                    "hvac_power_kw": round(aux_kw_obs, 3),
                    "start_soc_pct": round(start_soc, 2),
                    "intersections_per_km": 0.25,
                    "is_commercial_truck": 1.0,
                    "is_pure_bev": 1.0,
                }
            )

    ehgv_drive_df = pd.DataFrame(driving_records).sort_values("chronological_sort_key").reset_index(drop=True)
    drive_path = PROCESSED_DIR / "open_ehgv_driving_intervals.parquet"
    ehgv_drive_df.to_parquet(drive_path, index=False)

    # Also save reconciled Charger-Side vs Truck Battery-Side charging & tariff table for TCO validation!
    ch_merged = charger_sess.copy()
    ch_merged["tariff_source"] = "Voltempo_Duxford_30min_Intervals"
    if not tariff.empty:
        rates = dict(zip(tariff["band"].astype(str), pd.to_numeric(tariff["charger_configured_p_per_kwh"], errors="coerce") / 100.0))
        ch_merged["night_rate_gbp_per_kwh"] = rates.get("night", 0.17)
        ch_merged["day_rate_gbp_per_kwh"] = rates.get("day", 0.24)

    # Attach matched vehicle-side energy_received_kwh where 1-to-1 match exists to measure real charger efficiency!
    veh_energy_map = dict(zip(charging_sess["session_id"].astype(str), pd.to_numeric(charging_sess["energy_received_kwh"], errors="coerce")))
    ch_merged["matched_truck_battery_received_kwh"] = ch_merged["matched_vehicle_sessions"].astype(str).map(veh_energy_map)
    ch_merged["observed_charging_efficiency"] = (
        ch_merged["matched_truck_battery_received_kwh"] / pd.to_numeric(ch_merged["energy_delivered_kwh"], errors="coerce")
    ).where(pd.to_numeric(ch_merged["energy_delivered_kwh"], errors="coerce") > 10.0)

    tco_charge_path = PROCESSED_DIR / "open_ehgv_charging_tco.parquet"
    ch_merged.to_parquet(tco_charge_path, index=False)

    logger.info(
        "Saved %d verified Open eHGV driving intervals -> %s and %d depot charger sessions -> %s",
        len(ehgv_drive_df),
        drive_path.name,
        len(ch_merged),
        tco_charge_path.name,
    )
    return ehgv_drive_df, ch_merged


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
    preprocess_eved_to_parquet()
    preprocess_open_ehgv_to_parquet()
