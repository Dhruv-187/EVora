# EVora — Advanced Hybrid EV Intelligence Module

Production-ready, physics-informed machine learning, split-conformal uncertainty quantification, online Kalman vehicle adaptation, and lithium-ion battery degradation TCO module located at `ml/advanced_ev_intelligence/`.

## Three Integrated Intelligence Systems

1. **Model 1 — Grey-Box Physics-Residual Hybrid + Online SQLite Kalman Adapter** (`physics/`, `residual_model/`, `online_adapter/`)
   - Segment-integrated longitudinal dynamics ($E_{\text{roll}}, E_{\text{aero}}, E_{\text{grade}}, E_{\text{inertial}}, E_{\text{aux}}$, power- and SOC-bounded regen without downhill double-counting, explicit measured vs. class-prior assumed specification tracking).
   - XGBoost residual learner predicting $r = E_{\text{measured}} - E_{\text{physics}}$, combined as $\hat{E} = \theta_v E_{\text{physics}} + \hat{r}$.
   - SQLite-persisted 1D Bayesian/Kalman state updater (`artifacts/vehicle_kalman_state.sqlite3`) with strict telemetry quality rejection gates, PII pseudonymization, and `Cold Start` uncertainty tracking.
2. **Model 2 — Split-Conformal Quantile XGBoost (CQR)** (`conformal/`)
   - Conditional quantile XGBoost estimators (`q10`, `q50`, `q90`, `q95`) calibrated on an untouched chronological calibration split using locally scaled nonconformity scores, vehicle-class stratification (with automatic pooled fallback when $n < 30$), and empirical out-of-distribution range auditing.
3. **Model 3 — Cell-Grouped BatteryLife Lithium-Ion Degradation & Multi-Objective TCO** (`battery_aging/`, `tco/`)
   - Monotonicity-constrained XGBoost regressor trained across standardized **BatteryLife** Li-ion cohorts (`CALB`, `CALCE`, `HNEI`, `MICH_EXP`, `SNL`, `UL_PUR` spanning `LFP`, `NMC`, `NCA`, `LCO`, `NMC_LCO`; excluding `Na-ion` and `Zn-ion`) split strictly by `cell_id`.
   - Multi-objective TCO evaluation decomposing **Charger-Side Electricity Cost**, **Throughput-Allocated Pack Wear Depreciation**, and **Configured SLA Lateness Penalty**, comparing `Minimum Energy`, `Fastest Feasible`, `Minimum TCO`, and `Most Resilient` routes.

## Reproducible Training Pipeline (Windows PowerShell)

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\ml\advanced_ev_intelligence\train_all.ps1
```

## Automated Verification Suite

```powershell
C:\Users\Rudra\anaconda3\python.exe -m unittest discover -s ml\advanced_ev_intelligence\tests -v
```

## FastAPI Endpoints & Feature Flag (`EVORA_ADVANCED_ML_ENABLED`)

- Preserved Legacy Contracts: `POST /energy/predict`, `POST /battery/analyze`
- Versioned Advanced Endpoints:
  - `POST /energy/predict/hybrid`
  - `POST /energy/predict/conformal`
  - `POST /battery/aging/predict`
  - `POST /fleet/tco/evaluate`
  - `POST /vehicle-adaptation/update`
  - `GET /ml/advanced/status`
