# EVora — Complete Master Reference for Hackathon Final Script

> **Integrated Local Branch:** `integrated` (local merge of `feature/backend-updates`, `opti-battery-intelligence`, and `feature/voltguard-frontend` — zero changes pushed to GitHub)  
> **Repository Root:** `EVora/`  
> **Local Ports:** Frontend `http://localhost:5173` · Node/Express Ops API `http://127.0.0.1:8002` · Python FastAPI ML API `http://127.0.0.1:8003`

---

## 1. One-Line Pitch & Core Problem Solved

**EVora** is an end-to-end **resilient EV fleet dispatch, battery intelligence, and operational continuity platform**. It prevents electric delivery fleets from getting stranded by combining:
1. **Physics-informed + Conformal ML energy & battery aging prediction** (so routes carry calibrated uncertainty margins, not naive linear guesses).
2. **Resilience-scored multi-route dispatch & conflict-free charging scheduling** (selecting operator-diverse backup chargers and preventing bay collisions).
3. **Outage simulation, dynamic fleet replanning, and two-driver QR-verified Cargo Continuity Relay** (turning a charger outage from a missed SLA into an automated hub transfer or backup diversion).
4. **Strict Data-Honesty Guardrails** across every layer (never claiming static OCM charger listings are "live", never mislabeling mathematical fallbacks as ML, and never using synthetic training data).

---

## 2. Integrated 3-Service Architecture

```mermaid
flowchart LR
    UI["VoltGuard Frontend\nReact 19 + Vite + Leaflet\nPort 5173\n(feature/voltguard-frontend)"]
    OPS["EVora Operations Backend\nNode.js + Express ESM\nPort 8002\n(feature/backend-updates)"]
    ML["EVora ML & Battery Engine\nPython FastAPI + XGBoost\nPort 8003\n(opti-battery-intelligence)"]

    UI -->|"/api/ops/* (HTTP proxy)"| OPS
    UI -->|"/api/ml/* & /ws/ml/* (HTTP + WS proxy)"| ML
    OPS -->|"ML_SERVICE_URL=http://127.0.0.1:8003\n/energy/predict/conformal, /ml/advanced/status,\n/battery/aging/predict, /fleet/tco/evaluate"| ML
    OPS -.->|"Fallback if ML offline:\nmathematical_fallback"| OPS
    OPS -->|"External APIs (with offline fallbacks)"| EXT["OpenRouteService (ORS)\nOSM Nominatim\nOpen Charge Map (OCM)\nOptional OCPI 2.2.1 Live"]
```

### Local Startup Commands (No GitHub Changes)
- **One-shot launcher:** `powershell -ExecutionPolicy Bypass -File .\start_voltguard.ps1`
- **Service B (ML FastAPI, port `8003`):**
  ```powershell
  $env:EVORA_ADVANCED_ML_ENABLED = "true"
  .\.venv\Scripts\python.exe -m uvicorn ml.advanced_ev_intelligence.api.router:app --host 127.0.0.1 --port 8003
  ```
- **Service A (Node.js Ops API, port `8002`):**
  ```powershell
  node src/server.js
  ```
- **Frontend (Vite React, port `5173`):**
  ```powershell
  cd frontend
  npm run dev -- --host 127.0.0.1 --port 5173
  ```

---

## 3. Repository 1: `feature/backend-updates` (Node.js + Express.js Operations Backend)

- **Stack:** Node.js (`v25.8.1` local, ES Modules `"type": "module"`), Express `^4.21.2`, `cors`, `dotenv`, native `fetch`, native `node:test`.
- **Entrypoints:** `src/server.js` (HTTP server on `PORT=8002`), `src/app.js` (Express app mounting `administratorRouter` and `driverRouter`).
- **Module Organization:**
  - `src/administrator/` — Fleet dispatch, route reliability, outage resilience, charging scheduler, and ML bridge.
  - `src/driver/` — Driver navigation, road detours, charger corridor matching, and integrated route+charge planning.
  - `src/shared/` — Environment config, external clients (`orsClient.js`, `geocoder.js`, `ocmClient.js`, `ocpiAdapter.js`), pure-JS spatial/graph math (`spatialMatcher.js`, `routeGraph.js`), charging/energy models (`durationModel.js`, `ranking.js`, `energyAdapter.js`, `feasibility.js`), and `fallback_snapshot.json` (6 sample Delhi/NCR POIs).

