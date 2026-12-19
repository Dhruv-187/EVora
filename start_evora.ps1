# EVora Portable Local Launcher (Windows PowerShell 5.1+)
$ErrorActionPreference = "Stop"
$Root = $PSScriptRoot

function Resolve-Python {
  param([string]$ServiceDir)
  $candidates = @(
    (Join-Path $ServiceDir ".venv\Scripts\python.exe"),
    (Join-Path $Root ".venv\Scripts\python.exe"),
    (Join-Path $Root ".venv-verify\Scripts\python.exe")
  )
  foreach ($cand in $candidates) {
    if (Test-Path $cand) { return $cand }
  }
  $pyLauncher = Get-Command "py" -ErrorAction SilentlyContinue
  if ($pyLauncher) {
    try {
      $ver311 = & py -3.11 -c "import sys; print(sys.executable)" 2>$null
      if ($LASTEXITCODE -eq 0 -and $ver311 -and (Test-Path $ver311)) { return $ver311.Trim() }
    } catch {}
  }
  $pyCmd = Get-Command "python" -ErrorAction SilentlyContinue
  if ($pyCmd) { return $pyCmd.Source }
  throw "Python interpreter not found. Create a venv in battery-service\.venv or add python to PATH."
}

$BatteryDir = Join-Path $Root "battery-service"
$BackendDir = Join-Path $Root "backend"
$FrontendDir = Join-Path $Root "frontend"

if (-not (Test-Path (Join-Path $BackendDir "node_modules"))) {
  throw "Missing backend\node_modules. Run 'npm ci' inside $BackendDir first."
}
if (-not (Test-Path (Join-Path $FrontendDir "node_modules"))) {
  throw "Missing frontend\node_modules. Run 'npm ci' inside $FrontendDir first."
}
if (-not (Test-Path (Join-Path $BackendDir ".env"))) {
  Write-Warning "backend\.env not found. Starting with defaults (estimated route fallback + local Nagpur/Delhi charger snapshot)."
}

$PythonExe = Resolve-Python -ServiceDir $BatteryDir
Write-Host "Using Python: $PythonExe" -ForegroundColor Cyan

Start-Process -FilePath $PythonExe `
  -ArgumentList "-m uvicorn api.main:app --host 127.0.0.1 --port 8003" `
  -WorkingDirectory $BatteryDir

Start-Process -FilePath "node" `
  -ArgumentList "src/server.js" `
  -WorkingDirectory $BackendDir

Start-Process -FilePath "npm.cmd" `
  -ArgumentList "run dev -- --host 127.0.0.1 --port 5173" `
  -WorkingDirectory $FrontendDir

Write-Host "Started EVora integrated stack:" -ForegroundColor Green
Write-Host "  Frontend:    http://localhost:5173"
Write-Host "  Express Ops: http://127.0.0.1:8002 (Health: /health)"
Write-Host "  FastAPI ML:  http://127.0.0.1:8003 (OpenAPI: /docs)"
