
from pathlib import Path
import math
import joblib
import pandas as pd
import numpy as np


BASE_DIR = Path(__file__).resolve().parents[1]

MODEL_PATH = BASE_DIR / "models/energy_model.pkl"

bundle = joblib.load(MODEL_PATH)

model = bundle["model"]
features = bundle["features"]


def predict_from_vehicle_history(
    distance_km,
    duration_min,
    vehicle_type,
    historical_trips
):

    if len(historical_trips) < 5:
        raise ValueError(
            "At least five real historical trips are required."
        )

    history = pd.DataFrame(historical_trips)

    required = [
        "distance_km",
        "duration_min",
        "energy_kwh"
    ]

    if not all(column in history.columns for column in required):
        raise ValueError("Missing historical trip columns.")

    history = history[required].apply(
        pd.to_numeric,
        errors="coerce"
    )

    history = history.replace(
        [np.inf, -np.inf], np.nan
    ).dropna()

    history = history[
        (history["distance_km"] > 0) &
        (history["duration_min"] > 0) &
        (history["energy_kwh"] > 0)
    ]

    if len(history) < 5:
        raise ValueError(
            "Insufficient valid historical trips."
        )

    history["consumption_rate"] = (
        history["energy_kwh"] /
        history["distance_km"]
    )

    history["average_speed"] = (
        60 * history["distance_km"] /
        history["duration_min"]
    )

    average_rate = (
        history["energy_kwh"].sum() /
        history["distance_km"].sum()
    )

    conservative_rate = max(
        average_rate,
        history["consumption_rate"].quantile(0.95)
    )

    predicted_energy = float(
        average_rate * distance_km
    )

    conservative_energy = float(
        conservative_rate * distance_km
    )

    route_speed = (
        60 * distance_km / duration_min
    )

    warnings = []

    if not (
        history["distance_km"].min()
        <= distance_km
        <= history["distance_km"].max()
    ):
        warnings.append(
            "Route distance outside vehicle history."
        )

    if not (
        history["average_speed"].min()
        <= route_speed
        <= history["average_speed"].max()
    ):
        warnings.append(
            "Average speed outside vehicle history."
        )

    return {
        "model": "Vehicle Historical Energy Estimator",
        "prediction_source": "vehicle_history",
        "vehicle_type": vehicle_type,

        "distance_km": distance_km,
        "duration_min": duration_min,

        "predicted_energy_kwh": round(
            predicted_energy, 4
        ),

        "conservative_energy_kwh": round(
            conservative_energy, 4
        ),

        "energy_margin_kwh": round(
            conservative_energy - predicted_energy, 4
        ),

        "consumption_kwh_per_100km": round(
            float(average_rate * 100), 4
        ),

        "historical_trips_used": len(history),

        "within_training_range": len(warnings) == 0,

        "warnings": warnings
    }


def predict_energy(
    distance_km,
    duration_min,
    vehicle_type,
    historical_trips=None
):

    if not all(
        math.isfinite(value)
        for value in [distance_km, duration_min]
    ):
        raise ValueError(
            "Inputs must be finite numbers."
        )

    if distance_km <= 0 or duration_min <= 0:
        raise ValueError(
            "Distance and duration must be positive."
        )

    # Vehicle-specific historical prediction

    if historical_trips is not None:
        return predict_from_vehicle_history(
            distance_km,
            duration_min,
            vehicle_type,
            historical_trips
        )

    # Check ML vehicle compatibility

    if vehicle_type.strip().lower() != (
        bundle["vehicle_type"].lower()
    ):
        raise ValueError(
            "Provide real historical trips for this vehicle type."
        )

    input_data = pd.DataFrame([{
        "distance_km": distance_km,
        "duration_min": duration_min
    }])[features]

    predicted_energy = max(
        0.0,
        float(model.predict(input_data)[0])
    )

    energy_margin = bundle["energy_margin_kwh"]

    conservative_energy = (
        predicted_energy + energy_margin
    )

    consumption_rate = (
        predicted_energy / distance_km
    ) * 100

    warnings = []

    for feature in features:

        limits = bundle["training_ranges"][feature]

        value = float(
            input_data[feature].iloc[0]
        )

        if not limits["min"] <= value <= limits["max"]:

            warnings.append(
                f"{feature} is outside training range."
            )

    return {
        "model": bundle["model_name"],
        "prediction_source": "trained_ml_model",
        "vehicle_type": vehicle_type,

        "distance_km": distance_km,
        "duration_min": duration_min,

        "predicted_energy_kwh": round(
            predicted_energy, 4
        ),

        "energy_margin_kwh": round(
            energy_margin, 4
        ),

        "conservative_energy_kwh": round(
            conservative_energy, 4
        ),

        "consumption_kwh_per_100km": round(
            consumption_rate, 4
        ),

        "within_training_range": len(warnings) == 0,

        "warnings": warnings
    }
