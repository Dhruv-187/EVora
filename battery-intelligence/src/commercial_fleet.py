
from pathlib import Path

import pandas as pd
import numpy as np
import json

from fastapi import APIRouter, HTTPException, Query

from src.predict import predict_energy


BASE_DIR = Path(__file__).resolve().parents[1]

DATA_DIR = BASE_DIR / "datasets/raw/ehgv"

router = APIRouter(
    prefix="/commercial",
    tags=["Commercial Fleet"]
)


def load_dataset(filename):

    path = DATA_DIR / filename

    if not path.exists():
        raise HTTPException(
            status_code=503,
            detail=f"Dataset missing: {filename}"
        )

    return pd.read_csv(path)


def to_records(df):

    return json.loads(
        df.to_json(
            orient="records",
            date_format="iso"
        )
    )


def filter_truck(df, truck_id):

    truck_id = truck_id.strip().upper()

    result = df[
        df["truck_id"].astype(str).str.upper()
        == truck_id
    ].copy()

    if result.empty:
        raise HTTPException(
            status_code=404,
            detail="Truck not found"
        )

    return result


# Registered commercial vehicles

@router.get("/vehicles")
def commercial_vehicles():

    df = load_dataset("vehicles.csv")

    return {
        "data_source": "TwentyForty Open eHGV",
        "data_type": "historical",
        "total_vehicles": len(df),
        "vehicles": to_records(df)
    }


# Historical battery telemetry

@router.get("/{truck_id}/telemetry")
def commercial_telemetry(
    truck_id: str,
    limit: int = Query(default=100, ge=1, le=1000)
):

    df = load_dataset("vehicle_status.csv")

    df = filter_truck(df, truck_id)

    df["timestamp_utc"] = pd.to_datetime(
        df["timestamp_utc"],
        errors="coerce",
        utc=True
    )

    df = (
        df.dropna(subset=["timestamp_utc"])
        .sort_values("timestamp_utc")
        .drop_duplicates(subset=["timestamp_utc"])
    )

    columns = [
        "truck_id",
        "timestamp_utc",
        "soc_pct",
        "range_km",
        "odometer_km",
        "speed_kmh",
        "charging_status",
        "charging_power_kw",
        "ambient_temp_c"
    ]

    available_columns = [
        col for col in columns
        if col in df.columns
    ]

    records = df[available_columns].tail(limit)

    return {
        "truck_id": truck_id.upper(),
        "data_source": "TwentyForty Open eHGV",
        "is_live": False,
        "records": to_records(records)
    }


# Latest recorded SOC

@router.get("/{truck_id}/battery")
def commercial_battery(truck_id: str):

    df = load_dataset("vehicle_status.csv")

    df = filter_truck(df, truck_id)

    df["timestamp_utc"] = pd.to_datetime(
        df["timestamp_utc"],
        errors="coerce",
        utc=True
    )

    df["soc_pct"] = pd.to_numeric(
        df["soc_pct"],
        errors="coerce"
    )

    df = df.dropna(
        subset=["timestamp_utc", "soc_pct"]
    )

    df = df[df["soc_pct"].between(0, 100)]

    if df.empty:
        raise HTTPException(
            status_code=404,
            detail="No valid recorded SOC available"
        )

    df = df.sort_values("timestamp_utc")

    latest = df.iloc[-1]

    range_value = latest.get("range_km")

    return {
        "truck_id": truck_id.upper(),

        "recorded_soc": float(latest["soc_pct"]),

        "recorded_range_km": (
            float(range_value)
            if pd.notna(range_value)
            else None
        ),

        "soh": None,

        "timestamp": latest["timestamp_utc"].isoformat(),

        "is_live": False,

        "data_source": "historical_vehicle_telemetry"
    }


# Construct historical operating intervals

