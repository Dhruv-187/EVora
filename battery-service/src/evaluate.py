
from pathlib import Path

import pandas as pd
import numpy as np
import joblib

from sklearn.model_selection import GroupShuffleSplit

from sklearn.metrics import (
    mean_absolute_error,
    mean_squared_error,
    r2_score
)


BASE_DIR = Path(__file__).resolve().parents[1]

df = pd.read_csv(
    BASE_DIR / "datasets/processed/cleaned_ev_trips.csv"
)

bundle = joblib.load(
    BASE_DIR / "models/energy_model.pkl"
)

model = bundle["model"]
features = bundle["features"]

# Reproduce the held-out vehicle test split

splitter = GroupShuffleSplit(
    n_splits=1,
    test_size=0.2,
    random_state=42
)

train_val_idx, test_idx = next(
    splitter.split(
        df,
        groups=df["vehicle_id"]
    )
)

test = df.iloc[test_idx].copy()

X_test = test[features]
y_test = test["energy_kwh"]

# Generate predictions

predictions = np.maximum(
    0,
    model.predict(X_test)
)

test["predicted_energy_kwh"] = predictions

test["absolute_error_kwh"] = abs(
    y_test - predictions
)

test["conservative_energy_kwh"] = (
    predictions + bundle["energy_margin_kwh"]
)

# Evaluate performance

mae = mean_absolute_error(
    y_test, predictions
)

rmse = np.sqrt(
    mean_squared_error(y_test, predictions)
)

r2 = r2_score(
    y_test, predictions
)

coverage = (
    test["energy_kwh"]
    <= test["conservative_energy_kwh"]
).mean() * 100

print("\n========== MODEL EVALUATION ==========")

print("Model:", bundle["model_name"])
print("Test Records:", len(test))
print("Test Vehicles:", test["vehicle_id"].nunique())

print("\nMAE:", round(mae, 4), "kWh")
print("RMSE:", round(rmse, 4), "kWh")
print("R2 Score:", round(r2, 4))
print("Energy Margin Coverage:", round(coverage, 2), "%")

print("\n========== ACTUAL VS PREDICTED ==========")

columns = [
    "distance_km",
    "duration_min",
    "energy_kwh",
    "predicted_energy_kwh",
    "absolute_error_kwh"
]

print(
    test[columns]
    .head(10)
    .round(3)
    .to_string(index=False)
)

output = BASE_DIR / "outputs/prediction_results.csv"

output.parent.mkdir(
    parents=True,
    exist_ok=True
)

test.to_csv(output, index=False)

print("\nResults saved to:", output)
