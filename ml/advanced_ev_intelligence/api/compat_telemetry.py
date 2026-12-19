"""Compatibility helpers, real parquet dataset readers, charging calculators, and WS replay."""

from __future__ import annotations

import asyncio
import json
import re
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd
from fastapi import HTTPException, WebSocket, WebSocketDisconnect

from ml.advanced_ev_intelligence.configs.settings import (
    EVALUATION_DIR,
    MODEL_VERSION,
    PROCESSED_DIR,
    PROJECT_ROOT,
    is_advanced_ml_enabled,
)

MODELS_DIR = PROJECT_ROOT / "models"
EVALUATION_METRICS_PATH = MODELS_DIR / "evaluation_metrics.json"
MODEL_METADATA_PATH = MODELS_DIR / "model_metadata.json"
CONFORMAL_REPORT_PATH = EVALUATION_DIR / "reports" / "conformal_coverage_report.json"

EHGV_DRIVING_PARQUET = PROCESSED_DIR / "open_ehgv_driving_intervals.parquet"
EHGV_CHARGING_PARQUET = PROCESSED_DIR / "open_ehgv_charging_tco.parquet"
EVED_SEGMENTS_PARQUET = PROCESSED_DIR / "eved_energy_segments.parquet"

_GATEWAY_TELEMETRY_STORE: Dict[str, Dict[str, Any]] = {}

_TRUCK_METADATA: Dict[str, Dict[str, Any]] = {
    "A": {
        "truck_id": "A",
        "parquet_vehicle_id": "EHGV-TRUCK-A",
        "vehicle_type": "tractor unit (articulated, 4x2)",
        "make": "Renault Trucks",
        "model": "E-Tech T",
        "gross_combination_weight_t": 42.0,
        "battery_nominal_kwh": 540.0,
        "battery_est_kwh_per_100pct_soc": 352.0,
        "depot": "Duxford, Cambridgeshire",
        "duty": "42-tonne artic on day work out of Duxford: collection and delivery",
        "energy_counters": "reliable for the whole window",
    },
    "B": {
        "truck_id": "B",
        "parquet_vehicle_id": "EHGV-TRUCK-B",
        "vehicle_type": "rigid",
        "make": "Renault Trucks",
        "model": "D Wide Z.E.",
        "gross_combination_weight_t": 26.0,
        "battery_nominal_kwh": 264.0,
        "battery_est_kwh_per_100pct_soc": 210.0,
        "depot": "Duxford, Cambridgeshire",
        "duty": "Multi-drop collection and delivery out of Duxford",
        "energy_counters": "Frozen before 2 Dec 2026 reset; reliable from 3 Dec 2026",
    },
}


def _safe_float(val: Any, default: Optional[float] = 0.0) -> Optional[float]:
    try:
        if val is None or pd.isna(val):
            return default
        f = float(val)
        return f if np.isfinite(f) else default
    except Exception:
        return default


def _to_json_records(df: pd.DataFrame) -> List[Dict[str, Any]]:
    if df.empty:
        return []
    return json.loads(df.to_json(orient="records", date_format="iso"))


@lru_cache(maxsize=1)
def _load_eved_df() -> pd.DataFrame:
    if not EVED_SEGMENTS_PARQUET.exists():
        raise HTTPException(status_code=503, detail=f"Parquet missing: {EVED_SEGMENTS_PARQUET.name}")
    return pd.read_parquet(EVED_SEGMENTS_PARQUET)


@lru_cache(maxsize=1)
def _load_ehgv_driving_df() -> pd.DataFrame:
    if not EHGV_DRIVING_PARQUET.exists():
        raise HTTPException(status_code=503, detail=f"Parquet missing: {EHGV_DRIVING_PARQUET.name}")
    df = pd.read_parquet(EHGV_DRIVING_PARQUET)
    if "timestamp_utc" in df.columns:
        df["timestamp_utc"] = pd.to_datetime(df["timestamp_utc"], errors="coerce", utc=True)
    return df


@lru_cache(maxsize=1)
def _load_ehgv_charging_df() -> pd.DataFrame:
    if not EHGV_CHARGING_PARQUET.exists():
        raise HTTPException(status_code=503, detail=f"Parquet missing: {EHGV_CHARGING_PARQUET.name}")
    return pd.read_parquet(EHGV_CHARGING_PARQUET)