def get_energy_history(truck_id):

    df = load_dataset("energy_counters.csv")

    df = filter_truck(df, truck_id)

    df["timestamp_utc"] = pd.to_datetime(
        df["timestamp_utc"],
        errors="coerce",
        utc=True
    )

    df["odometer_km"] = pd.to_numeric(
        df["odometer_km"],
        errors="coerce"
    )

    df["energy_used_kwh"] = pd.to_numeric(
        df["energy_used_kwh"],
        errors="coerce"
    )

    df = (
        df.dropna(subset=["timestamp_utc"])
        .sort_values("timestamp_utc")
        .drop_duplicates(subset=["timestamp_utc"])
        .reset_index(drop=True)
    )

    reliable = (
        df["counter_reliable"]
        .astype(str)
        .str.lower()
        .isin(["true", "1", "1.0"])
    )

    reliable_interval = (
        reliable &
        reliable.shift(1, fill_value=False)
    )

    df["distance_km"] = (
        df["odometer_km"].diff()
    )

    df["energy_kwh"] = (
        df["energy_used_kwh"].diff()
    )

    df["duration_min"] = (
        df["timestamp_utc"].diff()
        .dt.total_seconds() / 60
    )

    df["avg_speed_kmh"] = (
        60 * df["distance_km"] /
        df["duration_min"]
    )

    df = df[reliable_interval]

    df = df[
        (df["distance_km"] >= 5) &
        (df["energy_kwh"] > 0) &
        (df["duration_min"] > 0) &
        (df["duration_min"] <= 180) &
        (df["avg_speed_kmh"].between(1, 130))
    ]

    df = df.replace(
        [np.inf, -np.inf], np.nan
    )

    df = df.dropna(
        subset=[
            "distance_km",
            "energy_kwh",
            "duration_min"
        ]
    )

    return df


# Vehicle-specific energy history

@router.get("/{truck_id}/energy-history")
def commercial_energy_history(truck_id: str):

    df = get_energy_history(truck_id)

    columns = [
        "timestamp_utc",
        "distance_km",
        "duration_min",
        "energy_kwh",
        "avg_speed_kmh"
    ]

    return {
        "truck_id": truck_id.upper(),

        "record_type": "operating_intervals",

        "total_records": len(df),

        "records": to_records(df[columns])
    }


# Daily operational summary

@router.get("/{truck_id}/summary")
def commercial_summary(truck_id: str):

    df = load_dataset("daily_summary.csv")

    df = filter_truck(df, truck_id)

    df["distance_km"] = pd.to_numeric(
        df["distance_km"],
        errors="coerce"
    )

    df["energy_used_kwh"] = pd.to_numeric(
        df["energy_used_kwh"],
        errors="coerce"
    )

    valid = df[
        df["distance_km"].notna() &
        df["energy_used_kwh"].notna() &
        (df["distance_km"] > 0) &
        (df["energy_used_kwh"] > 0)
    ]

    total_distance = float(
        df["distance_km"].sum()
    )

    valid_distance = float(
        valid["distance_km"].sum()
    )

    measured_energy = float(
        valid["energy_used_kwh"].sum()
    )

    consumption_rate = (
        measured_energy / valid_distance * 100
        if valid_distance > 0
        else None
    )

    return {
        "truck_id": truck_id.upper(),

        "total_recorded_distance_km":
            round(total_distance, 2),

        "distance_with_valid_energy_km":
            round(valid_distance, 2),

        "recorded_energy_kwh":
            round(measured_energy, 2),

        "average_consumption_kwh_per_100km": (
            round(consumption_rate, 2)
            if consumption_rate is not None
            else None
        ),

        "valid_energy_days": len(valid)
    }


# Historical charging sessions

@router.get("/{truck_id}/charging")
def commercial_charging(truck_id: str):

    df = load_dataset("charging_sessions.csv")

    df = filter_truck(df, truck_id)

    return {
        "truck_id": truck_id.upper(),
        "total_sessions": len(df),
        "data_type": "historical",
        "charging_sessions": to_records(df)
    }


# Predict energy for a commercial truck

@router.get("/{truck_id}/predict")
def commercial_prediction(
    truck_id: str,
    distance_km: float = Query(gt=0),
    duration_min: float = Query(gt=0)
):

    df = get_energy_history(truck_id)

    history = df[[
        "distance_km",
        "duration_min",
        "energy_kwh"
    ]].to_dict(orient="records")

    vehicles = load_dataset("vehicles.csv")

    vehicle = filter_truck(
        vehicles,
        truck_id
    ).iloc[0]

    vehicle_type = (
        f"{vehicle['make']} {vehicle['model']}"
    )

    try:

        prediction = predict_energy(
            distance_km,
            duration_min,
            vehicle_type,
            history
        )

        return {
            "truck_id": truck_id.upper(),
            "reference_data": "historical_operating_intervals",
            **prediction
        }

    except ValueError as error:

        raise HTTPException(
            status_code=400,
            detail=str(error)
        )
