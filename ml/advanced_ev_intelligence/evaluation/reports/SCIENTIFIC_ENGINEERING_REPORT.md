# EVora — Advanced Hybrid EV Intelligence: Scientific & Engineering Report

See full metrics JSON in `master_evaluation_report.json`, `conformal_coverage_report.json`, `kalman_adaptation_report.json`, `battery_aging_evaluation.json`, and `tco_evaluation_report.json` in this directory, as well as `data/manifests/dataset_manifest.json` and `artifacts/artifact_registry.json`.

## Summary of Validated Results (Model Version `1.0.0-evora-hybrid`)

- **Datasets Acquired & MD5-Verified**:
  - `Open eHGV` v1.1 (CC BY 4.0): `79` verified commercial electric truck driving intervals (`counter_reliable == True`, odometer distance, deduplicated timestamps) + `37` Voltempo depot charger sessions (`28` priced sessions, tariff reconciliation MAE = `£0.00311`, median observed charger-to-battery efficiency = `97.33%`).
  - `VED / eVED` (Apache-2.0): `351` non-overlapping pure-electric driving segments (`22` EV/PHEV vehicles; all ICE vehicles and fuel-active windows excluded).
  - `BatteryLife` Processed Lithium-Ion Cohorts (Zenodo `19688272`, MIT / open cohort licenses): `143` unique Li-ion cells (`6,435` trajectory checkpoints) across `CALB`, `CALCE`, `HNEI`, `MICH_EXP`, `SNL`, and `UL_PUR` (`LFP`, `NMC`, `NCA`, `LCO`, `NMC_LCO`; `NA-ion` and `ZN-coin` excluded).
  - Access-gated external datasets (`KU Leuven RDR 10.48804/8KPDTW` SAML2 SSO, `DOE Livewire 220EV`, `MIT 61,598-truck` aggregate study) audited and documented without synthetic substitution.
- **Model 1 — Grey-Box Longitudinal Physics + Residual XGBoost**:
  - Known-vehicle chronological test (`n = 64`): `MAE = 0.4250 kWh`, `RMSE = 1.1968 kWh`, `R² = 0.9935` (vs. `RMSE = 2.0541` physics-only, `2.1695` Ridge linear regression, `4.2392` direct XGBoost).
  - Unseen held-out vehicles (`n = 80` across `EHGV-TRUCK-B`, `EVED-V10`, `EVED-V443`, `EVED-V537`): `MAE = 0.9320 kWh`, `RMSE = 2.3734 kWh`, `R² = 0.9119` (vs. `R² = 0.5407` for direct XGBoost).
  - Passenger `eVED` test slice (`n = 110`): `MAE = 0.0933 kWh`, `RMSE = 0.1391 kWh`.
- **Model 1C — Online SQLite Kalman Adapter**:
  - Reduced unseen-vehicle posterior uncertainty (`sigma_theta: 0.120 -> 0.093–0.108`) and unseen-fleet RMSE (`2.3734 -> 2.3529 kWh`), while rejecting all 5 invalid/synthetic/frozen-counter telemetry modes in unit tests.
- **Model 2 — Split-Conformal Quantile XGBoost (CQR)**:
  - Light/passenger EV untouched test coverage (`n = 110`): `96.36%` at `90%` nominal (mean width `0.170 kWh`) and `98.18%` at `95%` nominal (mean width `0.227 kWh`).
  - Overall combined test coverage (`n = 144`, including distribution-shifted cold-start Truck B with `n_cal = 11 < 30` pooled fallback): `86.81%` (90% nominal) and `88.19%` (95% nominal).
- **Model 3 — Cell-Grouped Monotonic BatteryLife Li-Ion Aging & TCO**:
  - Held-out test battery cells (`32` unseen cells, `1,440` samples): `MAE = 2.981%`, `RMSE = 4.649%`, `R² = 0.8571` (`5-fold GroupKFold R² = 0.8164`).
  - Enforces monotonic non-decreasing capacity fade wrt Equivalent Full Cycles and returns `Not Calibrated` for unsupported chemistries (`Na-ion`, `Zn-ion`).