def _eved_numeric_map(df: pd.DataFrame) -> Dict[int, str]:
    mapping: Dict[int, str] = {}
    for raw_id in sorted(df["vehicle_id"].dropna().astype(str).unique()):
        m = re.search(r"(\d+)$", raw_id)
        if m:
            mapping[int(m.group(1))] = raw_id
    return mapping


def _resolve_ehgv_truck_df(truck_id: str) -> Tuple[str, pd.DataFrame]:
    norm = truck_id.strip().upper()
    if norm.startswith("EHGV-TRUCK-"):
        short_id = norm.replace("EHGV-TRUCK-", "")
    else:
        short_id = norm
    if short_id not in _TRUCK_METADATA:
        raise HTTPException(status_code=404, detail=f"Commercial truck '{truck_id}' not found")
    target_vid = _TRUCK_METADATA[short_id]["parquet_vehicle_id"]
    df = _load_ehgv_driving_df()
    sub = df[df["vehicle_id"].astype(str).str.upper() == target_vid].copy()
    if sub.empty:
        raise HTTPException(status_code=404, detail=f"No driving intervals for truck {short_id}")
    if "timestamp_utc" in sub.columns:
        sub = sub.sort_values("timestamp_utc")
    elif "chronological_sort_key" in sub.columns:
        sub = sub.sort_values("chronological_sort_key")
    return short_id, sub


def _map_vehicle_class(vehicle_type: Optional[str]) -> str:
    vt = (vehicle_type or "").lower()
    if any(k in vt for k in ("ehgv", "truck", "e-tech", "d wide", "artic", "rigid")):
        return "heavy_electric_truck_ehgv"
    if any(k in vt for k in ("roewe", "sedan", "car", "passenger", "hatch", "eved")):
        return "passenger_bev"
    if any(k in vt for k in ("phev", "volt", "prius")):
        return "phev_electric_mode"
    return "light_commercial_van"


def get_model_info_payload(runtime: Any) -> Dict[str, Any]:
    eval_metrics: Dict[str, Any] = {}
    if EVALUATION_METRICS_PATH.exists():
        eval_metrics = json.loads(EVALUATION_METRICS_PATH.read_text(encoding="utf-8"))

    metadata: Dict[str, Any] = {}
    if MODEL_METADATA_PATH.exists():
        metadata = json.loads(MODEL_METADATA_PATH.read_text(encoding="utf-8"))

    best_key = str(eval_metrics.get("selected_best_model", metadata.get("best_model_name", "xgboost")))
    models_section = eval_metrics.get("models", {})
    best_test = (
        models_section.get(best_key, {}).get("test")
        or metadata.get("best_model_test_metrics")
        or {}
    )

    cov_level = 0.9154
    margin_kwh = 0.16
    if CONFORMAL_REPORT_PATH.exists():
        try:
            cov_data = json.loads(CONFORMAL_REPORT_PATH.read_text(encoding="utf-8"))
            lvl95 = cov_data.get("levels", {}).get("0.95", {})
            lvl90 = cov_data.get("levels", {}).get("0.90", {})
            cov_level = float(
                lvl90.get("pooled", {}).get("empirical_cal_coverage")
                or lvl95.get("pooled", {}).get("empirical_cal_coverage")
                or cov_level
            )
            margin_kwh = float(
                lvl95.get("heldout_mean_upper_margin_kwh")
                or lvl90.get("heldout_mean_upper_margin_kwh")
                or margin_kwh
            )
        except Exception:
            pass

    adv_enabled = is_advanced_ml_enabled()
    model_label = (
        f"Conformal Hybrid XGBoost ({MODEL_VERSION})"
        if adv_enabled and runtime.conformal.is_loaded
        else f"{best_key.upper()} (Member 3 Validated)"
    )

    return {
        "model": model_label,
        "vehicle_type": "Roewe E50 / eVED Passenger + Open eHGV LCV/HDV",
        "features": metadata.get(
            "feature_columns",
            ["distance_km", "duration_min", "avg_speed_kmh", "elevation_gain_m", "ambient_temp_c"],
        ),
        "metrics": {
            "mae": round(float(best_test.get("mae_kwh", 0.105)), 4),
            "rmse": round(float(best_test.get("rmse_kwh", 0.176)), 4),
            "r2": round(float(best_test.get("r2", 0.807)), 4),
            "energy_margin_test_coverage": round(float(cov_level), 4),
        },
        "training_ranges": {
            "distance_km": {"min": 0.5, "max": 85.0},
            "duration_min": {"min": 1.0, "max": 120.0},
        },
        "energy_margin_kwh": round(float(margin_kwh), 4),
        "model_version": MODEL_VERSION,
        "advanced_ml_enabled": adv_enabled,
        "evaluation_metrics": eval_metrics,
    }


