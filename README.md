# EV Fleet Optimization Platform — Member 3: ML & Battery Intelligence Engine

Real-world EV dataset ingestion, exploratory data analysis (EDA), Random Forest & XGBoost energy consumption regression, remaining usable battery capacity calculation, multi-stop delivery SOC forecasting, recorded telemetry processing, and measured SOH monitoring.

## Problem Context

Coordinating electric vehicle delivery demand, fleet energy usage, battery wear, and charging schedules requires accurate energy prediction and real-time battery visibility. This module delivers the **ML & Battery Intelligence** core for the fleet optimization platform so routing, vehicle-to-delivery assignment, charging scheduling, and fleet dashboards consume reliable kWh, SOC, and SOH intelligence.

## Functionalities Covered

1. **Real-World EV Dataset Download & Preprocessing** ([src/data_downloader.py](src/data_downloader.py), [src/telemetry_processor.py](src/telemetry_processor.py))
   - Automatically downloads multi-season real-world EV/PHEV OBD-II + OSM road telemetry from the **Extended Vehicle Energy Dataset (eVED)** (University of Michigan) and real Reference Performance Test (RPT) battery aging measurements from the **Second-Life EV Battery Health Dataset**.
   - Streams raw weekly CSVs, filters EV/electric-only driving windows, integrates real traction & regenerative braking energy directly from battery voltage and current ($E = \int \frac{-V \cdot I}{1000 \cdot 3600}\,dt$), computes elevation gain/loss, gradient, speed profiles, stop ratio, HVAC loads, and ambient temperature.
2. **Exploratory Data Analysis (EDA)** ([src/eda.py](src/eda.py))
   - Computes quantitative dataset statistics, correlations, missing-value checks, and seasonal temperature efficiency breakdowns.
   - Generates 5 visualizations in `outputs/eda/`: energy & Wh/km distributions, ambient temperature & speed impact, distance & gradient impact, feature correlation heatmap, and measured battery SOH degradation trajectories.
3. **Random Forest & XGBoost Energy Regression** ([src/train_models.py](src/train_models.py))
   - Uses **trip-grouped splitting** (`GroupShuffleSplit` + 5-fold `GroupKFold`) to prevent data leakage across segments of the same real trip.
   - Trains and compares `RandomForestRegressor` and `XGBRegressor`, automatically persists both models and the winning model with `joblib` (`models/*.joblib`), and outputs parity, residual, and feature importance charts in `outputs/evaluation/`.
4. **Model Accuracy Evaluation (MAE, RMSE, R²)** ([src/train_models.py](src/train_models.py))
   - Logs 5-fold CV and holdout test **MAE (kWh)**, **RMSE (kWh)**, **R²**, Median AE, and MAPE to `models/evaluation_metrics.json`.
5. **Vehicle Energy Consumption Prediction (kWh)** ([src/fleet_intelligence_service.py](src/fleet_intelligence_service.py))
   - Single-leg and batch kWh prediction via `EVBatteryIntelligenceService.predict_energy_kwh(...)`.
6. **Remaining Usable Battery Capacity & Measured SOH Display** ([src/battery_monitor.py](src/battery_monitor.py))
   - Calculates factory usable kWh, SOH-adjusted full usable kWh, remaining usable kWh at current SOC, reserve buffer kWh, and dispatchable kWh.
   - **Transparent SOH Handling**: Displays measured SOH (%) with health tier, test date, and source when available; explicitly flags SOH as unavailable (nominal baseline unverified) when absent in telemetry or vehicle records.
7. **SOC Prediction at Upcoming Delivery Stops** ([src/soc_predictor.py](src/soc_predictor.py))
   - Simulates multi-stop delivery routes step-by-step, updating active cargo weight after each delivery drop, predicting kWh per leg, computing arrival/departure SOC (%), flagging low/critical SOC stops, and estimating charging kWh and duration (including >80% CC-CV taper).
8. **Recorded Real Vehicle Telemetry Processing** ([src/telemetry_processor.py](src/telemetry_processor.py))
   - Processes raw eVED or generic OBD/BMS CSV logs into net energy, discharge vs regenerative recovery kWh, Wh/km, speed/elevation stats, live ML-vs-actual error benchmarking, and SOH extraction when present.

## Tech Stack

- **Python 3.10+**
- **Pandas**, **NumPy**
- **Scikit-learn**, **XGBoost**, **Joblib**
- **Matplotlib**, **Seaborn**, **OpenPyXL**

## Quickstart

```bash
# 1. Install dependencies
pip install -r requirements.txt

# 2. Run the full end-to-end pipeline (download -> preprocess -> EDA -> train -> evaluate -> demo)
python run_pipeline.py

# Or skip re-downloading cached raw datasets
python run_pipeline.py --skip-download

# 3. Run unit & integration tests
python -m unittest discover -s tests -v
```

## Integrating with Other Fleet Platform Modules

```python
from src.battery_monitor import BatterySpec
from src.fleet_intelligence_service import EVBatteryIntelligenceService
from src.soc_predictor import DeliveryStop

service = EVBatteryIntelligenceService(model_choice="best")

vehicle = BatterySpec(
    vehicle_id="EV-VAN-101",
    model_name="e-Delivery Van 68 kWh",
    nominal_capacity_kwh=68.0,
    curb_weight_kg=2250.0,
    measured_soh_pct=92.4,          # or None if unmeasured
    soh_measured_at="2025-01-29",
    soh_source="BMS RPT",
)

# Check remaining usable battery capacity & SOH status
cap_report = service.get_battery_capacity_report(vehicle, current_soc_pct=78.0)
print(cap_report.soh_display)
print(cap_report.dispatchable_energy_kwh)

# Predict SOC across upcoming delivery stops
forecast = service.predict_delivery_route_soc(
    battery=vehicle,
    stops=[
        DeliveryStop(stop_id="S1", stop_name="Hub A", distance_from_prev_km=18.5, cargo_drop_kg=150.0),
        DeliveryStop(stop_id="S2", stop_name="Hub B", distance_from_prev_km=26.0, has_charger=True, charger_power_kw=50.0),
    ],
    start_soc_pct=78.0,
    initial_payload_kg=500.0,
)
print(forecast.to_dict())
```

## Project Structure

```text
ev-battery-intelligence/
├── run_pipeline.py                    # End-to-end pipeline CLI
├── requirements.txt
├── src/
│   ├── config.py                      # Paths, dataset URLs, features, operational defaults
│   ├── data_downloader.py             # Real eVED + EV battery SOH downloader
│   ├── telemetry_processor.py         # Raw telemetry cleaning, feature extraction & BMS log parser
│   ├── eda.py                         # EDA report & 5 diagnostic charts
│   ├── train_models.py                # Random Forest & XGBoost training, CV, MAE/RMSE/R² & Joblib export
│   ├── battery_monitor.py             # Remaining usable capacity & measured SOH display
│   ├── soc_predictor.py               # Multi-stop delivery route SOC & charging predictor
│   └── fleet_intelligence_service.py  # Unified service facade for fleet platform integration
├── scripts/
│   └── demo_fleet_workflow.py         # End-to-end operational demonstration
├── tests/
│   └── test_battery_intelligence.py   # Unit & integration tests
├── data/
│   ├── raw/                           # Downloaded real-world datasets
│   └── processed/                     # Cleaned trips, segments, SOH registry & sample telemetry
├── models/                            # Saved .joblib models & JSON metrics/metadata
└── outputs/
    ├── eda/                           # EDA charts & eda_summary.json
    ├── evaluation/                    # Model comparison, parity & feature importance plots
    └── reports/                       # Fleet intelligence demo JSON report
```
