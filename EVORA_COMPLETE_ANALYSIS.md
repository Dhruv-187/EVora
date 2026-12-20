# EVora (VoltRoute / VoltGuard) — Complete Multi-Branch Technical & Hackathon Reference

> **Repository:** `https://github.com/Dhruv-187/EVora`  
> **Analysis Scope (Read-Only, Unmerged Synthesis Across All Branches):**  
> `origin/main` · `origin/feature/backend-updates` · `origin/feature/battery-intelligence` · `origin/ml-battery-intelligence` · `origin/opti-battery-intelligence` · `origin/feature/voltguard-frontend` (`6c393fb`) · `origin/backup/evora-integrated` (`2f4c9bf`) · `origin/backup/evora-final-integrated` (`0ed8b82`) · local `integrated` (`8432571` + uncommitted Past Trips Analytics & `voltguard_compat.py`)

---

## Table of Contents

1. [Project Overview, Problem Statement, Objectives, and Features](#1-project-overview-problem-statement-objectives-and-features)
2. [Complete Folder Structure and Purpose of Each File](#2-complete-folder-structure-and-purpose-of-each-file)
3. [Technology Stack and Why Each Technology Is Used](#3-technology-stack-and-why-each-technology-is-used)
4. [System Architecture and Architecture Diagram](#4-system-architecture-and-architecture-diagram)
5. [Frontend, Backend, API, and Database Implementation](#5-frontend-backend-api-and-database-implementation)
6. [Complete Project Workflow and Data Flow](#6-complete-project-workflow-and-data-flow)
7. [Important Code, Functions, Classes, and Algorithms](#7-important-code-functions-classes-and-algorithms)
8. [AI/ML Models and Their Actual Implementation](#8-aiml-models-and-their-actual-implementation)
9. [Installation, Configuration, and Execution Instructions](#9-installation-configuration-and-execution-instructions)
10. [Implemented Features, Incomplete Features, Bugs, and Limitations](#10-implemented-features-incomplete-features-bugs-and-limitations)
11. [Future Improvements and Scope](#11-future-improvements-and-scope)
12. [Hackathon Presentation Script and Technical Explanation](#12-hackathon-presentation-script-and-technical-explanation)
13. [55 Technical and Hackathon Jury Questions with Detailed Answers](#13-55-technical-and-hackathon-jury-questions-with-detailed-answers)

---

## 1. Project Overview, Problem Statement, Objectives, and Features

### 1.1 Project Overview
**EVora** (developed across team tracks under the codenames **VoltRoute** for routing/backend, **VoltGuard** for the enterprise frontend & battery dashboard, and **EVora** for the unified platform) is an end-to-end **resilient electric vehicle (EV) fleet dispatch, physics-informed ML energy & battery intelligence, conflict-free charging orchestration, and outage continuity platform**.

Across its Git branches, the repository captures the complete engineering evolution of four specialist workstreams combined into a 3-tier local/full-stack platform:
1. **Route & Charging Operations Backend (`feature/backend-updates`, Node.js/Express ESM, Port `8002`)** — Multi-route geocoding/routing, corridor charger matching, CC-CV charging duration modeling, `0–100` Route Resilience Scoring, conflict-free multi-bay charging scheduling, outage simulation, and fleet replanning (with optional MongoDB persistence in `feature/backend-updates` and file-backed continuity/incident stores in integrated branches).
2. **Battery Intelligence & Advanced Hybrid ML Engine (`feature/battery-intelligence` → `ml-battery-intelligence` → `opti-battery-intelligence`, Python/FastAPI, Port `8003`)** — Evolved from an initial eHGV/eVED predictor (`battery-intelligence/`) and a Flask/sklearn baseline (`ml-battery-intelligence`) into a grey-box longitudinal vehicle dynamics + XGBoost residual + online SQLite Kalman adapter + split-conformal quantile uncertainty (CQR) + monotonic Li-ion battery aging + multi-objective TCO microservice (`ml/advanced_ev_intelligence/`).
3. **Enterprise Fleet & Driver Web Platform (`feature/voltguard-frontend`, React 19 + TypeScript + Vite + Leaflet, Port `5173`)** — Multi-role UI (**Manager**, **Administrator**, **Driver**) featuring a live Nagpur logistics command map, realistic 3D-shaded SVG EV tracking and `pathReplay.ts` simulation playback, QR-based driver field incident reporting, and the **EVora Continuity Engine** (Wait & Charge vs. Authorized Hub Shipment Relay with an atomic two-driver QR custody state machine).
4. **Integrated & Past-Trips Analytics Extensions (`backup/evora-integrated`, `backup/evora-final-integrated`, local `integrated`)** — Unified monorepo layout, compatibility adapters (`compat_telemetry.py` / `voltguard_compat.py`), and `src/analytics/` + `PastTripsAnalyticsSection.tsx` comparing EVora predictions against fixed-range baselines and naive vs. tariff-optimized charging costs.

### 1.2 Problem Statement
Commercial last-mile and mid-mile EV fleets face four tightly coupled operational failure modes that standard map/routing tools fail to solve:
1. **Inaccurate Energy & Range Estimation:** Naive fixed-kWh/km estimates ignore payload mass, speed variance, road grade, ambient temperature, HVAC load, and regenerative braking limits, causing either unexpected mid-route reserve breaches or overly conservative under-utilization.
2. **Uncalibrated Uncertainty & Unseen-Vehicle Cold Start:** Point ML predictions fail silently on new vehicles or heavier truck classes without calibrated conservative upper bounds or out-of-distribution (OOD) warnings.
3. **Charger Congestion & Single-Operator Fragility:** Static charger maps (like Open Charge Map) do not guarantee live bay availability; sending multiple fleet EVs to the same 2-bay hub causes queuing collisions, and a single operator/grid outage can strand an entire shift.
4. **Lack of Mid-Shift Operational Continuity:** When a primary charger fails mid-route, waiting in a backup queue often causes high-value SLA deadline misses (`₹300+` penalties), while ad-hoc cargo transfers between drivers lack auditable custody verification.

### 1.3 Core Objectives
- **Calibrated Energy & SOH Intelligence:** Predict trip energy using first-principles longitudinal dynamics + ML residual learning + split-conformal upper bounds, trained strictly on real public telemetry (`eVED`, `Open-eHGV`, `BatteryLife`) with **zero synthetic training records**.
- **Resilience-First Dispatch & Conflict-Free Charging:** Score candidate routes (`0–100`) on battery margin, operator-diverse backup chargers, detour efficiency, deadline buffer, and data confidence; schedule charging bays without overlapping intervals.
- **Automated Outage Recovery & Continuity Relay:** Detect/simulate charger failures, replan affected vehicles, and quantitatively compare **Wait & Charge** vs. **Authorized Hub Shipment Relay** with an atomic QR-verified custody transfer protocol.
- **Strict Data-Honesty Provenance:** Never label static Open Charge Map (OCM) listings as `"ocpi_live"`, never masquerade mathematical fallbacks as ML predictions, and never fabricate battery SOH when unmeasured.

### 1.4 Combined Feature Matrix Across All Branches

| Domain | Implemented Features | Primary Branch(es) |
| --- | --- | --- |
| **Fleet Dispatch & Routing** | Address/coordinate geocoding (Nominatim + offline gazetteer), multi-route alternatives (ORS + urban tortuosity fallback), multi-stop TSP matrix ordering, road-accurate charger detours, `0–100` Resilience Scoring, greedy utility-maximizing fleet assignment | `feature/backend-updates`, `backup/evora-final-integrated`, `integrated` |
| **Charging Intelligence** | OCM POI ingestion + 6/10-station offline fallback snapshots, optional OCPI 2.2.1 live EVSE overlay, metric corridor matching, operator-diversity `+10` backup tie-break, piecewise CC-CV charging taper, conflict-free multi-bay calendar scheduler | `feature/backend-updates`, `feature/voltguard-frontend` |
| **Outage Resilience & Continuity** | Outage simulation (`unaffected` / `rerouted_to_backup` / `stranded`), selective fleet replanning, Wait & Charge vs. Hub Relay cost/SLA engine, atomic `draft → approved → released → transferred` QR custody state machine, 30-min expiring driver field incident reports | `feature/voltguard-frontend`, `backup/evora-final-integrated` |
| **Physics + ML + Battery Aging** | Segment-integrated longitudinal physics model, XGBoost residual correction, SQLite 1D Kalman per-vehicle adaptation, Split-Conformal Quantile Regression (`90%`/`95%`), monotonic Li-ion SOH degradation (`143` cells), 4-way TCO route evaluator, Open-eHGV WebSocket replay | `opti-battery-intelligence`, `ml-battery-intelligence`, `feature/battery-intelligence` |
| **Enterprise & Driver UI** | 3 role modes (Manager, Admin, Driver), 8 manager views, Leaflet multi-layer Nagpur map (Street/Dark/Satellite/Terrain), realistic 3D-shaded rotating EV SVGs, `pathReplay.ts` simulation scrubber & saved replay comparison, QR camera/image scanner | `feature/voltguard-frontend` (`6c393fb`) |
| **Persistence & Analytics** | MongoDB client + repository CRUD layer with automatic in-memory fallback (`feature/backend-updates`), JSON atomic file stores (`continuity-state.json`, `incidents.json`), SQLite Kalman store, Past Trips vs. Fixed-Range & Tariff Cost Analytics (`data/past_trips.json`) | `feature/backend-updates`, `integrated` (local) |

---

## 2. Complete Folder Structure and Purpose of Each File

### 2.1 Branch Overview Map
| Branch | Purpose & Layout |
| --- | --- |
| `origin/main` | Empty/initial repo root (`README.md` deleted in `89e469d`) |
| `origin/feature/backend-updates` | Standalone Node.js/Express backend with `src/shared/db/mongo.js` & `repositories.js` |
| `origin/feature/battery-intelligence` | Early standalone FastAPI ML service inside `battery-intelligence/` |
| `origin/ml-battery-intelligence` | Root-level Python ML suite (`src/*.py`, `api_server.py` Flask, `run_pipeline.py`, `models/`, `outputs/`) |
| `origin/opti-battery-intelligence` | Adds `ml/advanced_ev_intelligence/` (Physics, Residual XGB, Conformal, Kalman, Aging, TCO, FastAPI router) |
| `origin/backup/evora-integrated` | Earlier multi-folder monorepo (`backend/`, `battery-service/`, `ml-hybrid-suite/`, `frontend/`, `reference/team-handoff/`) |
| `origin/backup/evora-final-integrated` (`0ed8b82`) | Unified single-root monorepo (`src/`, `ml/`, `frontend/`, `data/`, `models/`, `tests/`) |
| `origin/feature/voltguard-frontend` (`6c393fb`) | Latest unified tree + 3D EV live tracking, `pathReplay.ts`, `SimulationPlaybackBar.tsx`, expanded Nagpur chargers |
| Local `integrated` (working tree) | `8432571` + uncommitted `src/analytics/`, `data/past_trips.json`, `frontend/src/api/analytics.ts`, `PastTripsAnalyticsSection.tsx`, `ml/advanced_ev_intelligence/api/voltguard_compat.py`, `tests/analytics.test.js` |

### 2.2 Unified Integrated Repository File Reference (`src/`, `ml/`, `frontend/`, `data/`, `models/`, `tests/`)

#### Root Configuration & Launchers
- `.env` / `.env.example` — Environment variables (`PORT=8002`, `OCM_API_KEY`, `ORS_API_KEY`, `ML_SERVICE_URL`, `ML_ENABLED`, `ML_ADVANCED_MODE`, `EVORA_ADVANCED_ML_ENABLED`, MongoDB vars in `feature/backend-updates`).
- `.gitignore` — Excludes `.venv/`, `.env`, `__pycache__/`, large raw eVED weekly CSVs (`data/raw/eved/eVED_*_week.csv`), `ml/advanced_ev_intelligence/data/raw/` (note: lacks `node_modules/` on `0ed8b82` & `6c393fb`).
- `package.json` / `package-lock.json` — Node.js ESM (`"type": "module"`) backend manifest (`express`, `cors`, `dotenv`; plus `mongodb` in `feature/backend-updates`).
- `requirements.txt` — Python dependencies (`numpy`, `pandas`, `scikit-learn`, `xgboost`, `joblib`, `fastapi`, `uvicorn`, `pydantic`, `httpx`, `websockets`, `flask`, etc.).
- `start_evora_local.ps1` — Portable PowerShell launcher (resolves `.venv` / `py -3.11` / `python`) starting FastAPI (`8003`), Node Express (`8002`), and Vite (`5173`).
- `start_voltguard.ps1` / `START_VOLTGUARD.md` / `README.md` / `implement.md` — Startup helpers and architecture docs.
- `run_pipeline.py` — End-to-end CLI for the legacy Member 3 eVED/SOH pipeline (download → preprocess → EDA → train → evaluate → demo).
- `api_server.py` — Legacy Flask HTTP server (`ml-battery-intelligence`) exposing `/api/health`, `/api/metrics`, `/api/soh-registry`, `/api/predict-energy`, `/api/battery-capacity`, `/api/predict-route-soc`, `/api/analyze-telemetry`.

#### Node.js Operations & Analytics Backend (`src/` — JS files)
- `src/server.js` — HTTP server entrypoint listening on `settings.port` (default `8002`).
- `src/app.js` — Express app wiring CORS, JSON parser (`5mb` limit), `/`, `/health`, `administratorRouter`, `driverRouter`, and (in local `integrated`) `analyticsRouter`.
- `src/administrator/router.js` — Express routes for `/fleet/optimize`, `/routes/reliability`, `/resilience/simulate`, `/fleet/replan`, `/charging/schedule`, `/continuity/*`, `/ml/status`, `/battery/*`, `/fleet/tco/evaluate`, `/vehicle-adaptation/update` (plus `/vehicles`, `/orders`, `/fleet/plans`, `/incidents`, `/telemetry` in `feature/backend-updates`).
- `src/administrator/services/fleetOptimizer.js` — Evaluates `(vehicle, order)` feasibility across route alternatives, ranks via `pairUtility`, runs `solveAssignment` (greedy fallback), and calls `buildChargingSchedule`.
- `src/administrator/services/reliability.js` — Evaluates candidate routes with `energyAdapter`, corridor chargers, detour penalties, battery/deadline feasibility, and computes the `0–100` Resilience Score with explanation text.
- `src/administrator/services/resilience.js` — `simulateOutage()` and `replanFleetAfterOutage()` keeping unaffected trips intact and replanning disrupted trips excluding `failed_station_ids`.
- `src/administrator/services/scheduler.js` — Priority/deadline-sorted conflict-free multi-bay charging calendar (`findEarliestSlotStart`) and sweep-line `computePeakConcurrency`.
- `src/administrator/services/continuityService.js` — Server-side port of `evaluateContinuity()` and `custodyTransition()` for the two-vehicle Nagpur continuity scenario.
- `src/driver/router.js` — Express routes for `/routes/plan-with-charging`, `/routes/alternatives`, `/routes/matrix`, `/routes/detour`, `/routes/handoff-preview`, `/chargers`, `/chargers/along-route`, `/chargers/incidents/*`.
- `src/driver/services/routeCharging.js` — Combines route alternatives, OCM/OCPI chargers, spatial matching, CC-CV charge duration, station ranking, and optional detour road paths.
- `src/driver/services/detour.js` — Computes baseline vs. `origin → charger → destination` stopover distance/time deltas.
- `src/driver/shared-bridge.js` — Re-export bridge exposing shared services (`ocmClient`, `orsClient`, `geocoder`, `spatialMatcher`, `ranking`, etc.) to driver modules.
- `src/shared/config.js` — Centralizes `dotenv` config, timeouts, cache TTLs, fallback flags, `ML_SERVICE_URL`, and `BASE_DIR`.
- `src/shared/data/fallback_snapshot.json` — Offline OCM-format POI snapshot (`6` Delhi/NCR stations `1001–1006` in `feature/backend-updates` & local; expanded with `4` Nagpur stations `90001–90004` in `6c393fb`).
- `src/shared/services/ocmClient.js` — Open Charge Map HTTP client with bounding-box/radius TTL cache, station ID index, and fallback snapshot loader.
- `src/shared/services/ocpiAdapter.js` — Optional OCPI 2.2.1 EVSE status mapper (`AVAILABLE` → `available`, `CHARGING`/`RESERVED` → `occupied`, etc.); sets `availability_source: "ocpi_live"` only when active.
- `src/shared/services/normalizer.js` — Normalizes raw OCM POI payloads into unified station/connector schemas and filters compatible connectors.
- `src/shared/services/orsClient.js` — OpenRouteService directions/matrix client with `buildFallbackRoutes()` (curved polylines + `1.28x–1.58x` urban tortuosity) and `buildFallbackMatrix()`.
- `src/shared/services/geocoder.js` — OSM Nominatim geocoder with TTL cache and offline gazetteer (`FALLBACK_GAZETTEER`).
- `src/shared/services/spatialMatcher.js` — Pure-JS equirectangular metric projection (`matchChargersAlongRoute`, `routeBboxWithBuffer`, `projectPointToSegment`) replacing Shapely.
- `src/shared/services/routeGraph.js` — Pure-JS `computeTspStopOrder()` (nearest-neighbor open tour or fixed-end TSP) replacing NetworkX.
- `src/shared/services/durationModel.js` — `computeEffectivePowerKw()` and `estimateChargeDuration()` with piecewise CC-CV charging taper and plug-in overhead.
- `src/shared/services/ranking.js` — `scoreStation()` (`0–100`) and `selectPrimaryAndBackups()` with `+10` operator-diversity bonus.
- `src/shared/services/energyAdapter.js` — Pluggable energy adapter querying FastAPI `/energy/predict/conformal` or `/energy/predict` with `computeMathematicalFallback()`.
- `src/shared/services/feasibility.js` — `evaluateBatteryFeasibility()` checking arrival SOC against mandatory reserve and `+10%` preventive buffer.
- `src/shared/services/continuityStore.js` — Atomic JSON-persisted (`src/shared/data/continuity-state.json`) continuity state, approval, custody scan, and reset store.
- `src/shared/services/incidentStore.js` — Atomic JSON-persisted (`src/shared/data/incidents.json`) driver incident store with 30-minute TTL expiry, deduplication, and OCM overlay without upgrading static availability.
- *(Only in `origin/feature/backend-updates`)* `src/shared/db/mongo.js` & `src/shared/db/repositories.js` — MongoDB `MongoClient` connector, index initializer, CRUD repositories (`vehicles`, `orders`, `chargers`, `fleetPlans`, `chargingSchedules`, `incidents`, `telemetryLogs`), and automatic `in_memory_fallback`.
- *(Local `integrated` working tree)* `src/analytics/dataLoader.js`, `src/analytics/metrics.js`, `src/analytics/router.js` — Loads `data/past_trips.json` (or `data/past_trips.csv`), computes `MAE`/`MAPE`/`R²`, and serves `/analytics/*` endpoints.

#### Python Legacy ML & Battery Intelligence (`src/` — `.py` files, `scripts/`, `models/`, `outputs/`)
- `src/config.py` — Dataset paths, physical constants, and feature column definitions for legacy pipeline.
- `src/data_downloader.py` — Downloads/caches real eVED and battery SOH datasets.
- `src/telemetry_processor.py` — Cleans raw eVED GPS/BMS timeseries into driving segments and trips.
- `src/eda.py` — Generates 5 diagnostic EDA charts and `outputs/eda/eda_summary.json`.
- `src/train_models.py` — Trains trip-grouped `RandomForestRegressor` and `XGBRegressor`, exports `.joblib` models + `models/evaluation_metrics.json` & `models/model_metadata.json`.
- `src/energy_estimator.py` — Inference wrapper for legacy trained energy models.
- `src/battery_monitor.py` — `BatterySpec`, `calculate_remaining_usable_capacity()`, and honest `Measured SOH` vs. `Unavailable` display.
- `src/soc_predictor.py` — `DeliveryStop` and `SOCRoutePredictor` for multi-stop delivery SOC tracking with cargo-drop weight updates.
- `src/fleet_intelligence_service.py` — `EVBatteryIntelligenceService` unified facade for legacy Python callers.
- `src/voltroute_adapter.py` — Adapter formatting legacy ML responses for VoltRoute backend contracts.
- `scripts/demo_fleet_workflow.py` & `scripts/test_model_cli.py` — CLI demo and smoke-test scripts.
- `models/` — Saved legacy `best_energy_model.joblib`, `random_forest_energy_model.joblib`, `xgboost_energy_model.joblib`, `evaluation_metrics.json`, `model_metadata.json`.
- `outputs/` — EDA PNGs/JSON, model comparison/parity/residual PNGs, and `fleet_intelligence_demo_report.json`.

#### Advanced Hybrid EV Intelligence (`ml/advanced_ev_intelligence/`)
- `configs/settings.py` & `configs/runtime_config.json` — Feature flag `EVORA_ADVANCED_ML_ENABLED`, SI constants, 4 `VEHICLE_CLASS_PRIORS`, `TCODefaultConfig`, and `RESIDUAL_FEATURE_COLUMNS`.
- `physics/physics_model.py` — `resolve_vehicle_spec()`, `air_density_from_temp_c()`, and `estimate_segment_physics_energy()` (both 1-Hz trace Path A and segment-aggregated Path B).
- `online_adapter/kalman_adapter.py` — `OnlineVehicleKalmanAdapter` persisting per-vehicle `theta_vehicle` in `artifacts/vehicle_kalman_state.sqlite3` with strict telemetry quality gates and PII-safe ID hashing.
- `residual_model/hybrid_predictor.py` — `HybridPhysicsResidualPredictor` combining `theta_vehicle * E_physics + residual_xgb` and `check_training_domain()` OOD auditing.
- `conformal/conformal_quantile.py` — `ConformalQuantileEnergyPredictor` serving locally scaled split-conformal `90%` and `95%` conservative upper bounds (`compute_finite_sample_conformal_quantile`, `local_scale_sigma`).
- `battery_aging/aging_model.py` — `BatteryAgingPredictor` (monotonicity-constrained XGBoost across 5 Li-ion chemistries; rejects Na-ion/Zn-ion as `Not Calibrated`) and pack wear cost allocator.
- `tco/tco_optimizer.py` — `MultiObjectiveTCOOptimizer` scoring Electricity + Battery Wear + SLA Lateness across routes and outputting 4-way strategic winners.
- `api/router.py` & `api/schemas.py` — FastAPI app (`create_evora_app`), Pydantic v2 contracts, and routes for advanced ML + legacy compatibility.
- `api/compat_telemetry.py` — Serves real parquet telemetry (`open_ehgv_driving_intervals.parquet`, `open_ehgv_charging_tco.parquet`, `eved_energy_segments.parquet`), CC-CV charging progress, gateway telemetry, and `WS /monitor/replay/{truck_id}`.
- *(Local `integrated` working tree)* `api/voltguard_compat.py` — Alternative compatibility bridge for VoltGuard `/energy/predict` & `/battery/analyze` payloads.
- `api/express_energy_adapter.py` — Helper illustrating Express-to-FastAPI energy schema mapping.
- `training/` — Reproducible pipeline scripts: `download_datasets.py`, `inspect_datasets.py`, `preprocess_energy.py`, `preprocess_battery_aging.py`, `split_protocol.py`, `physics_model.py`, `kalman_adapter.py`, `train_residual_xgboost.py`, `train_quantile_model.py`, `calibrate_conformal.py`, `train_battery_aging.py`, `tco_optimizer.py`, `evaluate_all.py`, `export_models.py`, and `train_all.ps1`.
- `artifacts/` — Trained `.joblib` bundles (`hybrid_physics_residual_xgb.joblib`, `quantile_residual_xgb.joblib`, `conformal_calibration.joblib`, `battery_aging_xgb.joblib`, `energy_comparative_baselines.joblib`), `artifact_registry.json`, and `vehicle_kalman_state.sqlite3`.
- `data/manifests/` & `data/processed/` — `acquisition_log.json`, `dataset_manifest.json`, and 4 verified `.parquet` datasets.
- `evaluation/reports/` — `SCIENTIFIC_ENGINEERING_REPORT.md` and 6 JSON benchmark reports (`master_evaluation_report.json`, `conformal_coverage_report.json`, `kalman_adaptation_report.json`, `battery_aging_evaluation.json`, `physics_baseline_metrics.json`, `tco_evaluation_report.json`).

#### Legacy Microservice Branch (`origin/feature/battery-intelligence` → `battery-intelligence/`)
- `battery-intelligence/api/main.py` & `schemas.py` — Earlier FastAPI v2.0.0 (`VoltGuard Battery Intelligence`).
- `battery-intelligence/src/` — `preprocessing.py`, `train.py`, `evaluate.py`, `predict.py` (empirical `>=5` historical trips calibration), `battery.py`, `telemetry.py`, `commercial_fleet.py`, `live_monitor.py`.
- `battery-intelligence/datasets/raw/ehgv/*.csv` & `models/energy_model.pkl` — Raw CSVs for early eHGV prototype.

#### Frontend (`frontend/` — React 19 + TypeScript + Vite)
- `frontend/vite.config.ts` — Vite server/preview config proxying `/api/ops` → `8002`, `/api/ml` → `8003`, `/ws/ml` → `ws://127.0.0.1:8003`.
- `frontend/src/App.tsx` & `main.tsx` — Role-based router (`driver`, `admin`, `manager`), global providers, `VehicleInspectionDrawer`, `OperationalModals`.
- `frontend/src/styles/tokens.css`, `index.css`, `App.css` — Design tokens, Tailwind v4 styling, 3D marker & animation CSS.
- `frontend/src/types/voltguard.ts` — TypeScript domain interfaces (`DemoVehicle`, `ChargerStation`, `ChargingSessionSlot`, `RouteEvaluation`, etc.).
- `frontend/src/data/nagpurFixtures.ts` — Nagpur Central Depot, 5 fleet EVs (`EV-07`, `EV-01`, `EV-04`, `EV-12`, `EV-16`), 4 orders (`#1024`, `#1025`, `#1016`, `#1030`), 12 Nagpur chargers (`CS-12`, `CS-09`, `CS-19`, `CS-04`, `CS-01`, `CS-03`, `CS-06`, `CS-08`, `CS-11`, `CS-14`, `CS-15`, `CS-17`, `CS-21`, `CS-23` — 14 entries in `6c393fb`), initial 3-vehicle/2-bay charging conflict, and initial notifications.
- `frontend/src/context/AppStateContext.tsx` — Central state orchestrator, `BroadcastChannel` multi-tab sync between Manager and Driver windows, backend API calls, and OCM charger merging.
- `frontend/src/api/` — Typed Axios/fetch clients: `client.ts`, `routing.ts`, `charging.ts`, `resilience.ts`, `battery.ts`, `telemetry.ts`, `optimization.ts`, `continuity.ts`, and (local) `analytics.ts`.
- `frontend/src/components/` — `AppShell.tsx` (top/side nav, role switcher, incident badge, modal triggers), `EvoraLogo.tsx`, `NagpurMap.tsx` (Leaflet multi-tile map, clustering, 3D-shaded rotating EV SVGs, headlight beams, route overlays, range ring), `SimulationPlaybackBar.tsx` (play/pause/scrub/1x–8x speed/follow/saved replay compare), `ProvenanceBadge.tsx`, `VehicleInspectionDrawer.tsx`, `OperationalModals.tsx`.
- `frontend/src/components/qr/` — `QrScanner.tsx` (`jsqr` camera/image upload scanner), `qrCodec.ts`, `DemoLabel.tsx`.
- `frontend/src/components/ui/` — Reusable primitives (`EmptyState.tsx`, `ErrorState.tsx`, `Metric.tsx`, `PageHeader.tsx`, `Sheet.tsx`, `StatusBadge.tsx`).
- `frontend/src/components/analytics/PastTripsAnalyticsSection.tsx` *(local working tree)* — Interactive Past Trips prediction accuracy, fleet summary, charging timeline, and tariff cost savings charts.
- `frontend/src/features/continuity/` — `ContinuityPanel.tsx`, `PlanComparison.tsx`, `CustodyTimeline.tsx`, `engine.ts`, `engine.test.ts`, `reducer.ts`, `scenario.ts`, `types.ts`.
- `frontend/src/features/incidents/` — `IncidentDrawer.tsx`, `reportReducer.ts`, `reportReducer.test.ts`, `types.ts`.
- `frontend/src/pages/` — `CommandCenterPage.tsx`, `ExecutiveOverviewPage.tsx`, `FleetPage.tsx`, `DispatchPage.tsx`, `ChargingPage.tsx`, `ResilienceLabPage.tsx`, `AnalyticsPage.tsx`, `DriverDashboardPage.tsx`.
- `frontend/src/utils/` — `pathReplay.ts` (1,006 lines of haversine route resampling, azimuth bearing, SOC curve interpolation, saved replay persistence), `pathReplay.test.ts`, `numberInput.ts`.

#### Tests & Datasets (`tests/`, `data/`)
- `tests/core.test.js` — Node unit tests (spatial matcher, CC-CV duration model, ranking diversity, greedy/TSP graph, multi-bay scheduler, reliability, optimization, outage simulation).
- `tests/api.test.js` — Express HTTP integration tests.
- `tests/continuity.test.js` — Continuity evaluation, approval/409 conflicts, atomic QR custody state machine, incident TTL/dedup, Nagpur geocoding/handoff preview.
- `tests/analytics.test.js` *(local working tree)* — Regression metrics and `/analytics/*` endpoint tests.
- `tests/test_battery_intelligence.py` — Legacy ML/battery/SOC unit & integration tests.
- `ml/advanced_ev_intelligence/tests/test_advanced_ev_intelligence.py` — Advanced ML unit/integration tests (physics, Kalman rejection gates, conformal coverage, aging monotonicity/domain rejection, TCO, FastAPI endpoints).
- `data/past_trips.json` *(local working tree)* — 200-trip simulated historical evaluation dataset (`train`/`test` splits, peak/offpeak tariffs).

---

## 3. Technology Stack and Why Each Technology Is Used

| Layer | Technology | Version / Spec | Why It Is Used |
| --- | --- | --- | --- |
| **Frontend UI** | React + TypeScript | `react ^19.3.1`, `typescript ~7.0.2` | Strong compile-time typing for complex telemetry, route GeoJSON, and custody state machines; reactive multi-role UI switching. |
| **Build & Proxy** | Vite + Tailwind CSS v4 | `vite ^8.4.3`, `@tailwindcss/vite ^4.3.5` | Instant HMR and unified `/api/ops`, `/api/ml`, `/ws/ml` dev/preview proxy eliminating browser CORS issues across 3 local ports. |
| **Geospatial Map** | Leaflet + `react-leaflet` | `leaflet ^1.9.4`, `react-leaflet ^5.0.0` | Lightweight, offline-tile-friendly interactive mapping with custom rotating `L.divIcon` 3D EV SVGs, clustering, and route polylines without paid Mapbox tokens. |
| **Data Visualization** | Recharts | `^3.11.3` | Composable responsive SVG charts for battery SOC curves, MAE/RMSE comparisons, Gantt charging timelines, and cost savings. |
| **Field QR Ops** | `qrcode` + `jsqr` | `qrcode ^1.5.4`, `jsqr ^1.4.0` | Client-side QR label generation and real camera/image QR decoding for driver parcel handoff (`EVORA:ORDER-1024`) and charger outage scans (`EVORA:CHARGER:CS-12`). |
| **Operations Backend** | Node.js + Express | Node ESM, `express ^4.21.2` | Non-blocking I/O orchestrator for external API fan-out (ORS, OCM, Nominatim, FastAPI ML), pure-JS spatial/graph algorithms, and zero-dependency `node:test` execution. |
| **Database (Branch)** | MongoDB (`feature/backend-updates`) | `mongodb ^6.12.0` | Document persistence for fleet plans, vehicles, orders, incidents, and telemetry logs with seamless `in_memory_fallback` when offline. |
| **ML & Battery Engine** | Python + FastAPI + Uvicorn | Python `3.11`, FastAPI, Pydantic v2 | Native Python ML ecosystem (`scikit-learn`, `xgboost`, `pandas`, `numpy`, `joblib`), automatic OpenAPI `/docs`, and native WebSocket replay streaming. |
| **Physics & ML Models** | XGBoost + Split-Conformal + SQLite | `xgboost`, `scikit-learn 1.7.2`, `sqlite3` | Gradient-boosted trees handle tabular non-linearities (residual energy, quantiles, monotonic aging) while SQLite provides zero-server ACID persistence for per-vehicle Kalman states. |
| **Routing & Chargers** | OpenRouteService, Nominatim, OCM, OCPI 2.2.1 | REST / GeoJSON | Real road routing/matrices, free OSM geocoding, global static charger metadata (OCM), and optional live EVSE status (OCPI) with strict offline fallbacks. |

---

## 4. System Architecture and Architecture Diagram

### 4.1 Integrated 3-Service Runtime Architecture

```mermaid
flowchart LR
    subgraph Client["Browser Client — Port 5173 (feature/voltguard-frontend)"]
        UI["React 19 + TypeScript SPA\nManager | Admin | Driver Modes\nBroadcastChannel Multi-Tab Sync"]
        MAP["NagpurMap (Leaflet + 3D SVG EVs)\npathReplay.ts + SimulationPlaybackBar"]
        CONT["Continuity UI + QR Scanner\n(Plan A Charge vs Plan B Relay)"]
    end

    subgraph Ops["Service A: Operations & Routing API — Port 8002 (Node.js + Express ESM)"]
        AR["administratorRouter\n(/fleet/*, /routes/reliability,\n/resilience/*, /charging/schedule,\n/continuity/*, /ml/*)"]
        DR["driverRouter\n(/routes/*, /chargers/*,\n/chargers/incidents/*)"]
        AN["analyticsRouter (local integrated)\n(/analytics/*)"]
        EA["energyAdapter.js\n(ML HTTP client + math fallback)"]
        STORE["Persistence Layer\nJSON atomic stores (continuity-state.json, incidents.json)\n[+ MongoDB + in-memory fallback in feature/backend-updates]"]
    end

    subgraph ML["Service B: Advanced Hybrid ML & Battery Engine — Port 8003 (Python FastAPI)"]
        FAPI["FastAPI Router + compat_telemetry.py\n(/energy/predict/*, /battery/*,\n/fleet/tco/evaluate, /commercial/*, WS /monitor/replay)"]
        PIPE["Physics + Residual XGBoost\n+ Split-Conformal CQR\n+ BatteryLife Aging + TCO"]
        KDB[("SQLite Kalman DB\nvehicle_kalman_state.sqlite3")]
        PARQ[("Real-World Parquet & Joblib\nOpen-eHGV · eVED · BatteryLife")]
    end

    EXT["External Geo & Charger APIs\nOpenRouteService (ORS) · OSM Nominatim\nOpen Charge Map (OCM) · Optional OCPI 2.2.1"]

    UI -->|"/api/ops/*"| AR
    UI -->|"/api/ops/*"| DR
    UI -->|"/api/ops/analytics/*"| AN
    UI -->|"/api/ml/* & /ws/ml/*"| FAPI
    AR --> EA
    EA -->|"HTTP POST /energy/predict/conformal"| FAPI
    EA -.->|"Timeout / Offline fallback"| EA
    AR & DR --> STORE
    AR & DR -->|"With offline gazetteer, tortuosity & OCM snapshot fallbacks"| EXT
    FAPI --> PIPE
    PIPE <--> KDB
    PIPE --> PARQ
```

### 4.2 Branch Evolution Architecture
```mermaid
flowchart TD
    B1["feature/battery-intelligence\nEarly FastAPI v2.0 + battery-intelligence/ + eHGV CSVs"] --> B2["ml-battery-intelligence\nRoot src/ + Flask api_server.py + eVED RF/XGBoost"]
    B2 --> B3["opti-battery-intelligence\nml/advanced_ev_intelligence/ (Physics+XGB+CQR+Kalman+Aging+TCO)"]
    B4["feature/backend-updates\nNode.js Express ESM (Admin + Driver + Shared + MongoDB)"] --> B5["backup/evora-integrated\nMulti-dir Monorepo (backend/, battery-service/, ml-hybrid-suite/, frontend/)"]
    B3 --> B5
    B5 --> B6["backup/evora-final-integrated (0ed8b82)\nUnified Root + Continuity + Incidents + compat_telemetry.py"]
    B6 --> B7["feature/voltguard-frontend (6c393fb)\n3D EV Tracking + pathReplay.ts + 14 Nagpur Chargers + Outage Recovery Fix"]
    B7 --> B8["Local integrated Working Tree\n+ Past Trips Analytics (/analytics/*) + voltguard_compat.py"]
```

---

## 5. Frontend, Backend, API, and Database Implementation

### 5.1 Frontend Implementation (`frontend/src/`)
- **Role-Based Navigation (`App.tsx` & `AppShell.tsx`):**
  - **Manager Mode (`/`):** Full 8-route workspace: Command Center (`/`), Executive Overview (`/executive`), Fleet & Battery (`/fleet`), Route & Dispatch (`/dispatch`), Charging Hub (`/charging`), Resilience Lab (`/resilience`), Analytics (`/analytics`), and embedded Driver View (`/driver`).
  - **Administrator Mode (`/executive`):** Executive KPIs, fleet cost/energy comparison chart, and Continuity custody audit trail; `/analytics` also accessible.
  - **Driver Mode (`DriverDashboardPage.tsx`):** Mobile-first 4-tab layout (`Today`, `Map`, `Scan`, `Profile`) supporting instant active-driver switching between **EV-07 (Sanket Patil)** and **EV-12 (Sneha Patil)**, stationary safety checkbox confirmation, real `jsqr` camera/file QR scanning, manual ID fallback, charger outage reporting (`EVORA:CHARGER:CS-12`), and parcel handoff (`EVORA:ORDER-1024`).
- **3D EV Tracking & Path Replay (`NagpurMap.tsx`, `pathReplay.ts`, `SimulationPlaybackBar.tsx`):**
  - `realisticEvVanSvg()` renders top-down 3D-shaded commercial EV vans with linear gradients, tires, wing mirrors, cargo roof ridges, brake/LED accent strips, and optional directional headlight beams rotated smoothly to `headingDeg`.
  - `pathReplay.ts` implements arc-length distance parameterization (`computeBearingDeg`, `sanitizeRouteCoords`, `buildSavedRun`, SOC curve interpolation, event marker triggers) and persists up to 8 saved simulation runs in `localStorage` (`evora_resilience_saved_runs_v1`) for side-by-side ghost-line comparison.
- **Multi-Tab Sync:** `AppStateContext.tsx` broadcasts state updates over `BroadcastChannel("evora_ops_sync")` (and syncs Continuity + Incidents with the Express backend) so actions in a Driver tab immediately reflect in the Manager Command Center.

### 5.2 Node.js Operations & Analytics Backend (`src/` JS)
- **Complete Express API Surface (`127.0.0.1:8002`):**

| Group | Method & Route | Handler / Behavior |
| --- | --- | --- |
| **System** | `GET /`, `GET /health` | Service metadata, endpoint directory, `{ status: "ok" }` |
| **Administrator** | `POST /fleet/optimize` | Geocodes orders, evaluates routes per `(vehicle, order)`, solves assignment, schedules charging |
| **Administrator** | `POST /routes/reliability` | Returns candidate route evaluations, `energy_source`, `recommended_route_id`, `0–100` resilience scores |
| **Administrator** | `POST /resilience/simulate` | Evaluates impact of `failed_station_ids` (`unaffected`, `rerouted_to_backup`, `stranded`) |
| **Administrator** | `POST /fleet/replan` | Retains unaffected assignments, replans disrupted trips excluding failed chargers, rebuilds charging schedule |
| **Administrator** | `POST /charging/schedule` | Runs conflict-free multi-bay calendar scheduler + peak concurrent bay utilization |
| **Continuity** | `GET /continuity/state` | Returns persisted continuity revision, evaluation, custody events, manifests, and active incidents |
| **Continuity** | `POST /continuity/evaluate` | Validates scenario inputs (`queue`, `soc`, `weight`, `energyFactor`) and returns Plan A vs. Plan B metrics |
| **Continuity** | `POST /continuity/approve` | Locks approved plan (`409` if already approved; `422` if infeasible/late) and increments revision |
| **Continuity** | `POST /continuity/custody/scan` | Executes atomic custody transition (`approved → released → transferred`) |
| **Continuity** | `POST /continuity/reset` | Resets continuity scenario to initial draft state |
| **Driver** | `POST /routes/plan-with-charging` | Integrated candidate routes + corridor chargers + detours + optional bay schedule |
| **Driver** | `POST /routes/alternatives` | Geocodes origin/destination/waypoints and returns candidate GeoJSON routes |
| **Driver** | `POST /routes/matrix` | Pairwise distance/duration matrix + TSP stop ordering |
| **Driver** | `POST /routes/detour` | Computes baseline vs. `origin → charger → destination` stopover extra km/min |
| **Driver** | `POST /routes/handoff-preview` | Computes road routes & ETAs for EV-07 and EV-12 meeting at Wardha Corridor Hub |
| **Driver** | `GET /chargers` | Queries OCM (or snapshot) by `lat/lon/radius_km` or `bbox`, applies OCPI live & active incident overlays |
| **Driver** | `POST /chargers/along-route` | Projects chargers onto route polyline within `corridor_km`, computes CC-CV charge time, ranks primary + backups |
| **Incidents** | `GET/POST /chargers/incidents`, `POST .../resolve`, `POST .../reset` | Records/dedupes driver-reported `working`/`failed`/`queue_delay` reports (30-min expiry) |
| **ML Proxy** | `GET /ml/status`, `POST /battery/aging/predict`, `POST /fleet/tco/evaluate`, `POST /vehicle-adaptation/update`, `POST /battery/analyze` | Bridges to FastAPI (`8003`), with local deterministic battery capacity fallback on `/battery/analyze` |
| **Analytics (local)** | `GET /analytics/prediction-accuracy`, `/fleet-summary`, `/charging-timeline`, `/cost-comparison` | Evaluates `data/past_trips.json` (`150` test / `50` train) EVora vs. fixed-range & naive vs. tariff-optimized costs |

### 5.3 Python ML & Battery Intelligence Backend (`ml/advanced_ev_intelligence/` + `api_server.py`)
- **Primary FastAPI Service (`127.0.0.1:8003`):**
  - **Core/Advanced Endpoints:** `GET /health`, `GET /model/info`, `GET /ml/advanced/status`, `POST /energy/predict` (dual legacy + VoltGuard schema), `POST /energy/predict/hybrid`, `POST /energy/predict/conformal`, `POST /battery/analyze` (dual legacy + VoltGuard schema), `POST /battery/aging/predict`, `POST /fleet/tco/evaluate`, `POST /vehicle-adaptation/update`.
  - **Charging, Telemetry & Replay (`compat_telemetry.py`):** `POST /charging/estimate`, `POST /monitor/charging/progress`, `POST /monitor/telemetry`, `GET /monitor/telemetry/{vehicle_id}/latest`, `GET /vehicles`, `GET /telemetry/{vehicle_id}`, `GET /vehicles/{vehicle_id}/summary`, `GET /commercial/vehicles`, `GET /commercial/{truck_id}/{battery|telemetry|energy-history|summary|charging}`, `POST /commercial/{truck_id}/analyze`, `WS /monitor/replay/{truck_id}`.
- **Legacy Flask Server (`ml-battery-intelligence:api_server.py`):** Exposes `/api/health`, `/api/metrics`, `/api/soh-registry`, `/api/predict-energy`, `/api/battery-capacity`, `/api/predict-route-soc`, `/api/analyze-telemetry`.

### 5.4 Database & Persistence Implementation Across Branches
1. **MongoDB + Automatic In-Memory Fallback (`origin/feature/backend-updates` only — `src/shared/db/mongo.js` & `repositories.js`):**
   - Uses official `mongodb ^6.12.0` driver connecting to `settings.mongodbUri` (`settings.mongodbDbName`).
   - Creates unique/compound indexes on `vehicles.vehicle_id`, `orders.order_id`, `chargers.id`, `incidents.incident_id`, `fleet_plans.created_at`, `charging_schedules.created_at`, `telemetry_logs.{vehicle_id, recorded_at}`.
   - If MongoDB is unreachable, `getCollection(name)` transparently delegates to `getMemoryCollection(name)` (an in-memory `Map` supporting `find`, `findOne`, `insertOne`, `upsertOne`, `deleteOne`) and reports `storage_mode: "in_memory_fallback"` in `getDbStatus()`.
2. **SQLite Online Kalman State Database (`ml/advanced_ev_intelligence/artifacts/vehicle_kalman_state.sqlite3`):**
   - Persists per-vehicle efficiency multiplier $\theta_v$, uncertainty $\sigma_\theta$, verified trip count, and `adaptation_status` (`cold_start` / `calibrating` / `calibrated`) across restarts.
3. **Atomic File-Backed JSON Stores (`integrated` / `feature/voltguard-frontend`):**
   - `src/shared/data/continuity-state.json` (`continuityStore.js`) and `src/shared/data/incidents.json` (`incidentStore.js`) write via `.tmp` + `fs.renameSync` for crash-safe persistence (disabled during `NODE_TEST_CONTEXT` / `NODE_ENV === "test"`).
4. **Parquet & JSON/CSV Data Files:**
   - `ml/advanced_ev_intelligence/data/processed/*.parquet` (`open_ehgv_driving_intervals`, `open_ehgv_charging_tco`, `eved_energy_segments`, `batterylife_li_ion_aging`).
   - `data/past_trips.json` (`200` trips) / optional `data/past_trips.csv` for Past Trips Analytics.

---

## 6. Complete Project Workflow and Data Flow

### Workflow 1: Fleet Dispatch & Charging Schedule (`/dispatch`, `/charging`)
1. Manager defines fleet vehicles, delivery orders, corridor radius, and traffic factor in `DispatchPage.tsx`.
2. React calls `POST /api/ops/fleet/optimize` (proxied to Node `8002`).
3. `fleetOptimizer.js` geocodes locations via `geocoder.js` (Nominatim → offline gazetteer), filters payload feasibility, and invokes `evaluateCandidateRoutes()` per `(vehicle, order)`.
4. For each candidate route polyline from `orsClient.js`, `energyAdapter.js` calls FastAPI `POST /energy/predict/conformal` (`8003`). FastAPI computes longitudinal physics energy $E_{\text{phys}}$, applies SQLite Kalman $\theta_v$ + residual XGBoost, and returns CQR `conservative_energy_kwh` + OOD audit (`within_training_range`).
5. `spatialMatcher.js` projects OCM/OCPI chargers onto the route corridor; `detour.js` computes stopover km/min; `durationModel.js` computes CC-CV charge time; `ranking.js` selects primary + operator-diverse backup stations; `reliability.js` computes the `0–100` Resilience Score.
6. `solveAssignment()` matches vehicles to orders, and `buildChargingSchedule()` assigns non-overlapping charging bays with turnaround buffers, pushing overflow vehicles (e.g., `EV-07` at congested `CS-12`) to backup `CS-09`.

### Workflow 2: Live Outage → Resilience Simulation → Continuity Hub Relay (`/driver` ↔ `/resilience`)
1. Driver of `EV-07` (at `31% SOC` on Order `#1024` to MIHAN) switches to Driver Mode, scans/enters `EVORA:CHARGER:CS-12`, and submits a `failed` report (`POST /chargers/incidents`).
2. `incidentStore.js` stores the 30-min active incident and overlays `driver_reported_status: "unavailable"` on `CS-12` (never overwriting `availability_source`). `BroadcastChannel` + polling alert the Manager UI (`IncidentDrawer`).
3. Manager opens `/resilience` and runs `POST /resilience/simulate` + `POST /fleet/replan` (showing `Original` vs. `Disrupted` vs. `Recovery` metrics and animated 3D EV path replay).
4. Manager inspects the embedded **EVora Continuity Panel** (`POST /continuity/evaluate`):
   - **Plan A (Wait & Charge at `CS-09`):** `25 min` backup queue + charging → `EV-07` misses Order `#1024` `14:55 IST` deadline (`₹300` penalty).
   - **Plan B (Authorized Hub Relay with `EV-12`):** `EV-07` meets `EV-12` (`91% SOC` / `70%` scenario default) at Wardha Corridor Hub at `14:18 IST`, performs a `5 min` QR handoff (`₹40`), and `EV-12` delivers both `#1024` and `#1025-B` on time.
5. Manager clicks **Approve Plan B** (`POST /continuity/approve`, locking `revision` and setting `custody_state: "approved"`).
6. Driver `EV-07` checks the stationary safety box and scans `EVORA:ORDER-1024` (`action: "release"`) → `custody_state: "released"`. Driver `EV-12` checks stationary and scans `EVORA:ORDER-1024` (`action: "accept"`) → `custody_state: "transferred"`, atomically updating manifests and resolving the `CS-12` incident.

### Workflow 3: Real-World Telemetry Replay & Online Kalman Calibration (`/fleet`)
1. Manager selects `Open-eHGV` Truck A (`540 kWh` Renault E-Tech T) or Truck B (`265 kWh` Renault D Wide Z.E.) in `FleetPage.tsx`.
2. Frontend opens WebSocket `/ws/ml/monitor/replay/{truck_id}` (proxied to FastAPI `8003`).
3. `compat_telemetry.py` streams timestamped driving intervals from `open_ehgv_driving_intervals.parquet` at selectable playback speed (`120x`, `240x`, `600x`).
4. On completed trips, `POST /vehicle-adaptation/update` validates energy measurement provenance and updates $\theta_v$ in `vehicle_kalman_state.sqlite3`.

---

## 7. Important Code, Functions, Classes, and Algorithms

### 7.1 Backend Routing, Charging & Fleet Algorithms (Node.js)
1. **0–100 Route Resilience Score (`src/administrator/services/reliability.js`):**
   - Battery margin: `0–30 pts`
   - Reachable backup diversity: `0–25 pts` (`0` backups with primary = `6`, `1` backup = `16`, `2+` backups = `25`)
   - Detour efficiency: `0–20 pts` (linear decay to `0` at `15 km` detour)
   - Deadline buffer: `0–15 pts` (`0` if deadline exceeded)
   - Operational confidence: `0–10 pts` (`10` for `ocpi_live`, `7.5` for OCM `operational`, `2` otherwise)
2. **Station Scoring & Operator Diversity (`src/shared/services/ranking.js` — `scoreStation`, `selectPrimaryAndBackups`):**
   - Weighted sum: Proximity `35 pts` + Effective power (`min(eff_kw/120, 1) * 30`) + Operational status `20 pts` + Verified OCPI live availability `10 pts` + Multi-bay redundancy `5 pts`.
   - Backup selection adds a **`+10` tie-break boost** if `candidate.operator !== primary.operator`, preventing single-network outages from eliminating backups.
3. **Piecewise CC-CV Charging Duration (`src/shared/services/durationModel.js` — `estimateChargeDuration`):**
   - `effectivePowerKw = min(connector.power_kw, vehicleMaxPowerKw)` (falls back to `min(7.4, vehicleLimit)` if `power_kw` missing).
   - Multiplies by `chargerEfficiency` (`0.90`) and applies piecewise speed factors: DC `[0–80%: 1.0, 80–90%: 0.55, 90–100%: 0.25]`; AC `[0–90%: 1.0, 90–100%: 0.65]`, plus `2.0 min` plug-in overhead.
4. **Conflict-Free Multi-Bay Scheduler (`src/administrator/services/scheduler.js` — `buildChargingSchedule`):**
   - Sorts jobs by `(priority ASC, latest_departure_time ASC, arrival_time ASC)`.
   - Scans `bayCalendar` per `(stationId|connectorType|slotIdx)` via `findEarliestSlotStart()` enforcing `turnaround_buffer_min` (`5 min` default) between sessions, counting `conflicts_prevented`, and computing peak concurrency via sweep-line delta events (`computePeakConcurrency`).
5. **Spatial Corridor Projection & TSP (`spatialMatcher.js`, `routeGraph.js`):**
   - `matchChargersAlongRoute()` projects `[lon, lat]` onto a local tangent plane (`111.32 km/deg` lat, `cos(lat)` lon scaling) and computes orthogonal distance to each polyline segment + cumulative distance along route.
   - `computeTspStopOrder()` solves multi-stop routing via nearest-neighbor over the ORS (or fallback) duration matrix (`nearest_neighbor_open_tour` / `nearest_neighbor_fixed_end`).
6. **Greedy Fleet Assignment (`fleetOptimizer.js` — `solveAssignment`):**
   - Ranks `(vehicle, order)` pairs by `pairUtility = (6 - priority) * 40 + resilience_score - 0.4 * energy_kwh - 0.8 * extra_detour_km` and greedily assigns up to `max_orders_per_vehicle`.

### 7.2 Continuity Decision Engine & Atomic Custody State Machine (`continuityService.js` & `engine.ts`)
- **Decision Evaluation (`evaluateContinuity`):**
  - Validates `queue ∈ [0, 90]`, `soc ∈ [0, 100]`, `weight ∈ (0, 400]`, `energyFactor ∈ [1, 1.5]`.
  - Uses `cap = 21.6 kWh`, `reserve = 2.16 kWh (10%)`, `initialA = 31%`, `due = [55, 75]` min after `14:00 IST`.
  - Computes total cost: `(energy / 0.9) * 10 + driverMinutes * 1.5 + handling (₹40 for relay) + missed * 300`, energy traces along every leg, feasibility checks (reserve safety + `EV-12` `500 kg` payload cap), and ranks feasible zero-miss plans.
- **Atomic Custody State Machine (`custodyTransition`):**
  - States: `draft` → `approved` → `released` → `transferred`.
  - Guards: requires `approvedPlan === "relay"`, `stationaryConfirmed === true`, `expectedRevision === approvedRevision`, exact parcel code `EVORA:ORDER-1024`, `EV-07` for `release`, and `EV-12` for `accept`. Rejects stale tabs (`409`), unconfirmed motion (`422`), wrong driver (`403`), or wrong QR code (`422`).

### 7.3 Longitudinal Physics, Kalman, Conformal & Aging Core (Python)
1. **`estimate_segment_physics_energy` (`physics_model.py`):**
   - Air density adjusted by ideal gas law (`air_density_from_temp_c`).
   - Cold drivetrain penalty (`1 - 0.0035 * max(0, 15 - T_pack)`) and BMS regen derating above `88%` SOC or below `8°C`.
   - Computes rolling resistance $C_{rr} m g \cos\theta \, d$, aerodynamic drag $\frac{1}{2}\rho C_d A (v_{\text{rel}}^2 + \sigma_v^2) d$, grade work $m g (\Delta h_{\text{up}} - \Delta h_{\text{down}})$, and rotational-inertia-adjusted PKE acceleration work ($1.04 m$), subtracting drag **once** before regenerative power-capped braking recovery so downhill/braking regen is never double-counted.
2. **`OnlineVehicleKalmanAdapter` (`kalman_adapter.py`):**
   - Rejects observations if `is_synthetic_or_predicted`, `counter_frozen_or_corrupted`, `telemetry_stale_or_gapped`, `energy_measurement_source` is unverified, `distance_km <= 0.1`, or observed Wh/km violates `CLASS_WH_PER_KM_BOUNDS`.
   - Performs 1D Kalman update on $\theta_v \in [0.65, 1.55]$ with process variance $Q = 0.0004$.
3. **`ConformalQuantileEnergyPredictor` (`conformal_quantile.py`):**
   - Locally scaled split-conformal calibration (`local_scale_sigma`) with exact finite-sample quantile $\lceil (n+1)(1-\alpha)\rceil / n$, stratified by `vehicle_class` when $n_{\text{cal}} \ge 30$ (pooled fallback otherwise), plus `check_training_domain()` OOD flags (`±5%` tolerance around observed feature bounds).
4. **`BatteryAgingPredictor` & `MultiObjectiveTCOOptimizer` (`aging_model.py`, `tco_optimizer.py`):**
   - Enforces `monotone_constraints` (`equivalent_full_cycles` non-decreasing fade) in XGBoost; returns `calibrated: False` (`Not Calibrated`) for Na-ion/Zn-ion.
   - Allocates incremental trip pack wear cost via `(trip_fade_pct / (100 - eol_soh_threshold_pct)) * pack_replacement_cost` and sums grid electricity + pack wear + SLA penalty across candidate routes.

### 7.4 Frontend 3D Replay & Analytics Utilities
- **`pathReplay.ts`:** Sanitizes GeoJSON `[lon, lat]` coordinates, computes forward azimuth (`computeBearingDeg`), splits traveled vs. remaining segments by state (`normal`, `charging_reroute`, `breach`), and interpolates 3D EV positions/SOC/status.
- **`src/analytics/metrics.js` (`computeRegressionMetrics`):** Computes MAE (kWh), MAPE (%), and $R^2$ over held-out test trips (`data/past_trips.json`).

---

## 8. AI/ML Models and Their Actual Implementation

### 8.1 Real-World Datasets & Zero-Synthetic-Data Policy
Verified from `ml/advanced_ev_intelligence/data/manifests/dataset_manifest.json` and `evaluation/reports/SCIENTIFIC_ENGINEERING_REPORT.md`:
1. **VED / eVED (University of Michigan, Apache-2.0):** `2,028,440` raw timeseries rows + `27` static EV/PHEV vehicles (`3` BEVs, `24` PHEVs; ICE excluded) → `351` non-overlapping pure-electric segments across `22` vehicles (energy integrated via $E = \int \frac{-V \cdot I}{3.6 \times 10^6}\,dt$).
2. **Open-eHGV v1.1 (CC BY 4.0):** `2` commercial electric trucks (**Truck A**: Renault E-Tech T 42t tractor, `540 kWh`; **Truck B**: Renault D Wide Z.E. rigid, `265 kWh`) over `12` days (`~2,533 km`) → `79` verified driving intervals (`counter_reliable == True`) and `37` depot charging sessions (`28` priced; tariff reconciliation MAE = `£0.00311`; median charger-to-battery efficiency = `97.33%`).
3. **BatteryLife Standardized Li-Ion Cohorts (Zenodo `19688272`):** `143` unique Li-ion cells (`6,435` checkpoints) across `6` cohorts (`CALB` 27, `CALCE` 13, `HNEI` 14, `MICH_EXP` 18, `SNL` 61, `UL_PUR` 10) and `5` chemistries (`LCO`, `LFP`, `NCA`, `NMC`, `NMC_LCO`); `NA-ion` and `ZN-coin` excluded.
4. **Access-Gated Datasets Documented Without Substitution:** `KU Leuven RDR` (SAML2 SSO), `DOE Livewire 220EV`, and `MIT 61,598-truck` (aggregate only) were audited and excluded rather than replaced with synthetic data.

### 8.2 Exact Validated Benchmark Results (`master_evaluation_report.json`, Model `1.0.0-evora-hybrid`)

**Chronological & Vehicle-Holdout Split:** `train = 215`, `cal = 71`, `test_known = 64`, `test_unseen = 80` (`EHGV-TRUCK-B`, `EVED-V10`, `EVED-V443`, `EVED-V537`), `test_all = 144`.

#### Energy Model Benchmarks
| Split | Model | MAE (kWh) | RMSE (kWh) | $R^2$ | Bias (kWh) |
| --- | --- | ---: | ---: | ---: | ---: |
| `test_known` (`n=64`) | Physics-only | 0.7395 | 2.0541 | 0.9809 | -0.5108 |
| `test_known` (`n=64`) | Linear Regression | 0.9350 | 2.1695 | 0.9787 | +0.4444 |
| `test_known` (`n=64`) | Direct XGBoost | 1.3196 | 4.2392 | 0.9186 | -0.5111 |
| `test_known` (`n=64`) | **Hybrid Physics + Residual XGB** | **0.4250** | **1.1968** | **0.9935** | **-0.0448** |
| `test_unseen` (`n=80`) | Physics-only | 1.3148 | 2.8895 | 0.8694 | -0.9201 |
| `test_unseen` (`n=80`) | Linear Regression | 2.1359 | 2.8217 | 0.8754 | +1.0754 |
| `test_unseen` (`n=80`) | Direct XGBoost | 2.3858 | 5.4178 | 0.5407 | +1.7406 |
| `test_unseen` (`n=80`) | **Hybrid Physics + Residual XGB** | **0.9320** | **2.3734** | **0.9119** | **-0.2611** |
| `test_all` (`n=144`) | **Hybrid Physics + Residual XGB** | **0.7067** | **1.9406** | **0.9718** | **-0.1650** |

#### Split-Conformal Quantile Coverage (`conformal_quantile_evaluation`)
- **90% Nominal Level (`alpha=0.10`):**
  - Combined `test_all` (`n=144`): `86.81%` empirical coverage (`89.06%` known, `85.0%` unseen), mean interval width `0.8826 kWh`.
  - Light/Passenger EVs (`n=110`): **`96.36%` coverage** (`96.15%` passenger BEV, `96.43%` PHEV electric mode), mean width `0.170 kWh`.
  - Heavy Commercial eHGV (`n=34`, cold-start `EHGV-TRUCK-B`, `n_cal=11 < 30` pooled fallback): `55.88%` coverage (explicitly flagged in report).
- **95% Nominal Level (`alpha=0.05`):**
  - Combined `test_all` (`n=144`): `88.19%` empirical coverage (`90.62%` known, `86.25%` unseen), mean interval width `1.005 kWh`.
  - Light/Passenger EVs (`n=110`): **`98.18%` coverage** (`100.0%` passenger BEV, `97.62%` PHEV), mean width `0.227 kWh`.

#### Online Kalman, Battery Aging & Legacy Models
- **Online SQLite Kalman (`n=80` unseen trips):** Posterior $\sigma_\theta$ narrowed from `0.120` to `0.0925–0.1198`; overall unseen RMSE improved `2.3734 → 2.3529 kWh` (note: MAE shifted `0.9320 → 1.0560 kWh` due to Truck B `theta` drift to `1.0691`), and 5/5 invalid/synthetic/frozen telemetry rejection gates passed.
- **Monotonic BatteryLife Aging (`111` train cells / `32` held-out test cells = `1,440` samples):** Held-out test `MAE = 2.981%`, `RMSE = 4.6489%`, `R² = 0.8571` (`5-fold GroupKFold R² = 0.8164`). By chemistry: `NMC` `R²=0.7533`, `NMC_LCO` `R²=0.9615`, `LCO` `R²=0.7713`, `NCA` `R²=0.6679`, `LFP` `R²=0.5528`.
- **Legacy Member 3 Baseline (`models/evaluation_metrics.json`, `486` eVED segments / `175` trip groups):** Selected `xgboost` (`MAE = 0.10504 kWh`, `RMSE = 0.17618 kWh`, `R² = 0.80717`).

---

## 9. Installation, Configuration, and Execution Instructions

### 9.1 Prerequisites
- **Node.js** `v20+` (tested on `v25.8.1`) & `npm`
- **Python** `3.11` with virtual environment (`.venv`)
- *(Optional)* External keys for live road routing / live OCM chargers / MongoDB (`feature/backend-updates` only)

### 9.2 Environment Configuration (`.env`)
Copy `.env.example` to `.env` and ensure aligned ports:
```ini
PORT=8002
OCM_API_KEY=<your-openchargemap-key-or-empty-for-snapshot>
ALLOW_FALLBACK_SNAPSHOT=true
ORS_API_KEY=<your-openrouteservice-key-or-empty-for-fallback>
ALLOW_ROUTE_FALLBACK=true
OCPI_LOCATIONS_URL=
OCPI_AUTH_TOKEN=

# Must match FastAPI ML port 8003! (Note: .env.example on some branches defaults to 8000)
ML_SERVICE_URL=http://127.0.0.1:8003
ML_ENABLED=true
ML_ADVANCED_MODE=true
ML_TIMEOUT_SEC=5
EVORA_ADVANCED_ML_ENABLED=true
```

### 9.3 Dependency Installation
```powershell
# 1. Node.js Backend (repo root)
npm install

# 2. Frontend (frontend/)
cd frontend
npm install
cd ..

# 3. Python ML & Battery Intelligence (.venv)
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

### 9.4 Running All 3 Services Locally
- **One-shot PowerShell launcher (recommended):**
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\start_evora_local.ps1   # or .\start_voltguard.ps1
  ```
- **Manual 3-Terminal Startup:**
  ```powershell
  # Terminal 1 — FastAPI ML & Battery Intelligence (Port 8003)
  $env:EVORA_ADVANCED_ML_ENABLED = "true"
  .\.venv\Scripts\python.exe -m uvicorn ml.advanced_ev_intelligence.api.router:app --host 127.0.0.1 --port 8003

  # Terminal 2 — Node.js Express Operations Backend (Port 8002)
  node src/server.js

  # Terminal 3 — React + Vite Frontend (Port 5173)
  cd frontend
  npm run dev -- --host 127.0.0.1 --port 5173
  ```
- **URLs:** Frontend `http://localhost:5173` · Node Ops API `http://127.0.0.1:8002/health` · FastAPI ML Docs `http://127.0.0.1:8003/docs`

### 9.5 Verification & Test Commands
```powershell
# Node.js backend, continuity & analytics tests
node --test tests/*.test.js

# Python Advanced ML + Legacy Battery Intelligence tests
.\.venv\Scripts\python.exe -m unittest ml.advanced_ev_intelligence.tests.test_advanced_ev_intelligence tests.test_battery_intelligence -v

# Frontend TypeScript check & Vite production bundle
cd frontend
npm run build
```

---

## 10. Implemented Features, Incomplete Features, Bugs, and Limitations

### 10.1 Fully Implemented Features
- Full-stack 3-service integration (React 19 + Node.js Express ESM + Python FastAPI).
- Grey-box Physics + Residual XGBoost + Split-Conformal CQR + SQLite Kalman + Monotonic BatteryLife Aging + 4-way TCO evaluation.
- Multi-route evaluation, `0–100` Resilience Scoring, operator-diverse charger ranking, CC-CV taper model, and conflict-free multi-bay charging scheduler.
- Outage simulation, fleet replanning, Wait & Charge vs. Authorized Hub Relay engine, atomic QR custody state machine (`released` → `transferred`), and expiring driver incident reports.
- Interactive Leaflet Nagpur map with 3D-shaded rotating EV SVGs, `pathReplay.ts` scrubber, saved replay comparison, Open-eHGV WebSocket replay, and local Past Trips Analytics.

### 10.2 Incomplete Features, Branch Divergences, Bugs & Limitations Observed in Code
1. **MongoDB Layer Not Merged into Integrated Branches:** `origin/feature/backend-updates` implements `src/shared/db/mongo.js` and `repositories.js` (`mongodb ^6.12.0`) with `/vehicles`, `/orders`, `/fleet/plans`, `/incidents`, and `/telemetry` persistence, whereas `backup/evora-final-integrated`, `feature/voltguard-frontend`, and `integrated` dropped `src/shared/db/` and use local JSON files (`continuity-state.json`, `incidents.json`) instead.
2. **Committed `node_modules/` on Integrated Branches:** `origin/backup/evora-final-integrated` and `origin/feature/voltguard-frontend` track `node_modules/` in Git because `.gitignore` omits `node_modules/`.
3. **Port Mismatch in `.env.example` (`8000` vs `8003`):** `.env.example` sets `ML_SERVICE_URL=http://127.0.0.1:8000` on `feature/voltguard-frontend` / `backup/evora-final-integrated`, whereas FastAPI runs on `8003` in `start_evora_local.ps1`, `start_voltguard.ps1`, and `vite.config.ts`. If `.env` isn't overridden to `8003`, Express silently falls back to `mathematical_fallback`.
4. **Hardcoded Developer Paths in Docs:** `START_VOLTGUARD.md` on `feature/voltguard-frontend` (`6c393fb`) still references `D:\Internship\VoltRoute` and `C:\Users\aman1\...`, while `master_evaluation_report.json` records `C:\Users\Rudra\...` for the preserved Member 3 artifact path.
5. **Local Working-Tree Regression in `AnalyticsPage.tsx`:** In the local `integrated` working tree, adding `PastTripsAnalyticsSection` to `AnalyticsPage.tsx` overwrote the `0ed8b82` / `6c393fb` Hybrid Conformal ML Bridge status card, `predictBatteryAgingApi`, and `evaluateFleetTcoApi` expandable preview (`hybridStatus`, `agingPreview`, `tcoPreview`) and changed the `Administrator Overview` button back to `Open Resilience Lab`.
6. **Simulated Past Trips Dataset (`data/past_trips.json`):** Explicitly tagged `"data_source": "simulated"` (`200` generated Nagpur trips); real model CSV replacement (`data/past_trips.csv`) is supported but not populated by default.
7. **Conformal Undercoverage on Heavy Commercial Trucks (`EHGV-TRUCK-B`):** With `n_cal = 11 < 30`, CQR falls back to pooled calibration and achieves only `55.88%` actual coverage on Truck B (`n_test=34`), compared to `96.36%–98.18%` on light/passenger EVs.
8. **Kalman Adaptation MAE Tradeoff on Truck B & PHEV Variance:** Sequential Kalman lowered overall unseen RMSE (`2.3734 → 2.3529 kWh`), but Truck B's MAE rose slightly (`2.814 → 3.210 kWh`). Additionally, `phev_electric_mode` segments show `R² = -0.1779` due to low energy variance across very short trips despite a tiny `0.0925 kWh` MAE.
9. **Controlled Nagpur Continuity Parameters & Greedy Solver:** `continuityService.js` evaluates a fixed 2-vehicle Nagpur scenario (`EV-07` & `EV-12`, `21.6 kWh` effective cap) rather than arbitrary fleet-wide N-to-M relays, and `fleetOptimizer.js` uses a deterministic greedy fallback rather than OR-Tools MILP.
10. **No Production Auth/RBAC:** Role switching (`Manager`, `Admin`, `Driver`) is UI-side (`localStorage`/`BroadcastChannel`) with no JWT/OAuth enforcement, as explicitly noted in `sync_scope_note`.
11. **Offline/Fallback Dependencies:** `fallback_snapshot.json` in `feature/backend-updates` only covers 6 Delhi/NCR stations (expanded with 4 Nagpur stations in `6c393fb`), and `geocoder.js`'s `FALLBACK_GAZETTEER` only lists 9 Delhi/NCR landmarks (while `nagpurFixtures.ts` & `driver/router.js` supply Nagpur coordinates).

---

## 11. Future Improvements and Scope

1. **Unify Persistence (MongoDB + Continuity + Incidents):** Re-integrate `src/shared/db/mongo.js` & `repositories.js` from `feature/backend-updates` with `continuityStore.js` and `incidentStore.js`, plus JWT/RBAC authentication for Manager/Admin/Driver APIs.
2. **Clean Git Hygiene & Env Alignment:** Remove tracked `node_modules/` from Git history/index, standardize `.env.example` to `ML_SERVICE_URL=http://127.0.0.1:8003`, and restore the Hybrid ML / Battery Aging / TCO preview panel inside `AnalyticsPage.tsx` alongside `PastTripsAnalyticsSection`.
3. **More Heavy-Truck Calibration Data:** Expand Open-eHGV / commercial van telemetry beyond `n_cal = 11` (`>= 30` calibration intervals per class) so class-stratified CQR reaches `>= 90–95%` coverage on heavy commercial EVs too.
4. **General N-to-M Continuity & MILP Optimization:** Generalize `continuityService.js` from the 2-vehicle Nagpur scenario to dynamic multi-hub fleet-wide relay matching, and add an optional OR-Tools / HiGHS solver alongside greedy assignment.
5. **Live Telematics & OCPI Integration:** Connect real BMS CAN/MQTT streams to `/monitor/telemetry` and `/vehicle-adaptation/update`, and wire live OCPI 2.2.1 CPO feeds for real-time bay occupancy.

---

## 12. Hackathon Presentation Script and Technical Explanation (5-Minute Walkthrough)

- **0:00–0:45 | Hook & Problem Statement:**
  > "Last-mile EV fleets don't fail because batteries are too small—they fail because dispatchers plan with static kWh/km averages, ignore 2-bay charger bottlenecks, and have no recovery playbook when a fast charger goes down mid-shift. EVora solves this end-to-end across physics-informed ML, conflict-free scheduling, and QR-verified cargo continuity."
- **0:45–1:30 | Command Center & Honest Provenance (`http://localhost:5173`):**
  - Show the Nagpur map (`EV-07` at `31% SOC` heading to MIHAN with a `6%` arrival breach risk; `CS-12` congested with 3 vehicles on 2 bays) and point out the animated 3D EV vans and **Provenance Badges** (*"Notice we never fake live bay status—static OCM listings explicitly stay 'Unverified' until an OCPI feed or driver QR report arrives."*).
- **1:30–2:30 | Physics + Conformal ML & Battery Intelligence (`/fleet` + `:8003/docs`):**
  - Explain **Model 1** (longitudinal dynamics + residual XGBoost: `R² = 0.9935` known, `0.9119` unseen vs. `0.5407` direct XGBoost), **Model 2** (Split-Conformal CQR giving `96.4%–98.2%` light-EV coverage), **Online SQLite Kalman** adaptation, **BatteryLife Li-Ion Aging** (`143` cells, `R² = 0.8571`), and stream live **Open-eHGV** truck telemetry over WebSocket.
- **2:30–3:15 | Resilient Dispatch & Conflict-Free Charging (`/dispatch`, `/charging`):**
  - Highlight `0–100` Resilience Scoring with operator-diverse backups (`+10` tie-break) and show the Gantt scheduler moving `EV-07` off congested `CS-12` to `CS-09` with zero bay overlap.
- **3:15–4:45 | Live Outage → Continuity Relay Demo (`/driver` → `/resilience` → `/executive`):**
  - In **Driver Mode (`EV-07`)**, scan/enter `EVORA:CHARGER:CS-12` to report an outage → switch to **Manager Mode** → jump to `/resilience` → run outage simulation + 3D path replay → compare **Plan A (Wait & Charge at `CS-09`: misses `14:55 IST` deadline, `₹300` penalty)** vs. **Plan B (Authorized Hub Relay with `EV-12`: `0` missed SLAs)** → Approve Plan B → perform atomic two-driver QR scans (`EV-07` release → `EV-12` accept `EVORA:ORDER-1024`) → verify zero missed SLAs on `/executive` & `/analytics`.
- **4:45–5:15 | Engineering Rigor Close:**
  - Emphasize zero synthetic training data, graceful fallbacks across all 3 tiers, and automated test coverage across Node.js and Python.

---

## 13. 55 Technical and Hackathon Jury Questions with Detailed Answers

### A. Architecture, Integration & System Design (Q1–Q10)
1. **Why did you split EVora into three separate services (React `5173`, Node.js `8002`, Python FastAPI `8003`) instead of a monolith?**  
   Node.js handles high-concurrency I/O (routing, OCM/OCPI fan-out, scheduling, continuity state) cleanly, while Python hosts scientific ML libraries (`xgboost`, `scikit-learn`, `pandas`, `pyarrow`) natively. Vite proxies `/api/ops`, `/api/ml`, and `/ws/ml` seamlessly to the browser.
2. **What happens if the Python ML service (`8003`) crashes during a live dispatch?**  
   `energyAdapter.js` catches network/timeout errors (`ML_TIMEOUT_SEC=5`), falls back to `computeMathematicalFallback()` (`distance * base_consumption * payload_multiplier * traffic_factor * 1.18`), and explicitly switches the provenance label to `"Scenario Assumption"` (`mathematical_fallback`) so operations continue without lying about the source.
3. **What happens if `ORS_API_KEY` or `OCM_API_KEY` is missing or rate-limited?**  
   `orsClient.js` builds curved `estimated_fallback` routes with urban tortuosity (`1.28x–1.58x`), `geocoder.js` falls back to `FALLBACK_GAZETTEER`, and `ocmClient.js` serves `fallback_snapshot.json` labeled `ocm_cached_snapshot`.
4. **How do Manager and Driver browser tabs stay synchronized in real time?**  
   Via `BroadcastChannel("evora_ops_sync")` in `AppStateContext.tsx` combined with Express backend persistence (`continuity-state.json`, `incidents.json`), ensuring both same-browser tabs and separate LAN devices share canonical state.
5. **How did you avoid circular or duplicate logic across the `administrator/` and `driver/` modules?**  
   All reusable geospatial, energy, charger normalization, ranking, and CC-CV duration logic lives in `src/shared/services/` (exposed to driver routes via `shared-bridge.js`), while `administrator/` and `driver/` stay strictly role-scoped.
6. **Why does `feature/voltguard-frontend` include `voltguard_compat.py` / `compat_telemetry.py`?**  
   Different frontend/backend branches evolved slightly different JSON keys (`vehicle_type` + `historical_trips` vs. `vehicle_class` + `distance_km`). Compatibility routers normalize both contracts onto the same `1.0.0-evora-hybrid` runtime.
7. **How is the project packaged for a single-command local launch?**  
   `start_evora_local.ps1` (and `start_voltguard.ps1`) auto-detects `.venv\Scripts\python.exe` (or `py -3.11`), sets `EVORA_ADVANCED_ML_ENABLED=true`, and launches FastAPI, Node.js, and Vite together.
8. **Why does `App.tsx` enforce different routes per `roleMode`?**  
   Drivers only need mobile route/QR/incident workflows (`DriverDashboardPage`), Admins need executive impact & analytics (`/executive`, `/analytics`), and Managers get the full 8-page operational workbench.
9. **How do you prevent race conditions when writing local JSON state files?**  
   `continuityStore.js` and `incidentStore.js` write to `<file>.tmp` first and perform an atomic `fs.renameSync(tmp, STORE_PATH)`, skipping disk writes altogether during `NODE_ENV=test`.
10. **What is the role of `EVORA_ADVANCED_ML_ENABLED`?**  
    It acts as a clean feature flag in `configs/settings.py` controlling whether legacy endpoints (`/energy/predict`) route to the new grey-box hybrid predictor or the preserved Member 3 baseline.

### B. Physics, ML Models, Conformal CQR & Kalman Adaptation (Q11–Q25)
11. **Why use a Grey-Box Physics + Residual XGBoost model instead of pure end-to-end XGBoost?**  
    Pure ML fails badly when extrapolating to unseen vehicles or heavy trucks (`R² = 0.5407` on `test_unseen` for direct XGBoost). Anchoring on longitudinal mechanics captures mass, aero, grade, and speed physics universally, letting XGBoost learn only the systematic residual (`R² = 0.9119` unseen, `0.9935` known).
12. **How does `physics_model.py` avoid double-counting regenerative braking?**  
    In Path A (1-Hz traces), it sums rolling, aero, grade, and rotational inertia work per step and takes `clip(w_wheel_step, 0, None)` vs. `clip(-w_wheel_step, 0, None)`. In Path B (segments), it subtracts `(rolling + aero) * coast_brake_share` from downhill+deceleration surplus **once** before applying `eff_regen` and the `max_regen_power_kw` ceiling.
13. **What thermal and BMS protections are encoded in the physics layer?**  
    Air density scales inversely with temperature via the ideal gas law; cold batteries (`<15°C`) apply a drivetrain efficiency penalty (`1 - 0.0035 * (15 - T)`); regen efficiency is derated at high SOC (`>88%`) and cold pack temperatures (`<8°C`).
14. **How were the training datasets verified, and did you use any synthetic data?**  
    Zero synthetic data was used in ML training/calibration/evaluation. All datasets (`eVED` `351` pure-EV segments, `Open-eHGV` `79` intervals + `37` charging sessions, `BatteryLife` `143` Li-ion cells) are logged with MD5 manifests in `dataset_manifest.json`; gated datasets (`KU Leuven`, `DOE Livewire`) were skipped rather than faked.
15. **How did you prevent data leakage when splitting eVED and BatteryLife data?**  
    Energy models use chronological splits plus **4 completely unseen held-out vehicles** (`EHGV-TRUCK-B`, `EVED-V10`, `EVED-V443`, `EVED-V537`). Battery aging uses **cell-grouped splits** (`111` train cells vs. `32` completely unseen test cells, plus 5-fold `GroupKFold`).
16. **How does Split-Conformal Quantile Regression (CQR) work here?**  
    Quantile XGBoost predicts conditional `q10`, `q50`, `q90`, `q95` residuals. On the chronological calibration set (`n_cal = 71`), nonconformity scores are normalized by `local_scale_sigma(physics_kwh, q50, q90/95)` and the finite-sample quantile $\lceil (n+1)(1-\alpha)\rceil / n$ yields a guaranteed conservative upper bound (`conservative_energy_kwh`).
17. **Why use `local_scale_sigma` in CQR?**  
    A passenger car consumes `~1–5 kWh` per trip while a 42-tonne eHGV consumes `50–250+ kWh`. Scaling nonconformity scores by local spread + an `8%` physics floor allows unified calibration across orders-of-magnitude vehicle sizes.
18. **Why was conformal coverage `96.4%–98.2%` on light EVs but `55.9%` on Truck B?**  
    Because `Open-eHGV` Truck B had only `n_cal = 11 < 30` calibration intervals, triggering pooled calibration dominated by light EVs under distribution shift—an intentional, transparently reported limitation in `master_evaluation_report.json`.
19. **How does the Online SQLite Kalman Adapter (`kalman_adapter.py`) personalize per vehicle?**  
    Each vehicle starts with prior efficiency multiplier $\theta_v = 1.00 \pm 0.12$ (`0.14` for eHGV). After each verified trip, a 1D Kalman update shifts $\theta_v \in [0.65, 1.55]$ based on the innovation between measured battery energy and predicted physics+residual energy, persisted in `vehicle_kalman_state.sqlite3`.
20. **What telemetry poisoning attacks or bad sensors does `kalman_adapter.py` block?**  
    It rejects synthetic/predicted energy inputs, frozen or corrupted energy counters, stale/gapped telemetry, non-battery-sensor sources, trips `<= 0.1 km`, and impossible `Wh/km` intensities outside `CLASS_WH_PER_KM_BOUNDS`.
21. **How does the Kalman adapter protect driver privacy (PII)?**  
    `sanitize_pseudonymous_vehicle_id()` inspects IDs for email patterns or long space-separated strings and replaces them with a truncated SHA-256 hash (`PSEUDO-VEH-<hash>`).
22. **How does Out-of-Distribution (OOD) detection work at inference time?**  
    `check_training_domain()` compares query `distance_km`, `avg_speed_kmh`, `total_mass_kg`, `ambient_temp_c`, and `elevation_gain_m` against empirical training `[min, max]` bounds (with `5%` tolerance) and flags `out_of_training_domain:<feature>` with warnings.
23. **How does Model 3 (`BatteryAgingPredictor`) guarantee physically realistic SOH curves?**  
    It trains XGBoost with `monotone_constraints` (`equivalent_full_cycles: +1` for capacity fade) so predicted degradation never decreases with higher cycle counts.
24. **What happens if a user queries Battery Aging for a Sodium-ion or Zinc-ion pack?**  
    `BatteryAgingPredictor` explicitly matches against `EXCLUDED_NON_LI_ION` and returns `calibrated: False`, `chemistry_domain_status: "Not Calibrated"`, refusing to extrapolate Li-ion curves to unsupported chemistries.
25. **How does `MultiObjectiveTCOOptimizer` price battery wear per trip?**  
    It computes incremental trip fade $\Delta \text{Fade}\%$ from the aging model and multiplies $\frac{\Delta \text{Fade}\%}{100 - \text{EOL\_SOH}\%} \times \text{pack\_replacement\_cost\_per\_kwh} \times \text{nominal\_kwh}$, summing it with grid electricity cost (supporting night tariffs) and SLA lateness penalties.

### C. Routing, Charging, Resilience & Continuity Algorithms (Q26–Q38)
26. **How is the `0–100` Route Resilience Score calculated?**  
    It combines Battery Margin (`30` pts) + Reachable Backup Diversity (`25` pts) + Detour Efficiency (`20` pts) + Deadline Buffer (`15` pts) + Operational Confidence (`10` pts).
27. **Why give backup chargers a `+10` score bonus for having a different operator?**  
    If a primary charger's cloud backend, payment gateway, or local transformer goes offline, same-operator stations on the corridor often fail simultaneously. Operator diversity prevents correlated outages.
28. **How does `durationModel.js` avoid underestimating fast-charge stop times?**  
    Rather than dividing `kWh / kW`, it caps power at the vehicle's max DC/AC acceptance, applies `90%` charger efficiency, adds `2 min` plug-in overhead, and tapers DC charging to `55%` speed (`80–90%` SOC) and `25%` speed (`90–100%` SOC).
29. **How does `scheduler.js` prevent charging bay collisions at hubs like `CS-12`?**  
    Jobs are sorted by `(priority, latest_departure_time, arrival_time)`. `findEarliestSlotStart()` scans existing bay intervals plus a `5 min` turnaround buffer, spilling `EV-07` onto backup `CS-09` when `CS-12`'s 2 bays are full.
30. **Why did you implement `spatialMatcher.js` and `routeGraph.js` in pure JS instead of calling Python Shapely/NetworkX?**  
    Keeping corridor projection (local tangent-plane metric projection) and nearest-neighbor TSP in pure JS eliminates cross-process round-trips during route scoring and keeps Node backend tests fast and dependency-free.
31. **How does `simulateOutage` differ from `replanFleetAfterOutage`?**  
    `simulateOutage` is a read-only impact assessment classifying trips into `unaffected`, `rerouted_to_backup`, or `stranded`. `replanFleetAfterOutage` mutates the plan only for disrupted trips (preserving unaffected assignments) and generates a fresh conflict-free `updated_charging_schedule`.
32. **When does Plan B (Authorized Hub Relay) beat Plan A (Wait & Charge)?**  
    Whenever backup charger queue + detour + charging time causes `EV-07` to miss the `14:55 IST` deadline (`₹300` late penalty) AND a nearby high-SOC vehicle (`EV-12`) has enough energy reserve and payload headroom (`<= 500 kg` combined) to absorb Order `#1024` via a `5 min` (`₹40`) hub handoff.
33. **What happens in `evaluateContinuity` if `EV-12` only has `30%` SOC or cargo is `350 kg`?**  
    The engine checks `safe(relayB)` (`>= 10%` reserve on every leg) and `180 + weight <= 500 kg`. If either fails, Plan B is marked infeasible with exact failure reasons and cannot be approved (`HTTP 422`).
34. **How does the atomic custody state machine prevent double-handoffs or stale-tab bugs?**  
    `custodyTransition()` verifies `stationaryConfirmed`, exact QR code (`EVORA:ORDER-1024`), role (`EV-07` release only from `approved`, `EV-12` accept only from `released`), and `expectedRevision === approvedRevision` (`HTTP 409` if stale).
35. **When does ownership of Order `#1024` officially change from `EV-07` to `EV-12`?**  
    Not on `release`! Ownership transfers **atomically** only upon `EV-12`'s `accept` scan (`custody_state: "transferred"`), updating manifests and auto-resolving active `CS-12` outage incidents.
36. **Why do driver-reported charger incidents expire after 30 minutes?**  
    Field reports are treated as transient tactical overlays (e.g., temporary gate lock or queue) rather than permanent hardware decommissioning, keeping stale demo alerts from poisoning future shifts.
37. **How does EVora uphold "Data Honesty" on charger availability?**  
    `ocmClient.js` and `incidentStore.js` never set `availability_source = "ocpi_live"` from OCM static listings or driver QR `"working"` scans; `"available"`/`"occupied"` is exclusively reserved for verified OCPI 2.2.1 feeds.
38. **How does `feasibility.js` distinguish mandatory vs. preventive charging?**  
    Mandatory charging triggers when `arrivalSoc < reserve` (`15%` default; `<5%` with no charger is infeasible). Preventive charging triggers when `reserve <= arrivalSoc < reserve + 10%`.

### D. Frontend, Visualization, Database & Branch Details (Q39–Q55)
39. **How does `NagpurMap.tsx` achieve realistic live EV tracking without Mapbox or WebGL overhead?**  
    It uses Leaflet's `L.divIcon` with custom multi-gradient 3D-shaded top-down delivery van SVGs (`realisticEvVanSvg`), rotated dynamically by the route's forward azimuth bearing (`computeBearingDeg`), with dynamic LED status strips and headlight beams.
40. **What does `pathReplay.ts` do during Resilience Lab playback?**  
    It sanitizes route polylines, computes cumulative haversine lengths, interpolates vehicle coordinates/headings/SOC at any `[0, 1]` scrubber progress (`1x–8x`), splits traveled trails by state (`normal`, `charging_reroute`, `breach`), and saves/replays up to 8 runs in `localStorage`.
41. **How does `NagpurMap.tsx` handle dense charger markers in Nagpur?**  
    It clusters nearby stations dynamically based on zoom/grid (`ChargerCluster`) and allows switching map tile themes (`street`, `dark`, `satellite`, `terrain`) plus toggling range rings around the selected EV.
42. **What QR input methods does `QrScanner.tsx` support in Driver Mode?**  
    It supports live webcam scanning via `jsqr`, QR image file upload decoding, and manual code entry fallback (`EVORA:ORDER-1024`, `EVORA:CHARGER:CS-12`), plus stationary confirmation safety gating.
43. **How does MongoDB persistence work in `feature/backend-updates`, and what happens if MongoDB is down?**  
    `src/shared/db/mongo.js` tries connecting with `MongoClient` and creating indexes on 7 collections; if unreachable, `getCollection()` seamlessly swaps to an in-memory `Map` implementation with identical `find`/`upsertOne`/`deleteOne` semantics (`storage_mode: "in_memory_fallback"`).
44. **Why are `src/shared/db/mongo.js` and `repositories.js` missing from `integrated` / `feature/voltguard-frontend`?**  
    During final hackathon integration (`0ed8b82`), the team consolidated on lightweight zero-setup atomic JSON file stores (`continuity-state.json`, `incidents.json`) and SQLite (`vehicle_kalman_state.sqlite3`) so the full demo runs without requiring a MongoDB daemon; merging `mongo.js` back is a clean next step.
45. **What did the latest commit `6c393fb` (`feature/voltguard-frontend`) add?**  
    It introduced realistic 3D-shaded SVG EV tracking, `pathReplay.ts` + `SimulationPlaybackBar.tsx` replay/comparison, expanded Nagpur fixtures (`14` charger stations, `120 km` OCM radius), and outage recovery fixes in `ResilienceLabPage.tsx` and `AppStateContext.tsx`.
46. **What do the local uncommitted `src/analytics/` and `PastTripsAnalyticsSection.tsx` modules do?**  
    They expose 4 Express analytics endpoints (`/analytics/prediction-accuracy`, `/fleet-summary`, `/charging-timeline`, `/cost-comparison`) over `data/past_trips.json` (`200` trips) and render Recharts comparisons showing EVora's MAE/MAPE/$R^2$ improvement over fixed-range baselines and INR savings from off-peak scheduling.
47. **What regression exists in the local working tree's `AnalyticsPage.tsx`?**  
    The local edit added the `Past Trips` tab but accidentally dropped the `Hybrid Conformal ML Bridge Online` status box and expandable `Battery Aging` / `Fleet TCO` previews from `0ed8b82` / `6c393fb`. Both should be kept side-by-side when finalizing.
48. **What happens if the Vite proxy port (`8003`) doesn't match `.env.example` (`8000`)?**  
    Express's `energyAdapter.js` will fail to reach FastAPI on `8000`, report `ml_service_reachable: false` on `/ml/status`, and fall back to mathematical estimation. Always set `ML_SERVICE_URL=http://127.0.0.1:8003`.
49. **How do `feature/battery-intelligence`, `ml-battery-intelligence`, and `opti-battery-intelligence` relate?**  
    They represent 3 progressive ML iterations: (1) early `battery-intelligence/` FastAPI v2 with `energy_model.pkl` & empirical 5-trip scaling, (2) root Flask + sklearn eVED/SOH pipeline (`api_server.py`), and (3) `ml/advanced_ev_intelligence/` adding longitudinal physics, residual XGBoost, CQR, Kalman SQLite, monotonic BatteryLife aging, and TCO.
50. **How does `compat_telemetry.py` serve live-style commercial truck telemetry without hardware?**  
    `WS /monitor/replay/{truck_id}` streams genuine chronological driving intervals from `open_ehgv_driving_intervals.parquet` (Renault Truck A & B) over WebSockets at configurable speedup (`120x–600x`), clearly badged as `"Historical Replay"`.
51. **Why does `Open-eHGV` Truck B have a caveat in `_TRUCK_METADATA`?**  
    Truck B's energy counters were frozen prior to a reset on 2 Dec 2026 and reliable only from 3 Dec 2026 onward (`counter_reliable == True` filter in `preprocess_energy.py`), demonstrating careful dataset hygiene.
52. **How are tests isolated from mutating developer state files?**  
    `continuityStore.js` and `incidentStore.js` check `process.env.NODE_TEST_CONTEXT` and `process.env.NODE_ENV === "test"` to disable disk reads/writes during `node --test`, while `test_advanced_ev_intelligence.py` uses temporary SQLite paths.
53. **Can `src/analytics/dataLoader.js` ingest real model outputs instead of simulated trips?**  
    Yes — dropping a CSV at `data/past_trips.csv` automatically overrides `data/past_trips.json` and flips `data_source` from `"simulated"` to `"model_output"`.
54. **What are the biggest technical gaps before production deployment?**  
    (1) Re-enabling MongoDB + adding JWT/RBAC auth, (2) calibrating CQR on `>=30` heavy-truck intervals to raise Truck B coverage from `55.9%` to `>=90%`, (3) generalizing Continuity Relay from 2 vehicles to N-to-M fleet graphs, and (4) cleaning committed `node_modules/` out of Git.
55. **What is the strongest one-sentence takeaway for the hackathon jury?**  
    EVora is the only EV fleet platform that pairs **zero-synthetic, conformal-calibrated grey-box energy & aging ML** with **conflict-free bay scheduling** and an **atomic QR-verified Cargo Continuity Relay** so a mid-shift charger outage never turns into a missed delivery SLA.
