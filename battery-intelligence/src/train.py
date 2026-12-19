
from pathlib import Path
import pandas as pd
import numpy as np
import joblib

from sklearn.model_selection import GroupShuffleSplit
from sklearn.linear_model import LinearRegression
from sklearn.ensemble import RandomForestRegressor
from sklearn.metrics import (
    mean_absolute_error,
    mean_squared_error,
    r2_score
)

from xgboost import XGBRegressor


BASE_DIR = Path(__file__).resolve().parents[1]

DATA_PATH = BASE_DIR / "datasets/processed/cleaned_ev_trips.csv"
MODEL_PATH = BASE_DIR / "models/energy_model.pkl"
RESULTS_PATH = BASE_DIR / "outputs/model_comparison.csv"

df = pd.read_csv(DATA_PATH)

FEATURES = ["distance_km", "duration_min"]

# Split by vehicles to prevent data leakage

splitter = GroupShuffleSplit(
    n_splits=1,
    test_size=0.2,
    random_state=42
)

train_val_idx, test_idx = next(
    splitter.split(df, groups=df["vehicle_id"])
)

train_val = df.iloc[train_val_idx]
test = df.iloc[test_idx]

validation_split = GroupShuffleSplit(
    n_splits=1,
    test_size=0.25,
    random_state=42
)

train_idx, val_idx = next(
    validation_split.split(
        train_val,
        groups=train_val["vehicle_id"]
    )
)

train = train_val.iloc[train_idx]
validation = train_val.iloc[val_idx]

X_train = train[FEATURES]
y_train = train["energy_kwh"]

X_val = validation[FEATURES]
y_val = validation["energy_kwh"]

X_test = test[FEATURES]
y_test = test["energy_kwh"]


# Define models

models = {
    "Linear Regression": LinearRegression(
        positive=True,
        fit_intercept=False
    ),

    "Random Forest": RandomForestRegressor(
        n_estimators=150,
        min_samples_leaf=5,
        random_state=42,
        n_jobs=-1
    ),

    "XGBoost": XGBRegressor(
        n_estimators=200,
        max_depth=4,
        learning_rate=0.05,
        subsample=0.8,
        colsample_bytree=1.0,
        random_state=42,
        n_jobs=4,
        objective="reg:squarederror"
    )
}


results = []

best_model = None
best_model_name = None
best_mae = float("inf")


# Train and compare models

for name, model in models.items():

    print(f"\nTraining {name}...")

    model.fit(X_train, y_train)

    predictions = np.maximum(
        0, model.predict(X_val)
    )

    mae = mean_absolute_error(y_val, predictions)

    rmse = np.sqrt(
        mean_squared_error(y_val, predictions)
    )

    r2 = r2_score(y_val, predictions)

    results.append({
        "Model": name,
        "MAE": mae,
        "RMSE": rmse,
        "R2": r2
    })

    print(f"MAE: {mae:.4f}")
    print(f"RMSE: {rmse:.4f}")
    print(f"R2 Score: {r2:.4f}")

    if mae < best_mae:
        best_mae = mae
        best_model = model
        best_model_name = name


# Save model comparison

results_df = pd.DataFrame(results)

RESULTS_PATH.parent.mkdir(
    parents=True, exist_ok=True
)

results_df.to_csv(RESULTS_PATH, index=False)


# Estimate conservative energy margin

validation_predictions = np.maximum(
    0, best_model.predict(X_val)
)

residuals = y_val.to_numpy() - validation_predictions

energy_margin = max(
    0.0,
    float(np.quantile(residuals, 0.95))
)


# Evaluate selected model on separate test vehicles

test_predictions = np.maximum(
    0, best_model.predict(X_test)
)

test_mae = mean_absolute_error(
    y_test, test_predictions
)

test_rmse = np.sqrt(
    mean_squared_error(y_test, test_predictions)
)

test_r2 = r2_score(y_test, test_predictions)

coverage = np.mean(
    y_test.to_numpy() <= test_predictions + energy_margin
)


# Save final model

MODEL_PATH.parent.mkdir(
    parents=True, exist_ok=True
)

joblib.dump({
    "model": best_model,
    "model_name": best_model_name,
    "features": FEATURES,
    "vehicle_type": "Roewe E50",
    "energy_margin_kwh": energy_margin,

    "training_ranges": {
        feature: {
            "min": float(X_train[feature].min()),
            "max": float(X_train[feature].max())
        }
        for feature in FEATURES
    },

    "metrics": {
        "mae": float(test_mae),
        "rmse": float(test_rmse),
        "r2": float(test_r2),
        "energy_margin_test_coverage": float(coverage)
    }

}, MODEL_PATH)


print("\n========== MODEL COMPARISON ==========")
print(results_df.to_string(index=False))

print("\n========== SELECTED MODEL ==========")
print("Best Model:", best_model_name)
print("Test MAE:", round(test_mae, 4))
print("Test RMSE:", round(test_rmse, 4))
print("Test R2:", round(test_r2, 4))
print("Energy Margin (kWh):", round(energy_margin, 4))
print("Margin Coverage:", round(coverage * 100, 2), "%")
print("Model saved:", MODEL_PATH)
