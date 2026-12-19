# EVora Advanced Hybrid EV Intelligence — Reproducible End-to-End Training Pipeline (Windows PowerShell 5.1+)
$ErrorActionPreference = "Stop"

$AdvRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectRoot = Split-Path -Parent (Split-Path -Parent $AdvRoot)
Set-Location $ProjectRoot
$env:PYTHONPATH = $ProjectRoot

$PythonExe = Join-Path $ProjectRoot ".venv\Scripts\python.exe"
if (-not (Test-Path $PythonExe)) {
    $PythonExe = "python"
}

Write-Host "==================================================================" -ForegroundColor Cyan
Write-Host "EVORA ADVANCED HYBRID EV INTELLIGENCE - REPRODUCIBLE PIPELINE" -ForegroundColor Cyan
Write-Host "==================================================================" -ForegroundColor Cyan

Write-Host "[1/10] Verifying Python scientific dependencies..." -ForegroundColor Yellow
& $PythonExe -c "import numpy, pandas, scipy, sklearn, xgboost, joblib, pyarrow, fastapi; print('Dependencies verified OK')"
if ($LASTEXITCODE -ne 0) { throw "Dependency check failed." }

Write-Host "[2/10] Verifying / acquiring cached real datasets (resumable + MD5 check)..." -ForegroundColor Yellow
& $PythonExe -m ml.advanced_ev_intelligence.training.download_datasets
if ($LASTEXITCODE -ne 0) { throw "Dataset acquisition failed." }

Write-Host "[3/10] Inspecting downloaded datasets & generating dataset_manifest.json..." -ForegroundColor Yellow
& $PythonExe -m ml.advanced_ev_intelligence.training.inspect_datasets
if ($LASTEXITCODE -ne 0) { throw "Dataset inspection failed." }

Write-Host "[4/10] Preprocessing eVED & Open eHGV energy tables + BatteryLife Li-ion Parquet (resumable cache check)..." -ForegroundColor Yellow
$EvedParquet = Join-Path $AdvRoot "data\processed\eved_energy_segments.parquet"
$EhgvParquet = Join-Path $AdvRoot "data\processed\open_ehgv_driving_intervals.parquet"
$AgingParquet = Join-Path $AdvRoot "data\processed\batterylife_li_ion_aging.parquet"

if ((-not (Test-Path $EvedParquet)) -or (-not (Test-Path $EhgvParquet))) {
    & $PythonExe -m ml.advanced_ev_intelligence.training.preprocess_energy
    if ($LASTEXITCODE -ne 0) { throw "Energy preprocessing failed." }
} else {
    Write-Host "  Using cached processed energy Parquet tables." -ForegroundColor DarkGray
}

if (-not (Test-Path $AgingParquet)) {
    & $PythonExe -m ml.advanced_ev_intelligence.training.preprocess_battery_aging
    if ($LASTEXITCODE -ne 0) { throw "Battery aging preprocessing failed." }
} else {
    Write-Host "  Using cached processed BatteryLife Li-ion Parquet table." -ForegroundColor DarkGray
}

Write-Host "[5/10] Auditing longitudinal vehicle physics backbone..." -ForegroundColor Yellow
& $PythonExe -m ml.advanced_ev_intelligence.training.physics_model
if ($LASTEXITCODE -ne 0) { throw "Physics evaluation failed." }

Write-Host "[6/10] Training Grey-Box XGBoost Residual model & comparative baselines..." -ForegroundColor Yellow
& $PythonExe -m ml.advanced_ev_intelligence.training.train_residual_xgboost
if ($LASTEXITCODE -ne 0) { throw "Residual XGBoost training failed." }

Write-Host "[7/10] Training conditional Quantile XGBoost estimators (q10, q50, q90, q95)..." -ForegroundColor Yellow
& $PythonExe -m ml.advanced_ev_intelligence.training.train_quantile_model
if ($LASTEXITCODE -ne 0) { throw "Quantile model training failed." }

Write-Host "[8/10] Calibrating Split-Conformal intervals on untouched calibration trips..." -ForegroundColor Yellow
& $PythonExe -m ml.advanced_ev_intelligence.training.calibrate_conformal
if ($LASTEXITCODE -ne 0) { throw "Conformal calibration failed." }

Write-Host "[9/10] Training cell-grouped Lithium-Ion Battery Degradation XGBoost model..." -ForegroundColor Yellow
& $PythonExe -m ml.advanced_ev_intelligence.training.train_battery_aging
if ($LASTEXITCODE -ne 0) { throw "Battery aging training failed." }

Write-Host "[10/10] Running full evaluation benchmark & exporting SHA-256 artifact registry..." -ForegroundColor Yellow
& $PythonExe -m ml.advanced_ev_intelligence.training.evaluate_all
if ($LASTEXITCODE -ne 0) { throw "Master evaluation failed." }
& $PythonExe -m ml.advanced_ev_intelligence.training.export_models
if ($LASTEXITCODE -ne 0) { throw "Artifact export failed." }

Write-Host "Pipeline completed successfully! Artifacts saved in ml/advanced_ev_intelligence/artifacts/" -ForegroundColor Green
