#Requires -Version 5.1
# Sets up (if needed) and launches the retail API, waiter API, and React GUI dev server.
# Each service opens in its own PowerShell window; close a window to stop that service.

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $ScriptDir

$venvPython = Join-Path $ScriptDir ".venv\Scripts\python.exe"

if (-not (Test-Path ".venv")) {
    python -m venv .venv
}

$marker = Join-Path $ScriptDir ".venv\.requirements.installed"
$needsInstall = -not (Test-Path $marker)
if (-not $needsInstall) {
    $needsInstall = (Get-Item "requirements.txt").LastWriteTime -gt (Get-Item $marker).LastWriteTime
}
if ($needsInstall) {
    & $venvPython -m pip install -q -r requirements.txt
    New-Item -ItemType File -Path $marker -Force | Out-Null
}

if (-not (Test-Path "pos_gui\node_modules")) {
    Push-Location pos_gui
    npm install
    Pop-Location
}

Start-Process powershell -ArgumentList "-NoExit", "-Command", "& '$venvPython' pos_api.py" -WorkingDirectory $ScriptDir
Start-Process powershell -ArgumentList "-NoExit", "-Command", "& '$venvPython' api_server.py" -WorkingDirectory $ScriptDir
Start-Process powershell -ArgumentList "-NoExit", "-Command", "npm run dev" -WorkingDirectory (Join-Path $ScriptDir "pos_gui")

Start-Sleep -Seconds 2
Write-Host ""
Write-Host "Retail GUI:  http://localhost:8080"
Write-Host "Waiter app:  http://localhost:8000"
Write-Host "API docs:    http://localhost:8001/docs"
Write-Host ""
Write-Host "Each service runs in its own window - close a window to stop that service."