### 3.1 Complete Backend API Surface (`127.0.0.1:8002`)

| Role / Group | Method & Path | Purpose |
| --- | --- | --- |
| Core | `GET /` | Service metadata & grouped endpoint index |
| Core | `GET /health` | Service health (`{ status: "ok", service: "voltroute-api-node" }`) |
| Administrator | `POST /fleet/optimize` | Assigns delivery orders to EVs, scores routes, builds conflict-free charging schedule |
| Administrator | `POST /routes/reliability` | Evaluates candidate routes with ML/fallback energy, feasibility, and `0–100` Resilience Score |
| Administrator | `POST /resilience/simulate` | Simulates failure of `failed_station_ids`, classifies trips as `unaffected`, `rerouted_to_backup`, or `stranded` |
| Administrator | `POST /fleet/replan` | Keeps unaffected trips intact, replans disrupted trips excluding failed chargers, rebuilds schedule |
| Administrator | `POST /charging/schedule` | Conflict-free multi-bay slot scheduler + peak concurrent utilization stats |
| Driver | `POST /routes/plan-with-charging` | Integrated route alternatives + along-route chargers + road detours + optional schedule |
| Driver | `POST /routes/alternatives` | Geocodes origin/destination/waypoints and returns candidate GeoJSON `[lon, lat]` routes |
| Driver | `POST /routes/matrix` | Pairwise distance/duration matrix + nearest-neighbor TSP stop ordering |
| Driver | `POST /routes/detour` | Computes baseline vs `origin -> charger -> destination` stopover extra km/min |
| Driver | `GET /chargers` | Queries/filters OCM stations by `lat/lon/radius_km` or `bbox`, connectors, `min_power_kw` |
| Driver | `POST /chargers/along-route` | Matches chargers along route corridor, computes CC-CV charge time, ranks primary + backups |
| ML Bridge | `GET /ml/status` | Checks FastAPI `/ml/advanced/status` and reports `ml_service_reachable` / `fallback_active` |
| ML Bridge | `POST /battery/aging/predict` | Proxies FastAPI `/battery/aging/predict` |
| ML Bridge | `POST /fleet/tco/evaluate` | Proxies FastAPI `/fleet/tco/evaluate` |
| ML Bridge | `POST /vehicle-adaptation/update` | Proxies FastAPI `/vehicle-adaptation/update` |
| ML Bridge | `POST /battery/analyze` | Proxies FastAPI `/battery/analyze` with local deterministic capacity fallback if ML is offline |

### 3.2 Core Algorithms & Guardrails in `feature/backend-updates`

1. **0–100 Route Resilience Score (`src/administrator/services/reliability.js`)**:
   - **Battery margin:** `0–30 pts`
   - **Reachable backup diversity:** `0–25 pts` (`0` backups = `6 pts` with primary, `1` backup = `16 pts`, `2+` backups = `25 pts`)
   - **Detour efficiency:** `0–20 pts` (linear decay to `0` at `15 km` detour)
   - **Deadline buffer:** `0–15 pts` (`0` if deadline exceeded)
   - **Operational confidence:** `0–10 pts` (`10` for `ocpi_live`, `7.5` for OCM `operational`, `2` otherwise)
   - Generates a plain-English explanation sentence per route.
2. **Station Ranking & Operator Diversity (`src/shared/services/ranking.js`)**:
   - Scores compatible stations `0–100`: proximity (`35 pts`), effective power (`30 pts`), operational status (`20 pts`), verified live availability (`10 pts` **only** when `ocpi_live`), multi-bay redundancy (`5 pts`).
   - Gives a **`+10` tie-break boost** to backup stations operated by a **different operator** than the primary charger so single-operator outages do not wipe out backups.
3. **CC-CV Charging Duration Taper (`src/shared/services/durationModel.js`)**:
   - `effective_power_kw = min(connector_power_kw, vehicle_max_power_kw)`
   - Applies charger efficiency (`0.90` default), plug-in overhead (`2 min` default), and **piecewise CC-CV taper**: DC `100%` (0–80% SOC), `55%` (80–90% SOC), `25%` (90–100% SOC); AC tapers to `65%` above 90% SOC.
