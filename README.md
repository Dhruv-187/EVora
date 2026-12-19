# EVora — Integrated EV Fleet Optimization, Continuity & Hybrid ML Platform

Local full-stack integration combining:
- **Operations & Routing Backend (`feature/backend-updates`)** — Node.js + Express (`src/server.js`, port `8002`)
- **Advanced Hybrid ML & Battery Intelligence Engine (`opti-battery-intelligence`)** — Python + FastAPI (`ml.advanced_ev_intelligence.api.router:app`, port `8003`)
- **Enterprise Fleet & Driver Web Interface (`feature/voltguard-frontend`)** — React + Vite + TypeScript (`frontend/`, port `5173`)

---

## Quick Start (Local)

```powershell
powershell -ExecutionPolicy Bypass -File .\start_evora_local.ps1
```

Or run the three services manually from the repository root:

1. **FastAPI ML & Battery Intelligence Service (`8003`):**
```powershell
$env:EVORA_ADVANCED_ML_ENABLED = "true"
python -m uvicorn ml.advanced_ev_intelligence.api.router:app --host 127.0.0.1 --port 8003
```

2. **Express Routing, Charging & Fleet Optimization Backend (`8002`):**
```powershell
node src/server.js
```

3. **Frontend Application (`5173`):**
```powershell
cd frontend
npm.cmd run dev -- --host 127.0.0.1 --port 5173
```

---

## 1. Backend — Node.js + Express (`feature/backend-updates`)

ES Module Express.js backend organized into **`administrator/`**, **`driver/`**, and **`shared/`** modules.

### Backend Structure

```text
src/
├── server.js                      # HTTP entrypoint (default port 8002)
├── app.js                         # Express app mounting administrator + driver routers
├── administrator/
│   ├── router.js                  # Fleet, scheduling, ML proxy & Continuity endpoints
│   └── services/                  # fleetOptimizer, reliability, resilience, scheduler
├── driver/
│   ├── router.js                  # Route, detour, charger & plan-with-charging endpoints
│   └── services/                  # detour, routeCharging
└── shared/
    ├── config.js                  # Environment configuration (ML_SERVICE_URL=http://127.0.0.1:8003)
    ├── data/fallback_snapshot.json
    └── services/                  # ocmClient, ocpiAdapter, normalizer, spatialMatcher,
                                   # durationModel, ranking, geocoder, orsClient, routeGraph,
                                   # energyAdapter, feasibility
tests/
├── core.test.js
└── api.test.js
```

### Backend Endpoints

- **Administrator:** `POST /fleet/optimize`, `POST /routes/reliability`, `POST /resilience/simulate`, `POST /fleet/replan`, `POST /charging/schedule`, `GET /ml/status`, `POST /battery/aging/predict`, `POST /fleet/tco/evaluate`, `POST /vehicle-adaptation/update`, `POST /battery/analyze`
- **Driver:** `POST /routes/plan-with-charging`, `POST /routes/alternatives`, `POST /routes/matrix`, `POST /routes/detour`, `GET /chargers`, `POST /chargers/along-route`

---

## 2. ML & Battery Intelligence Engine (`opti-battery-intelligence`)

Real-world EV dataset ingestion, exploratory data analysis (EDA), Random Forest & XGBoost energy regression, Physics-Residual Hybrid + Split-Conformal CQR quantile prediction, Li-ion BatteryLife aging prediction, TCO optimization, online Kalman adaptation, and historical driving/charging dataset replay.

### Functionalities Covered

1. **Real-World EV Dataset Download & Preprocessing** (`src/data_downloader.py`, `src/telemetry_processor.py`, `ml/advanced_ev_intelligence/data/processed/*.parquet`)
   - Extended Vehicle Energy Dataset (eVED) passenger/PHEV segments (`eved_energy_segments.parquet`).
   - Open eHGV commercial heavy electric truck driving & charging intervals (`open_ehgv_driving_intervals.parquet`, `open_ehgv_charging_tco.parquet`).
   - BatteryLife Li-ion cell aging dataset (`batterylife_li_ion_aging.parquet`).
2. **Random Forest, XGBoost & Conformal Hybrid Models** (`src/train_models.py`, `ml/advanced_ev_intelligence/`)
   - Baseline Random Forest & XGBoost models (`models/*.joblib`, evaluation metrics in `models/evaluation_metrics.json`).
   - Advanced Physics-Residual Hybrid XGBoost + Split-Conformal Quantile Regression (`ml/advanced_ev_intelligence/artifacts/*.joblib`) with conservative energy bounds and domain-range checks.
3. **Battery Capacity, SOH & SOC Route Prediction** (`src/battery_monitor.py`, `src/soc_predictor.py`, `src/fleet_intelligence_service.py`)
   - SOH-aware usable/dispatchable energy calculation (`Measured SOH` vs explicit `Unavailable` status), charging duration/CC-CV progress estimation, and WebSocket historical telemetry replay (`/monitor/replay/{truck_id}`).

### FastAPI Service Endpoints (`:8003`)

- `GET /health`, `GET /model/info`, `GET /ml/advanced/status`
- `POST /energy/predict`, `POST /energy/predict/hybrid`, `POST /energy/predict/conformal`
- `POST /battery/analyze`, `POST /battery/aging/predict`, `POST /fleet/tco/evaluate`, `POST /vehicle-adaptation/update`
- `POST /charging/estimate`, `POST /monitor/charging/progress`
- `GET /vehicles`, `GET /telemetry/{vehicle_id}`, `GET /vehicles/{vehicle_id}/summary`
- `GET /commercial/vehicles`, `GET /commercial/{truck_id}/{battery|telemetry|energy-history|summary|charging}`, `POST /commercial/{truck_id}/analyze`
- `POST /monitor/telemetry`, `GET /monitor/telemetry/{vehicle_id}/latest`, `WS /monitor/replay/{truck_id}`

---

## Verification Commands

```powershell
# Express backend tests
node --test tests/*.test.js

# ML & Battery Intelligence tests
python -m unittest tests.test_battery_intelligence -v

# Frontend TypeScript check & production build
cd frontend
npm.cmd run build
```