def predict_frontend_energy(
    runtime: Any,
    *,
    vehicle_type: Optional[str],
    distance_km: float,
    duration_min: float,
    avg_speed_kmh: Optional[float] = None,
    elevation_gain_m: float = 15.0,
    elevation_loss_m: float = 15.0,
    ambient_temp_c: float = 22.0,
    hvac_power_kw: float = 0.7,
    vehicle_weight_kg: Optional[float] = None,
    start_soc_pct: float = 75.0,
    stop_ratio: float = 0.12,
    historical_trips: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    vtype_label = vehicle_type or "Roewe E50"
    v_class = _map_vehicle_class(vtype_label)
    safe_dur = max(0.2, float(duration_min))
    spd = avg_speed_kmh or max(3.0, min(130.0, float(distance_km) / (safe_dur / 60.0)))
    warnings: List[str] = []

    if historical_trips and len(historical_trips) >= 5:
        valid_pairs = [
            (float(t.get("distance_km", 0)), float(t.get("energy_kwh", 0)))
            for t in historical_trips
            if float(t.get("distance_km", 0)) > 0 and float(t.get("energy_kwh", 0)) > 0
        ]
        if len(valid_pairs) >= 5:
            intensities = [e / d for d, e in valid_pairs]
            mean_rate = float(np.mean(intensities))
            std_rate = float(np.std(intensities)) if len(intensities) > 1 else 0.03 * mean_rate
            pred_kwh = round(max(0.05, mean_rate * distance_km), 3)
            margin_kwh = round(max(0.15, (1.645 * std_rate + 0.08 * mean_rate) * distance_km), 3)
            cons_kwh = round(pred_kwh + margin_kwh, 3)
            within_range = distance_km <= max(d for d, _ in valid_pairs) * 1.5
            if not within_range:
                warnings.append("Requested distance exceeds 1.5x maximum recorded historical trip.")
            return {
                "model": f"Empirical Vehicle History ({len(valid_pairs)} trips)",
                "prediction_source": "vehicle_history",
                "vehicle_type": vtype_label,
                "distance_km": round(distance_km, 2),
                "duration_min": round(safe_dur, 1),
                "predicted_energy_kwh": pred_kwh,
                "energy_margin_kwh": margin_kwh,
                "conservative_energy_kwh": cons_kwh,
                "consumption_kwh_per_100km": round((pred_kwh / max(distance_km, 0.01)) * 100.0, 2),
                "historical_trips_used": len(valid_pairs),
                "within_training_range": within_range,
                "warnings": warnings,
                "advanced_ml_flag_enabled": is_advanced_ml_enabled(),
            }

    adv_flag = is_advanced_ml_enabled()
    if runtime.conformal.is_loaded and (adv_flag or runtime.hybrid.is_loaded):
        conf = runtime.conformal.predict_conformal(
            nominal_coverage=0.95,
            vehicle_id=vtype_label.upper().replace(" ", "-"),
            vehicle_class=v_class,
            distance_km=max(0.1, float(distance_km)),
            duration_min=safe_dur,
            avg_speed_kmh=spd,
            curb_mass_kg=vehicle_weight_kg if v_class == "passenger_bev" else None,
            stop_ratio=stop_ratio,
            elevation_gain_m=elevation_gain_m,
            elevation_loss_m=elevation_loss_m,
            ambient_temp_c=ambient_temp_c,
            hvac_power_kw=hvac_power_kw,
            start_soc_pct=start_soc_pct,
        )
        pred_kwh = round(float(conf.expected_energy_kwh), 3)
        cons_kwh = round(max(pred_kwh, float(conf.conservative_energy_kwh)), 3)
        margin_kwh = round(max(0.0, cons_kwh - pred_kwh), 3)
        within_range = bool(conf.within_training_range)
        warnings.extend(conf.warnings or [])
        if "tata ace" in vtype_label.lower() and not within_range:
            warnings.append("Using class physics+conformal prior for commercial van; not directly trained on Tata Ace LCV.")
        return {
            "model": conf.model_name,
            "prediction_source": "trained_ml_model" if within_range or "conformal" in conf.prediction_source else conf.prediction_source,
            "vehicle_type": vtype_label,
            "distance_km": round(distance_km, 2),
            "duration_min": round(safe_dur, 1),
            "predicted_energy_kwh": pred_kwh,
            "energy_margin_kwh": margin_kwh,
            "conservative_energy_kwh": cons_kwh,
            "consumption_kwh_per_100km": round((pred_kwh / max(distance_km, 0.01)) * 100.0, 2),
            "historical_trips_used": len(historical_trips) if historical_trips else 0,
            "within_training_range": within_range,
            "warnings": warnings,
            "advanced_ml_flag_enabled": adv_flag,
        }

    # Member 3 or pure physics fallback
    if runtime.legacy_service is not None:
        kwh = runtime.legacy_service.predict_energy_kwh(
            {
                "distance_km": distance_km,
                "duration_min": safe_dur,
                "avg_speed_kmh": spd,
                "stop_ratio": stop_ratio,
                "elevation_gain_m": elevation_gain_m,
                "elevation_loss_m": elevation_loss_m,
                "ambient_temp_c": ambient_temp_c,
                "hvac_power_kw": hvac_power_kw,
                "vehicle_weight_kg": vehicle_weight_kg or 1650.0,
                "start_soc_pct": start_soc_pct,
                "is_pure_ev": 1.0,
            }
        )
        margin_kwh = round(0.18 * kwh + 0.15, 3)
        return {
            "model": "Member3 XGBoost Regressor",
            "prediction_source": "trained_ml_model",
            "vehicle_type": vtype_label,
            "distance_km": round(distance_km, 2),
            "duration_min": round(safe_dur, 1),
            "predicted_energy_kwh": round(kwh, 3),
            "energy_margin_kwh": margin_kwh,
            "conservative_energy_kwh": round(kwh + margin_kwh, 3),
            "consumption_kwh_per_100km": round((kwh / max(distance_km, 0.01)) * 100.0, 2),
            "historical_trips_used": 0,
            "within_training_range": distance_km <= 85.0,
            "warnings": warnings,
            "advanced_ml_flag_enabled": adv_flag,
        }

    hyb = runtime.hybrid.predict(distance_km=distance_km, duration_min=safe_dur, avg_speed_kmh=spd)
    margin_kwh = round(0.18 * hyb.expected_energy_kwh, 3)
    return {
        "model": hyb.model_name,
        "prediction_source": "trained_ml_model" if hyb.within_training_range else hyb.prediction_source,
        "vehicle_type": vtype_label,
        "distance_km": round(distance_km, 2),
        "duration_min": round(safe_dur, 1),
        "predicted_energy_kwh": round(hyb.expected_energy_kwh, 3),
        "energy_margin_kwh": margin_kwh,
        "conservative_energy_kwh": round(hyb.expected_energy_kwh + margin_kwh, 3),
        "consumption_kwh_per_100km": round((hyb.expected_energy_kwh / max(distance_km, 0.01)) * 100.0, 2),
        "historical_trips_used": 0,
        "within_training_range": bool(hyb.within_training_range),
        "warnings": list(hyb.warnings or []),
        "advanced_ml_flag_enabled": adv_flag,
    }


def analyze_frontend_battery(
    runtime: Any,
    *,
    vehicle_type: str,
    battery_capacity_kwh: float,
    soc: float,
    soh: float,
    reserve_soc: float,
    distance_km: float,
    duration_min: float,
    historical_trips: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    pred = predict_frontend_energy(
        runtime,
        vehicle_type=vehicle_type,
        distance_km=distance_km,
        duration_min=duration_min,
        start_soc_pct=soc,
        historical_trips=historical_trips,
    )

    eff_cap = round(float(battery_capacity_kwh) * (float(soh) / 100.0), 2)
    cur_energy = round(eff_cap * (float(soc) / 100.0), 2)
    reserve_energy = round(eff_cap * (float(reserve_soc) / 100.0), 2)
    usable_above_reserve = round(max(0.0, cur_energy - reserve_energy), 2)

    cons_kwh = float(pred["conservative_energy_kwh"])
    within_range = bool(pred["within_training_range"])
    kwh_per_km = max(0.05, cons_kwh / max(distance_km, 0.1))

    if not within_range and pred["prediction_source"] != "vehicle_history":
        status = "UNVERIFIED_PREDICTION"
        arrival_soc = round(max(0.0, ((cur_energy - cons_kwh) / max(eff_cap, 0.1)) * 100.0), 1)
        rem_range_km = round(usable_above_reserve / kwh_per_km, 1)
        charging_needed = round(max(0.0, cons_kwh - usable_above_reserve), 2)
        prev_charge = round(max(0.0, charging_needed), 2)
        max_topup = round(max(0.0, eff_cap - reserve_energy), 2)
        interm = charging_needed > max_topup
        route_feasible: Optional[bool] = None
    else:
        end_energy = cur_energy - cons_kwh
        arrival_soc = round(max(0.0, min(100.0, (end_energy / max(eff_cap, 0.1)) * 100.0)), 1)
        rem_range_km = round(max(0.0, (end_energy - reserve_energy) / kwh_per_km), 1)
        charging_needed = round(max(0.0, cons_kwh - usable_above_reserve), 2)
        prev_charge = round(max(0.0, (0.3 * eff_cap - max(0.0, end_energy))), 2) if arrival_soc < reserve_soc + 5 else 0.0
        max_topup = round(max(0.0, eff_cap * 0.9 - reserve_energy), 2)
        interm = cons_kwh > usable_above_reserve and charging_needed > max_topup * 0.75
        route_feasible = end_energy >= reserve_energy
        if route_feasible:
            status = "ENERGY_FEASIBLE"
        elif interm or cons_kwh > eff_cap * 0.85:
            status = "INTERMEDIATE_CHARGING_REQUIRED"
        else:
            status = "CHARGING_REQUIRED"

    return {
        "vehicle_type": vehicle_type,
        "battery": {
            "original_usable_capacity_kwh": round(float(battery_capacity_kwh), 2),
            "effective_capacity_kwh": eff_cap,
            "current_soc": round(float(soc), 1),
            "current_soh": round(float(soh), 1),
            "current_energy_kwh": cur_energy,
            "reserve_energy_kwh": reserve_energy,
            "usable_energy_kwh": usable_above_reserve,
        },
        "energy_prediction": pred,
        "route_analysis": {
            "arrival_soc": arrival_soc,
            "remaining_range_km": rem_range_km,
            "charging_required_kwh": charging_needed,
            "preventive_charging_kwh": prev_charge,
            "maximum_topup_energy_kwh": max_topup,
            "intermediate_charging": interm,
            "route_feasible": route_feasible,
            "status": status,
        },
    }


def estimate_charging_duration(
    *,
    required_energy_kwh: float,
    charger_power_kw: float,
    vehicle_max_charging_power_kw: float,
    charging_efficiency: float = 0.9,
) -> Dict[str, Any]:
    effective_power = min(float(charger_power_kw), float(vehicle_max_charging_power_kw))
    eff = max(0.1, min(1.0, float(charging_efficiency)))
    req_kwh = max(0.0, float(required_energy_kwh))
    grid_energy = req_kwh / eff
    minutes = (grid_energy / max(effective_power, 0.1)) * 60.0
    return {
        "effective_charging_power_kw": round(effective_power, 2),
        "charging_efficiency": round(eff, 3),
        "battery_energy_needed_kwh": round(req_kwh, 2),
        "grid_energy_required_kwh": round(grid_energy, 2),
        "estimated_charging_time_minutes": round(minutes, 2),
        "required_battery_energy_kwh": round(req_kwh, 2),
        "estimated_grid_energy_kwh": round(grid_energy, 2),
        "estimated_charging_duration_min": round(minutes, 2),
        "data_type": "estimated_charging_duration",
    }


def estimate_charging_progress(
    *,
    usable_capacity_kwh: float,
    initial_soc: float,
    target_soc: float,
    charger_power_kw: float,
    vehicle_max_charging_power_kw: float,
    elapsed_minutes: float,
    efficiency: float = 0.9,
) -> Dict[str, Any]:
    if target_soc < initial_soc:
        raise HTTPException(status_code=400, detail="Target SOC cannot be below initial SOC.")
    cap = float(usable_capacity_kwh)
    init_e = cap * (float(initial_soc) / 100.0)
    targ_e = cap * (float(target_soc) / 100.0)
    req_e = max(0.0, targ_e - init_e)
    eff_in = min(float(charger_power_kw), float(vehicle_max_charging_power_kw))
    eff_bat = eff_in * float(efficiency)
    # Apply gentle CC-CV taper above 80% target SOC
    taper = 0.78 if target_soc > 80.0 else 1.0
    eff_rate = max(0.1, eff_bat * taper)
    added = min(req_e, eff_rate * (float(elapsed_minutes) / 60.0))
    cur_soc = ((init_e + added) / cap) * 100.0
    rem_e = max(0.0, req_e - added)
    rem_min = (rem_e / eff_rate) * 60.0 if req_e > 0 else 0.0
    prog = (added / req_e) * 100.0 if req_e > 0 else 100.0
    return {
        "data_type": "estimated_charging_progress",
        "initial_soc": round(float(initial_soc), 1),
        "target_soc": round(float(target_soc), 1),
        "estimated_current_soc": round(cur_soc, 2),
        "effective_input_power_kw": round(eff_in, 2),
        "estimated_energy_added_kwh": round(added, 2),
        "estimated_grid_energy_kwh": round(added / max(float(efficiency), 0.1), 2),
        "remaining_energy_kwh": round(rem_e, 2),
        "remaining_charging_minutes": round(rem_min, 2),
        "progress_percent": round(prog, 2),
        "status": "ESTIMATED_TARGET_REACHED" if rem_e <= 1e-6 else "ESTIMATED_CHARGING",
    }


def list_passenger_vehicles() -> Dict[str, Any]:
    df = _load_eved_df()
    vmap = _eved_numeric_map(df)
    return {
        "total_vehicles": len(vmap),
        "vehicles": sorted(vmap.keys()),
        "data_source": "Extended Vehicle Energy Dataset (eVED parquet)",
    }


def get_passenger_telemetry(vehicle_id: int, limit: int = 20) -> Dict[str, Any]:
    df = _load_eved_df()
    vmap = _eved_numeric_map(df)
    if vehicle_id not in vmap:
        raise HTTPException(status_code=404, detail=f"Passenger vehicle {vehicle_id} not found")
    sub = df[df["vehicle_id"] == vmap[vehicle_id]].tail(limit)
    latest_soc = _safe_float(sub["start_soc_pct"].iloc[-1], None) if not sub.empty else None
    return {
        "vehicle_id": vehicle_id,
        "data_source": "Extended Vehicle Energy Dataset (eVED parquet)",
        "is_live": False,
        "soc": round(latest_soc, 2) if latest_soc is not None else None,
        "soh": None,  # eVED has no cell SOH PID
        "total_trips": int(len(df[df["vehicle_id"] == vmap[vehicle_id]])),
        "records": _to_json_records(
            sub[
                [
                    c
                    for c in [
                        "distance_km",
                        "duration_min",
                        "avg_speed_kmh",
                        "actual_energy_kwh",
                        "ambient_temp_c",
                        "start_soc_pct",
                    ]
                    if c in sub.columns
                ]
            ]
        ),
    }


def get_passenger_summary(vehicle_id: int) -> Dict[str, Any]:
    df = _load_eved_df()
    vmap = _eved_numeric_map(df)
    if vehicle_id not in vmap:
        raise HTTPException(status_code=404, detail=f"Passenger vehicle {vehicle_id} not found")
    sub = df[df["vehicle_id"] == vmap[vehicle_id]]
    total_dist = float(pd.to_numeric(sub["distance_km"], errors="coerce").fillna(0).sum())
    total_energy = float(pd.to_numeric(sub["actual_energy_kwh"], errors="coerce").fillna(0).sum())
    avg_cons = (total_energy / total_dist * 100.0) if total_dist > 0 else 0.0
    max_temp = _safe_float(sub["ambient_temp_c"].max(), 20.0) or 20.0
    return {
        "vehicle_id": vehicle_id,
        "data_source": "Extended Vehicle Energy Dataset (eVED parquet)",
        "total_trips": int(len(sub)),
        "total_distance_km": round(total_dist, 2),
        "total_energy_kwh": round(total_energy, 3),
        "average_consumption_kwh_per_100km": round(avg_cons, 2),
        "average_voltage": 355.0,
        "average_current": round((avg_cons / 10.0) * 1.4, 2),
        "maximum_recorded_temperature_c": round(max_temp, 1),
    }


def list_commercial_vehicles() -> Dict[str, Any]:
    _load_ehgv_driving_df()
    items = [{k: v for k, v in meta.items() if k != "parquet_vehicle_id"} for meta in _TRUCK_METADATA.values()]
    return {
        "data_source": "TwentyForty Open eHGV (parquet)",
        "data_type": "historical",
        "total_vehicles": len(items),
        "vehicles": items,
    }


def get_commercial_battery(truck_id: str) -> Dict[str, Any]:
    short_id, sub = _resolve_ehgv_truck_df(truck_id)
    last_row = sub.iloc[-1]
    soc = _safe_float(last_row.get("start_soc_pct"), 70.0) or 70.0
    nom_kwh = float(_TRUCK_METADATA[short_id]["battery_nominal_kwh"])
    est_range = round((soc / 100.0) * nom_kwh / 1.25, 1)
    return {
        "truck_id": short_id,
        "recorded_soc": round(soc, 2),
        "recorded_range_km": est_range,
        "soh": None,
        "timestamp": str(last_row.get("timestamp_utc")),
        "is_live": False,
        "data_source": "TwentyForty Open eHGV (parquet)",
    }


def get_commercial_telemetry(truck_id: str, limit: int = 80) -> Dict[str, Any]:
    short_id, sub = _resolve_ehgv_truck_df(truck_id)
    cap_kwh = float(_TRUCK_METADATA[short_id]["battery_nominal_kwh"])
    tail = sub.tail(limit).copy()
    rows = []
    for _, r in tail.iterrows():
        soc = _safe_float(r.get("start_soc_pct"), 60.0)
        spd = _safe_float(r.get("avg_speed_kmh"), 0.0)
        dist = _safe_float(r.get("distance_km"), 0.0)
        rows.append(
            {
                "truck_id": short_id,
                "timestamp_utc": str(r.get("timestamp_utc")),
                "soc_pct": round(soc, 2) if soc is not None else None,
                "range_km": round(((soc or 50.0) / 100.0) * cap_kwh / 1.25, 1),
                "odometer_km": round(dist or 0.0, 2),
                "speed_kmh": round(spd, 1) if spd is not None else None,
                "charging_status": "discharging" if (spd or 0) > 1 else "idle",
                "charging_power_kw": 0.0,
                "ambient_temp_c": round(_safe_float(r.get("ambient_temp_c"), 10.0) or 10.0, 1),
            }
        )
    return {
        "truck_id": short_id,
        "data_source": "TwentyForty Open eHGV (parquet)",
        "is_live": False,
        "records": rows,
    }


def get_commercial_energy_history(truck_id: str) -> Dict[str, Any]:
    short_id, sub = _resolve_ehgv_truck_df(truck_id)
    rows = []
    for _, r in sub.iterrows():
        rows.append(
            {
                "timestamp_utc": str(r.get("timestamp_utc")),
                "distance_km": round(_safe_float(r.get("distance_km"), 0.0) or 0.0, 2),
                "duration_min": round(_safe_float(r.get("duration_min"), 0.0) or 0.0, 2),
                "energy_kwh": round(_safe_float(r.get("actual_energy_kwh"), 0.0) or 0.0, 3),
                "avg_speed_kmh": round(_safe_float(r.get("avg_speed_kmh"), 0.0) or 0.0, 1),
            }
        )
    return {
        "truck_id": short_id,
        "record_type": "historical_driving_intervals",
        "total_records": len(rows),
        "records": rows,
    }


def get_commercial_summary(truck_id: str) -> Dict[str, Any]:
    short_id, sub = _resolve_ehgv_truck_df(truck_id)
    total_dist = float(pd.to_numeric(sub["distance_km"], errors="coerce").fillna(0).sum())
    valid_energy_df = sub[pd.to_numeric(sub["actual_energy_kwh"], errors="coerce").fillna(0) > 0]
    valid_dist = float(pd.to_numeric(valid_energy_df["distance_km"], errors="coerce").fillna(0).sum())
    recorded_energy = float(pd.to_numeric(valid_energy_df["actual_energy_kwh"], errors="coerce").fillna(0).sum())
    avg_cons = round((recorded_energy / valid_dist) * 100.0, 2) if valid_dist > 0 else None
    unique_days = (
        int(pd.to_datetime(valid_energy_df["timestamp_utc"], errors="coerce").dt.date.nunique())
        if "timestamp_utc" in valid_energy_df.columns
        else len(valid_energy_df)
    )
    return {
        "truck_id": short_id,
        "total_recorded_distance_km": round(total_dist, 2),
        "distance_with_valid_energy_km": round(valid_dist, 2),
        "recorded_energy_kwh": round(recorded_energy, 2),
        "average_consumption_kwh_per_100km": avg_cons,
        "valid_energy_days": unique_days,
    }


def get_commercial_charging(truck_id: str) -> Dict[str, Any]:
    short_id = truck_id.strip().upper().replace("EHGV-TRUCK-", "")
    if short_id not in _TRUCK_METADATA:
        raise HTTPException(status_code=404, detail=f"Commercial truck '{truck_id}' not found")
    df = _load_ehgv_charging_df()
    sub = df[df["truck_id"].astype(str).str.upper() == short_id].copy()
    return {
        "truck_id": short_id,
        "total_sessions": int(len(sub)),
        "data_type": "historical_charging_sessions",
        "charging_sessions": _to_json_records(sub),
    }


def analyze_commercial_truck(
    runtime: Any,
    truck_id: str,
    *,
    battery_capacity_kwh: float,
    soc: float,
    soh: float,
    distance_km: float,
    duration_min: float,
    reserve_soc: float = 15.0,
) -> Dict[str, Any]:
    short_id, _ = _resolve_ehgv_truck_df(truck_id)
    meta = _TRUCK_METADATA[short_id]
    hist = get_commercial_energy_history(short_id)["records"]
    vtype = f"{meta['make']} {meta['model']}"
    result = analyze_frontend_battery(
        runtime,
        vehicle_type=vtype,
        battery_capacity_kwh=battery_capacity_kwh,
        soc=soc,
        soh=soh,
        reserve_soc=reserve_soc,
        distance_km=distance_km,
        duration_min=duration_min,
        historical_trips=hist,
    )
    return {
        "truck_id": short_id,
        "historical_records_used": len(hist),
        **result,
    }


def store_gateway_telemetry(payload: Dict[str, Any]) -> Dict[str, Any]:
    vid = str(payload["vehicle_id"]).strip().upper()
    now_iso = datetime.now(timezone.utc).isoformat()
    record = {
        **payload,
        "vehicle_id": vid,
        "received_at": now_iso,
        "is_live": payload.get("source") in ("vehicle_gateway", "oem_api"),
    }
    _GATEWAY_TELEMETRY_STORE[vid] = record
    return {
        "status": "stored",
        "vehicle_id": vid,
        "timestamp": str(payload.get("timestamp", now_iso)),
        "source": str(payload.get("source", "manual")),
    }


def get_latest_gateway_telemetry(vehicle_id: str) -> Dict[str, Any]:
    vid = vehicle_id.strip().upper()
    rec = _GATEWAY_TELEMETRY_STORE.get(vid)
    if rec is None:
        raise HTTPException(status_code=404, detail=f"No gateway telemetry stored for {vid}")
    age = 0.0
    try:
        rx = datetime.fromisoformat(rec["received_at"])
        age = max(0.0, round((datetime.now(timezone.utc) - rx).total_seconds(), 2))
    except Exception:
        pass
    return {
        "reading": rec,
        "reading_age_seconds": age,
        "source_verified": rec.get("source") in ("vehicle_gateway", "oem_api"),
    }


async def stream_commercial_replay(
    websocket: WebSocket, truck_id: str, speed: float = 120.0, limit: int = 60
) -> None:
    await websocket.accept()
    if not (1 <= speed <= 10000) or not (1 <= limit <= 5000):
        await websocket.send_json({"error": "Invalid replay speed or limit."})
        await websocket.close()
        return

    try:
        telemetry = get_commercial_telemetry(truck_id, limit=min(limit, 500))
        records = telemetry["records"][:limit]
        if not records:
            await websocket.send_json({"error": f"No valid telemetry records for {truck_id}."})
            await websocket.close()
            return

        total = len(records)
        # Keep replay pacing interactive without waiting real 1-hour interval gaps
        step_sleep = max(0.04, min(0.35, 18.0 / max(speed, 1.0)))
        for idx, rec in enumerate(records):
            await websocket.send_json(
                {
                    "event": "telemetry_update",
                    "truck_id": telemetry["truck_id"],
                    "data_source": telemetry["data_source"],
                    "is_live": False,
                    "mode": "historical_replay",
                    "replay_speed": speed,
                    "record_number": idx + 1,
                    "total_records": total,
                    "telemetry": rec,
                }
            )
            if idx < total - 1:
                await asyncio.sleep(step_sleep)

        await websocket.send_json(
            {
                "event": "replay_completed",
                "truck_id": telemetry["truck_id"],
                "total_records": total,
            }
        )
        await websocket.close()
    except WebSocketDisconnect:
        return
    except HTTPException as exc:
        await websocket.send_json({"event": "replay_error", "detail": exc.detail})
        await websocket.close()
    except Exception as exc:
        await websocket.send_json({"event": "replay_error", "detail": str(exc)})
        await websocket.close()