4. **Conflict-Free Multi-Bay Scheduler (`src/administrator/services/scheduler.js`)**:
   - Sorts jobs by `(priority ASC, latest_departure_time ASC, arrival_time ASC)`.
   - Tracks `[start, end + turnaround_buffer_min]` per `(station_id, connector_type, bay_index)`.
   - Prevents overlapping bay bookings, spills over to backup stations if permitted, counts `conflicts_prevented`, and computes peak concurrent utilization via sweep-line events.
5. **Pluggable ML + Mathematical Energy Adapter (`src/shared/services/energyAdapter.js`)**:
   - When `ML_ENABLED=true` and `ML_ADVANCED_MODE=true`, calls `POST /energy/predict/conformal` on `ML_SERVICE_URL` (`http://127.0.0.1:8003`), returning `expected_energy_kwh`, `conservative_energy_kwh`, `energy_margin_kwh`, `physics_energy_kwh`, `within_training_range`, `vehicle_adaptation_status`, and `provenanceLabel`.
   - Falls back cleanly to legacy `/energy/predict` or deterministic `mathematical_fallback` (`distance_km * base_consumption * (1 + 0.15 * payload_ratio) * traffic_factor`, with `1.18x` conservative margin) if ML is unreachable.
6. **Data-Honesty Guardrails**:
   - OCM static listings always set `live_availability_status: "unknown"` and `availability_source: "ocm_static_listing"` (or `"ocm_cached_snapshot"`). Live `"available"`/`"occupied"`/`"out_of_service"` is set **only** when `ocpi_live` is active.
   - Without `ORS_API_KEY` or on upstream failure, routes are labeled `"estimated_fallback"` (haversine × urban tortuosity `1.28x–1.58x`, `32 km/h` car, `28 km/h` HGV, `18 km/h` e-bike).
7. **Verified Backend Tests (`npm test`)**: **12/12 passing** (`tests/core.test.js` + `tests/api.test.js`).

---

## 4. Repository 2: `opti-battery-intelligence` (Python ML & Battery Intelligence Engine)

- **Stack:** Python `3.11` (`.venv` with `scikit-learn==1.7.2`, `xgboost`, `pandas`, `numpy`, `joblib`, `fastapi`, `uvicorn`, `httpx`, `websockets`).
- **Two Coexisting Layers**:
  1. **Legacy Member 3 Suite (`src/` + `api_server.py`)**: `RandomForestRegressor` + `XGBRegressor` on eVED segments, `BatterySpec` remaining usable capacity + measured-vs-unmeasured SOH display, `SOCRoutePredictor` for multi-stop delivery routes with cargo-drop weight updates, and `TelemetryProcessor`.
  2. **Advanced Hybrid EV Intelligence (`ml/advanced_ev_intelligence/`)**: Model Version `1.0.0-evora-hybrid` serving physics-residual hybrid energy prediction, online SQLite Kalman adaptation, split-conformal quantile uncertainty bounds (CQR), Li-ion battery aging degradation, and multi-objective TCO optimization.

### 4.1 Real-World Datasets & Zero-Synthetic-Data Policy
From `ml/advanced_ev_intelligence/data/manifests/dataset_manifest.json` & `SCIENTIFIC_ENGINEERING_REPORT.md`:
1. **VED / eVED (University of Michigan, Apache-2.0)**: `2,028,440` raw timeseries rows across 4 seasonal weeks + `27` static EV/PHEV vehicles (`3` pure BEVs, `24` PHEVs; ICE excluded) -> `351` non-overlapping pure-electric driving segments across `22` EV/PHEV vehicles. Integrated real battery energy via $E = \int \frac{-V \cdot I}{3.6 \times 10^6}\,dt$.
2. **Open-eHGV v1.1 (CC BY 4.0)**: Commercial electric trucks (**Truck A**: Renault E-Tech T 4x2 42t tractor, `540 kWh` nominal; **Truck B**: Renault D Wide Z.E. rigid multi-drop, `265 kWh` nominal) across `12` operating days (`~2,533 km`). Produces `79` verified driving intervals (`counter_reliable == True`, odometer distance, deduplicated timestamps) and `37` depot charger sessions (`28` priced sessions; tariff reconciliation MAE = `£0.00311`; median observed battery-over-charger efficiency = `97.33%`).
3. **BatteryLife Standardized Li-Ion Cohorts (Zenodo `19688272`, MIT / CC BY 4.0)**: `143` unique Li-ion cells (`6,435` cycle checkpoints) across `6` cohorts (`CALB` 27, `CALCE` 13, `HNEI` 14, `MICH_EXP` 18, `SNL` 61, `UL_PUR` 10) and `5` chemistries (`LCO`, `LFP`, `NCA`, `NMC`, `NMC_LCO`). Non-Li-ion (`NA-ion`, `ZN-coin`) explicitly excluded.
4. **Access-Gated External Datasets Audited Without Synthetic Substitution**: `KU Leuven RDR (10.48804/8KPDTW)` (SAML2 SSO), `DOE Livewire 220EV` (project auth required), `MIT 61,598-truck` (aggregate study only). **Policy:** Zero synthetic records used in any training, calibration, or evaluation table.

