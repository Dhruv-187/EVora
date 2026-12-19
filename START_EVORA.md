# EVora — Reproducible Setup & Local Startup Guide

## 1. Prerequisites

- **Node.js** `>= 20` and `npm`
- **Python** `3.10` or `3.11` (3.11 recommended for prebuilt scientific wheels)

## 2. Environment Configuration (Secrets Excluded From Git)

Copy the provided templates and supply any external API keys locally:

```powershell
copy backend\.env.example backend\.env
copy battery-service\.env.example battery-service\.env
copy frontend\.env.example frontend\.env.local
```

Optional external keys in `backend\.env`:
- `ORS_API_KEY`: HeiGIT OpenRouteService API token (`ORS_BASE_URL=https://api.heigit.org/openrouteservice`). If omitted, `ALLOW_ROUTE_FALLBACK=true` activates labelled estimated road fallback routing (`estimated_fallback`).
- `OCM_API_KEY`: Open Charge Map API key. If omitted, regional Delhi + Nagpur snapshot listings in `backend\src\shared\data\fallback_snapshot.json` remain available with static status honesty labels.
- `OCPI_LOCATIONS_URL` & `OCPI_AUTH_TOKEN`: Optional live OCPI 2.2.1 feed for real-time bay availability.
- `BATTERY_SERVICE_URL`: Defaults to `http://127.0.0.1:8003`.

## 3. Install Dependencies

### Service B — Battery Intelligence & ML API (`battery-service/`)
```powershell
cd battery-service
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

### Service A — Operations, Routing, Continuity & Charging API (`backend/`)
```powershell
cd backend
npm ci
```

### Frontend — EVora React + TypeScript App (`frontend/`)
```powershell
cd frontend
npm ci
```

### Standalone Experimental Hybrid ML Suite (`ml-hybrid-suite/`, optional)
Note: Uses its own isolated venv (`scikit-learn==1.7.2` pinned for pickled `.joblib` models, separate from `battery-service/` which uses `scikit-learn==1.9.1`).
```powershell
cd ml-hybrid-suite
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

## 4. Start Integrated Application

Run the portable launcher from repository root:

```powershell
powershell -ExecutionPolicy Bypass -File .\start_evora.ps1
```

Or start each service manually in separate terminals:

1. **FastAPI Battery & ML Service (`:8003`)**
   ```powershell
   cd battery-service
   .\.venv\Scripts\python.exe -m uvicorn api.main:app --host 127.0.0.1 --port 8003
   ```
2. **Express Operations & Continuity Backend (`:8002`)**
   ```powershell
   cd backend
   npm start
   ```
3. **Vite React Frontend (`:5173`)**
   ```powershell
   cd frontend
   npm run dev -- --host 127.0.0.1 --port 5173
   ```

## 5. Run Test Suites

```powershell
# Backend Express integration + Continuity tests
cd backend; npm test

# Frontend TypeScript tests + production build
cd frontend; node --test src/features/continuity/engine.test.ts src/features/incidents/reportReducer.test.ts; npm run build

# Hybrid ML Suite tests (inside activated ml-hybrid-suite venv)
cd ml-hybrid-suite
python -m unittest discover -s tests -v
python -m unittest discover -s ml\advanced_ev_intelligence\tests -v
```
