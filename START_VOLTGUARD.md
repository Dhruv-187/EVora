# EVora — Local Full-Stack Startup Guide

Run all three local services in separate terminals from `D:\Internship\VoltRoute`:

## 1. Service B — Unified ML & Battery Intelligence API (Port `8003`)
```powershell
$env:EVORA_ADVANCED_ML_ENABLED = "true"
.\.venv\Scripts\python.exe -m uvicorn ml.advanced_ev_intelligence.api.router:app --host 127.0.0.1 --port 8003
```
Health check: `http://127.0.0.1:8003/health` · OpenAPI docs: `http://127.0.0.1:8003/docs`

## 2. Service A — Routing, Charging & Fleet Optimization API (Port `8002`)
```powershell
node src/server.js
```
Health check: `http://127.0.0.1:8002/health`
Uses `ML_SERVICE_URL=http://127.0.0.1:8003` and `BATTERY_SERVICE_URL=http://127.0.0.1:8003` by default to consume Conformal Hybrid ML energy predictions when supported, falling back to mathematical calculation otherwise while preserving prediction provenance.

## 3. Frontend — EVora React + Vite + TypeScript (Port `5173`)
```powershell
cd D:\Internship\VoltRoute\frontend
npm run dev -- --host 127.0.0.1 --port 5173
```
Application URL: `http://localhost:5173` (or run `powershell -ExecutionPolicy Bypass -File D:\Internship\VoltRoute\start_evora_local.ps1`)