### 4.2 Models, Architecture & Exact Validated Metrics

| Model | Method / Innovation | Key Validated Results |
| --- | --- | --- |
| **Model 1 — Grey-Box Physics + Residual XGBoost** (`physics/`, `residual_model/`) | Longitudinal vehicle dynamics ($E_{\text{roll}}, E_{\text{aero}}, E_{\text{grade}}, E_{\text{inertial}}, E_{\text{aux}}$, power/SOC/temp-bounded regen) + XGBoost residual learner predicting $r = E_{\text{measured}} - E_{\text{physics}}$, combined as $\hat{E} = \theta_v E_{\text{physics}} + \hat{r}$ | **Known vehicles (`n=64`):** `MAE = 0.4250 kWh`, `RMSE = 1.1968 kWh`, `R² = 0.9935` (vs `RMSE = 2.0541` physics-only, `2.1695` Ridge, `4.2392` direct XGBoost).<br>**Unseen held-out vehicles (`n=80` across `EHGV-TRUCK-B`, `EVED-V10`, `EVED-V443`, `EVED-V537`):** `MAE = 0.9320 kWh`, `RMSE = 2.3734 kWh`, `R² = 0.9119` (vs `R² = 0.5407` direct XGBoost).<br>**eVED passenger slice (`n=110`):** `MAE = 0.0933 kWh`, `RMSE = 0.1391 kWh`. |
| **Model 1C — Online SQLite Kalman Adapter** (`online_adapter/`) | Per-vehicle 1D Bayesian/Kalman state $\theta_v$ persisted in `artifacts/vehicle_kalman_state.sqlite3`. Cold-start vehicles start at $\theta=1.00 \pm 0.12$. Rejects synthetic, predicted, frozen-counter, or stale/gapped telemetry. | Reduced unseen-vehicle posterior uncertainty (`sigma_theta: 0.120 -> 0.093–0.108`) and unseen-fleet `RMSE` (`2.3734 -> 2.3529 kWh`). |
| **Model 2 — Split-Conformal Quantile XGBoost (CQR)** (`conformal/`) | Conditional quantile XGBoost (`q10`, `q50`, `q90`, `q95`) calibrated on `n_cal = 71` chronological split using locally scaled nonconformity scores, vehicle-class stratification (pooled fallback when $n < 30$), and OOD domain range checks. | **Light/passenger EV test (`n=110`):** `96.36%` coverage at `90%` nominal (mean width `0.170 kWh`); `98.18%` coverage at `95%` nominal (mean width `0.227 kWh`).<br>**Combined test (`n=144` incl. cold-start Truck B `n_cal=11`):** `86.81%` (`90%` nominal) and `88.19%` (`95%` nominal). |
| **Model 3 — Monotonic BatteryLife Li-Ion Aging & Multi-Objective TCO** (`battery_aging/`, `tco/`) | Monotonicity-constrained XGBoost (`111` train cells / `32` unseen test cells = `1,440` samples) enforcing non-decreasing fade with Equivalent Full Cycles; rejects unsupported chemistries (`Na-ion`, `Zn-ion`) as `Not Calibrated`. Decomposes **Electricity Cost** + **Pack Wear Depreciation** + **SLA Lateness Penalty**. | **Held-out cells (`32` cells):** `MAE = 2.981%`, `RMSE = 4.6489%`, `R² = 0.8571` (`5-fold GroupKFold R² = 0.8164`).<br>**4-Way Strategic TCO Benchmark (`R-ECO` vs `R-FAST` vs `R-RESILIENT`):** Selects `R-RESILIENT` (`$13.0654` total cost) over `R-FAST` (`$19.0967`) and `R-ECO` (`$26.7685` incl. `$15.00` SLA penalty). |
| **Legacy Member 3 Baseline** (`src/train_models.py`, `models/`) | Trip-grouped `RandomForestRegressor` & `XGBRegressor` on `486` eVED segments (`175` trip groups; `394` train / `92` test) | Selected `xgboost`: Test `MAE = 0.10504 kWh`, `RMSE = 0.17618 kWh`, `R² = 0.80717`. |

