$ErrorActionPreference = "Stop"

$Root = $PSScriptRoot
$env:EVORA_ADVANCED_ML_ENABLED = "true"

# Resolve Python interpreter portably without hardcoded user paths
$VenvPy = Join-Path $Root ".venv\Scripts\python.exe"
$WorktreeVenvPy = Join-Path $Root "team-worktrees\opti-battery\.venv\Scripts\python.exe"
if (Test-Path $VenvPy) {
  $PythonExe = $VenvPy
  $PythonPrefixArgs = @()
} elseif (Test-Path $WorktreeVenvPy) {
  $PythonExe = $WorktreeVenvPy
  $PythonPrefixArgs = @()
} elseif (Get-Command py -ErrorAction SilentlyContinue) {
  $PythonExe = "py"
  $PythonPrefixArgs = @("-3.11")
} else {
  $PythonExe = "python"
  $PythonPrefixArgs = @()
}

$MlArgs = @($PythonPrefixArgs + @(
  "-m", "uvicorn", "ml.advanced_ev_intelligence.api.router:app",
  "--host", "127.0.0.1", "--port", "8003"
))

Start-Process -FilePath $PythonExe -ArgumentList $MlArgs -WorkingDirectory $Root
Start-Process -FilePath "node" -ArgumentList @("src/server.js") -WorkingDirectory $Root
Start-Process -FilePath "npm.cmd" -ArgumentList @("run", "dev", "--", "--host", "127.0.0.1", "--port", "5173") -WorkingDirectory (Join-Path $Root "frontend")

Write-Host "Started EVora Integrated Stack (local):"
Write-Host "  FastAPI ML (Advanced + Telemetry/Replay): http://127.0.0.1:8003"
Write-Host "  Express Ops & Routing Backend:            http://127.0.0.1:8002"
Write-Host "  React + Vite Frontend:                    http://127.0.0.1:5173"
