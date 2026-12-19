
from pathlib import Path
import pandas as pd

BASE_DIR = Path(__file__).resolve().parents[1]

RAW_PATH = BASE_DIR / "datasets/raw/ev_trips.csv"
PROCESSED_PATH = BASE_DIR / "datasets/processed/cleaned_ev_trips.csv"


def preprocess_data():

    df = pd.read_csv(RAW_PATH)

    df = df.rename(columns={
        "Vehicle ID": "vehicle_id",
        "Trip Distance": "distance_km",
        "Trip Time Length": "duration_min",
        "Trip Energy Consumption": "energy_kwh"
    })

    columns = [
        "vehicle_id",
        "distance_km",
        "duration_min",
        "energy_kwh"
    ]

    df = df[columns]

    df = df.dropna().drop_duplicates()

    df = df[
        (df["distance_km"] > 0) &
        (df["duration_min"] > 0) &
        (df["energy_kwh"] > 0)
    ]

    df["avg_speed_kmh"] = (
        df["distance_km"] / df["duration_min"]
    ) * 60

    df = df[
        df["avg_speed_kmh"].between(1, 130)
    ]

    df = df.reset_index(drop=True)

    PROCESSED_PATH.parent.mkdir(
        parents=True, exist_ok=True
    )

    df.to_csv(PROCESSED_PATH, index=False)

    print("Preprocessing completed!")
    print("Total valid records:", len(df))
    print("Unique vehicles:", df["vehicle_id"].nunique())
    print("Saved to:", PROCESSED_PATH)

    return df


if __name__ == "__main__":
    preprocess_data()