### 4.3 FastAPI Endpoints (`127.0.0.1:8003`, `ml/advanced_ev_intelligence/api/router.py` + `voltguard_compat.py`)

- **Advanced Intelligence Endpoints:**
  - `GET /ml/advanced/status` — Model load status & `EVORA_ADVANCED_ML_ENABLED` flag state
  - `POST /energy/predict/hybrid` — Physics + residual XGBoost + Kalman prediction
  - `POST /energy/predict/conformal` — CQR expected + conservative upper bound + OOD range check
  - `POST /battery/aging/predict` — Li-ion SOH, capacity fade %, incremental trip fade, wear cost
  - `POST /fleet/tco/evaluate` — 4-way route TCO evaluation (`minimum_energy`, `fastest_feasible`, `minimum_estimated_tco`, `most_resilient_feasible`)
  - `POST /vehicle-adaptation/update` — Updates per-vehicle Kalman state from verified telemetry
- **Preserved Legacy + Integrated VoltGuard Compatibility Endpoints (`voltguard_compat.py`):**
  - `GET /health`, `GET /model/info`
  - `POST /energy/predict` (supports both legacy `distance_km` schema and VoltGuard `vehicle_type`/`historical_trips` schema)
  - `POST /battery/analyze` (supports both legacy `nominal_capacity_kwh` schema and VoltGuard `battery_capacity_kwh`/`soc` schema)
  - `POST /charging/estimate`, `POST /monitor/charging/progress`
  - `POST /monitor/telemetry`, `GET /monitor/telemetry/{vehicle_id}/latest`
  - `GET /vehicles`, `GET /telemetry/{vehicle_id}`, `GET /vehicles/{vehicle_id}/summary`
  - `GET /commercial/vehicles`, `GET /commercial/{truck_id}/battery`, `GET /commercial/{truck_id}/telemetry`, `GET /commercial/{truck_id}/energy-history`, `GET /commercial/{truck_id}/summary`, `GET /commercial/{truck_id}/charging`, `POST /commercial/{truck_id}/analyze`
  - `WS /monitor/replay/{truck_id}` — WebSocket historical Open-eHGV telemetry replay stream
- **Verified Python Tests (`.\.venv\Scripts\python.exe -m unittest ...`):** **13/13** advanced tests passing + **5/5** legacy battery-intelligence tests passing (**18/18 total**).

---

## 5. Repository 3: `feature/voltguard-frontend` (React 19 + TypeScript + Vite Enterprise Dashboard)

- **Stack:** React `^19.3.1`, TypeScript, Vite `^8.4.3`, Tailwind CSS `^4.3.5`, React Router v7, Leaflet + `react-leaflet`, Recharts, `lucide-react`, `qrcode`, `jsqr`, Axios.
- **Vite Dev Proxy (`frontend/vite.config.ts`)**:
  - `/api/ops/*` -> `http://127.0.0.1:8002`
  - `/api/ml/*` -> `http://127.0.0.1:8003`
  - `/ws/ml/*` -> `ws://127.0.0.1:8003`

