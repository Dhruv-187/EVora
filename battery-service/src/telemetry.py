
from pathlib import Path
import pandas as pd

BASE_DIR = Path(__file__).resolve().parents[1]

DATA_PATH = BASE_DIR / "datasets/raw/ev_trips.csv"

TELEMETRY_COLUMNS = [
    "vehicle_id",
    "energy_kwh",
    "distance_km",
    "duration_min",
    "current_a",
    "voltage_v",
    "max_temp_c",
    "min_temp_c",
]

if DATA_PATH.exists():
    df = pd.read_csv(DATA_PATH)
    df = df.rename(columns={
        "Vehicle ID": "vehicle_id",
        "Trip Energy Consumption": "energy_kwh",
        "Trip Distance": "distance_km",
        "Trip Time Length": "duration_min",
        "Current": "current_a",
        "Total Voltage": "voltage_v",
        "Maximum Cell Temperature of Battery": "max_temp_c",
        "Minimum Cell Temperature of Battery": "min_temp_c"
    })
else:
    df = pd.DataFrame(columns=TELEMETRY_COLUMNS)


def get_vehicles():

    return sorted(
        int(vehicle_id)
        for vehicle_id in df["vehicle_id"].unique()
    )


def get_vehicle_telemetry(vehicle_id, limit=20):

    vehicle_data = df[
        df["vehicle_id"] == vehicle_id
    ].copy()

    if vehicle_data.empty:
        return None

    columns = [
        "vehicle_id",
        "energy_kwh",
        "distance_km",
        "duration_min",
        "voltage_v",
        "current_a",
        "max_temp_c",
        "min_temp_c"
    ]

    records = vehicle_data[columns].head(limit)

    return {
        "vehicle_id": vehicle_id,
        "data_source": "real_historical_dataset",
        "is_live": False,
        "soc": None,
        "soh": None,
        "total_trips": len(vehicle_data),
        "records": records.to_dict(orient="records")
    }


def get_vehicle_summary(vehicle_id):

    vehicle_data = df[
        df["vehicle_id"] == vehicle_id
    ]

    if vehicle_data.empty:
        return None

    total_distance = vehicle_data["distance_km"].sum()
    total_energy = vehicle_data["energy_kwh"].sum()

    return {
        "vehicle_id": vehicle_id,
        "data_source": "real_historical_dataset",
        "total_trips": len(vehicle_data),

        "total_distance_km": round(
            float(total_distance), 2
        ),

        "total_energy_kwh": round(
            float(total_energy), 2
        ),

        "average_consumption_kwh_per_100km": round(
            float(total_energy / total_distance * 100), 2
        ),

        "average_voltage": round(
            float(vehicle_data["voltage_v"].mean()), 2
        ),

        "average_current": round(
            float(vehicle_data["current_a"].mean()), 2
        ),

        "maximum_recorded_temperature_c": round(
            float(vehicle_data["max_temp_c"].max()), 2
        )
    }
