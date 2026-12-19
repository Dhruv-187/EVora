# EVora — Integrated EV Fleet Continuity & Energy Management Backup

Complete reproducible backup of the **EVora** platform from branch `backup/evora-integrated`, organized into ordinary source folders with secrets and generated artifacts excluded.

## Repository Structure

### Integrated Working Application
- **`frontend/`** — React 19 + TypeScript + Vite + Tailwind CSS + Leaflet + Recharts workspace:
  - Administrator Executive Overview, Fleet Manager Command Center, Dispatch Route Planner, Charging Stations & Multi-Bay Schedule, Resilience Lab (EVora Continuity), Analytics, and mobile-first Driver Console.
  - QR Charger Incident inspection & two-driver atomic parcel custody workflow (`EVORA:CHARGER:<ID>`, `EVORA:ORDER-1024`).
  - Integrated with Express `:8002` (`/api/ops`) and FastAPI `:8003` (`/api/ml`) via Vite proxy and persistent Continuity state polling.
- **`backend/`** — Active Node.js/Express (`:8002`) API combining teammate route/charger/optimizer modules with integration fixes:
  - HeiGIT OpenRouteService base URL normalization, Nagpur offline gazetteer priority lookup, HTTP 400 retry logic.
  - Regional Delhi + Nagpur charger listings + driver incident store (`GET/POST /chargers/incidents`, resolve, reset) preserving static vs `ocpi_live` provenance.
  - Server-persisted Continuity decision & custody state (`GET /continuity/state`, `POST /continuity/approve`, `/continuity/custody/scan`, `/continuity/reset`).
  - FastAPI ML prediction consumption in `energyAdapter.js` with mathematical fallback when unsupported/offline.
- **`battery-service/`** — Active FastAPI (`:8003`) Battery Intelligence service (`Roewe E50` linear regression model, battery feasibility analyzer, EHGV commercial dataset endpoints, WebSocket telemetry monitor, and graceful CSV fallback).

### Newer / Unintegrated Research & Experimental ML (`ml-hybrid-suite/`)
Kept separate from the active `:8003` runtime so experimental pipelines do not break live contracts:
- Top-level `src/`, `models/`, `data/`, `tests/`: Random Forest & XGBoost eVED/SOH pipeline (`Member 3 baseline`).
- **`ml/advanced_ev_intelligence/`**: Grey-box physics + XGBoost residual learner, Split-Conformal quantile bounds, SQLite Kalman online adapter, cell-grouped Li-ion aging XGBoost, and multi-objective TCO optimizer with Parquet data tables and artifacts.

### Reference Snapshots (`reference/`)
- **`reference/backend-latest/`** — Clean upstream `feature/backend-updates` snapshot (scrubbed `.env.example`, no `.env` secrets) preserved separately for traceability.
- **`reference/team-handoff/`** — Integration specifications, API contracts, and member delegation docs.

## Quickstart & Testing

See [START_EVORA.md](./START_EVORA.md) for environment setup, dependency installation, startup scripts (`start_evora.ps1`), and automated test verification.