### 5.1 Role Modes & Complete Page Map (`frontend/src/App.tsx`)
1. **Manager Mode (`roleMode === "manager"`) — 8 Routes:**
   - `/` (`CommandCenterPage`) — Live Nagpur fleet map (Leaflet), map filters (`all`, `in_transit`, `charging`, `at_risk`), timeline replay scrubber (`14:00`–`15:30`), KPI summary, priority alerts, CSV export, and Fleet Table.
   - `/executive` (`ExecutiveOverviewPage`) — C-level summary across Nagpur batch dispatch, Continuity recovery KPIs, cost/energy comparison chart, and QR Custody timeline.
   - `/fleet` (`FleetPage`) — 3-tab deep vehicle workbench: **Overview**, **Battery Analysis** (Roewe E50 proxy, 5-trip vehicle history, Commercial Truck A/B analysis), and **History & Telemetry** (Open-eHGV Truck A/B + eVED Passenger browser, live WebSocket replay at `120x/240x/600x`, gateway telemetry ingest, charging progress estimator).
   - `/dispatch` (`DispatchPage`) — Multi-step route & dispatch optimizer: free-form address geocoding or Nagpur coordinates, waypoints/TSP matrix, `/routes/reliability` & `/routes/plan-with-charging` evaluation, charger detour calculator, and full `/fleet/optimize` batch execution.
   - `/charging` (`ChargingPage`) — 2 tabs: **Schedule** (multi-bay Gantt/slot timeline resolving 3-vehicles-on-2-bays collision at `CS-12` via `/charging/schedule`) and **Stations** (filterable OCM/demo charger catalog, corridor search, ML duration estimator).
   - `/resilience` (`ResilienceLabPage`) — Dual resilience workspace:
     1. Backend `/resilience/simulate` + `/fleet/replan` Nagpur outage simulation (`Original` vs `Disrupted` vs `Recovery` metrics, map replay animation, and **Confirm & Dispatch Recovery Plan**).
     2. Embedded **EVora Continuity Panel** (`ContinuityPanel.tsx`) comparing **Plan A: Wait & Charge** vs **Plan B: Authorized Hub Shipment Relay**.
   - `/analytics` (`AnalyticsPage`) — Dispatch batch expected vs conservative kWh, outage recovery conflict reduction (`1 -> 2 -> 0`), ML model metrics (`MAE`, `RMSE`, `R²`, conformal coverage), and historical Open-eHGV benchmark charts.
   - `/driver` (`DriverDashboardPage`) — Embedded driver view inside manager navigation.
2. **Admin Mode (`roleMode === "admin"`)**: Scoped directly to `/executive` (`ExecutiveOverviewPage`).
3. **Driver Mode (`roleMode === "driver"`)**: Dedicated mobile-friendly `DriverDashboardPage` with tabs (`today`, `map`, `scan`, `profile`) supporting active driver switching (`EV-07` Sanket Patil vs `EV-12` Sneha Patil), stationary safety confirmation, **QR Scanner / Manual QR Entry**, charger outage reporting (`EVORA:CHARGER:CS-12`), and atomic two-driver parcel handoff (`EVORA:ORDER-1024`).

### 5.2 Controlled Nagpur Demo Scenario & EVora Continuity Engine

From `frontend/src/data/nagpurFixtures.ts`, `scenario.ts`, and `engine.ts`:
- **Depot:** `DEPOT-NGP` — Apex Logistics · Nagpur Central Depot (`21.1498, 79.0882`).
- **5 Fleet Vehicles:**
  - `EV-07` (`Tata Ace EV`, Driver: **Sanket Patil**, `31% SOC`, `24.0 kWh` nameplate / `21.6 kWh` effective, `10%` reserve, Critical risk, Order `#1024` -> MIHAN `24.0 km`, arrival SOC `6%` without charge, Primary: `CS-12`, Backups: `CS-09`, `CS-19`).
  - `EV-01` (`Tata Ace EV`, **Rohan Deshmukh**, `76% SOC`, Order `#1016` -> Sadar).
  - `EV-04` (`Mahindra Zor EV`, **Priya Wankhede**, `58% SOC`, Charging at `CS-04` / `CS-12 Bay A`).
  - `EV-12` (`Euler HiLoad EV`, **Sneha Patil**, `91% SOC`, Available at Depot Bay — key receiver vehicle for Continuity Relay).
  - `EV-16` (`Tata Ace EV`, **Vivek Gawande**, `46% SOC`, Order `#1030` -> Besa, Delayed).
- **4 Core Nagpur Chargers:**
  - `CS-12 · Manish Nagar` (VoltGrid Nagpur, `60 kW` CCS2, 2 bays — simulated outage target).
  - `CS-09 · Wardha Road` (MahaCharge Network, `50 kW` CCS2, 2 bays — primary backup).
  - `CS-19 · MIHAN corridor` (GreenFreight Corridor, `60 kW` CCS2, 2 bays — outage recovery candidate).
  - `CS-04 · Civil Lines Depot` (Apex Internal Depot, `50 kW` CCS2, 2 bays).
- **Continuity Incident (`14:10 IST`, Order `#1024` due `14:55 IST`, Order `#1025-B` due `15:15 IST`)**:
  - **Inputs (`DEFAULT_CONTINUITY_SCENARIO`):** `CS-09` queue = `25 min`, `EV-12` SOC = `70%`, parcel weight = `80 kg`, energy stress factor = `1.0x`.
  - **Plan A (`charge` — Wait & Charge at `CS-09`):** `EV-07` diverts to backup charger (`10 kW`, `90%` eff.), waits `25 min` in queue, charges to reserve margin, then completes Order `#1024` -> misses the `14:55 IST` deadline (`missed = 1`, incurring `₹300` late SLA penalty).
  - **Plan B (`relay` — Authorized Hub Shipment Relay):** `EV-07` meets `EV-12` at the **Authorized Transfer Hub (Wardha Corridor Hub)** at `14:18 IST`, performs a `5 min` QR-verified parcel handoff (`₹40` transfer handling), `EV-12` completes both Order `#1024` and `#1025-B` before deadlines (`missed = 0`), and both EVs return safely above the `10%` reserve floor!
  - **Atomic Custody State Machine (`custodyTransition` in `engine.ts`):**
    - `approved` -> (`EV-07` stationary + scans `EVORA:ORDER-1024` with matching `approvedRevision`) -> `released` -> (`EV-12` stationary + scans `EVORA:ORDER-1024`) -> `transferred`.
    - Rejects wrong driver, unconfirmed stationary checkbox, stale plan revision, wrong QR code, or duplicate/out-of-order scans.
  - **Field Incident QR Reporting (`IncidentDrawer.tsx`):** Driver scans `EVORA:CHARGER:CS-12` -> reports `failed` or `queue_delay` -> raises prioritized alert in Manager's **Field Charger Incident Queue** drawer (distinct from OCPI feeds, 30-min scenario expiry) -> routes directly to Resilience Lab Continuity recovery.

### 5.3 Frontend Build Verification
- `npm run build` (`tsc -b && vite build`): **Passed** (3,006 modules transformed cleanly into `frontend/dist/`).

---

## 6. Suggested Hackathon Demo & Pitch Script Structure

1. **Act 1 — The Problem (0:00–0:45):** Last-mile EV fleets fail when static route planners assume nominal kWh, ignore charger bay queues, or freeze when a primary fast charger (`CS-12`) goes offline mid-shift.
2. **Act 2 — Live Command Center & Conflict Detection (0:45–1:30):** Open `http://localhost:5173`. Show Nagpur fleet (`EV-07` at `31% SOC` with Critical reserve risk for Order `#1024` to MIHAN, `CS-12` bay conflict with 3 vehicles on 2 bays) and point out **Provenance Badges** (never faking OCPI live status).
3. **Act 3 — Real-World ML & Battery Intelligence (1:30–2:30):** Switch to `/fleet` (and highlight `127.0.0.1:8003/docs`). Show **Grey-Box Physics + Residual XGBoost** (`R² = 0.9935` known / `0.9119` unseen vs `0.5407` direct ML), **Split-Conformal CQR** (`96.36%–98.18%` empirical coverage on light EVs), **Online Kalman vehicle adaptation**, **BatteryLife Li-Ion Aging** (`143` cells, `R² = 0.8571`), and live **Open-eHGV WebSocket telemetry replay**.
4. **Act 4 — Resilient Dispatch & Charging Scheduling (2:30–3:15):** Show `/dispatch` (`0–100` Resilience Score with operator-diverse backup chargers) and `/charging` (multi-bay conflict resolution pushing spilled sessions to `CS-09`).
5. **Act 5 — Live Outage + EVora Continuity Cargo Relay (3:15–4:45):**
   - Switch to **Driver Mode** (`EV-07`), scan/enter `EVORA:CHARGER:CS-12` -> report outage.
   - Switch back to **Manager Mode** -> open **Field Charger Incident Queue** -> jump to `/resilience`.
   - Run `/resilience/simulate` + `/fleet/replan` **and** compare **Wait & Charge (`CS-09`)** vs **Authorized Hub Relay (`EV-07` -> `EV-12`)** -> Approve **Relay Plan**.
   - Switch back to **Driver Mode** -> `EV-07` releases `EVORA:ORDER-1024` -> `EV-12` accepts `EVORA:ORDER-1024` -> verify atomic custody timeline & zero missed SLAs on **Executive Overview** (`/executive`) and **Analytics** (`/analytics`).
6. **Act 6 — Engineering Rigor & Closing (4:45–5:15):** Summarize **30/30 passing automated tests** (`12` Node.js backend + `13` Python Advanced ML + `5` Legacy ML), zero synthetic training data, and pluggable fallback resilience.
