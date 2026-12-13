#Requires -Version 5.1
# Sets up (if needed) and launches the retail API, waiter API, and React GUI dev server.
# Each service opens in its own PowerShell window; close a window to stop that service.

$ErrorActionPreference = "Stop"

function Fail($message) {
    Write-Host ""
    Write-Host "ERROR: $message" -ForegroundColor Red
    Write-Host ""
    Read-Host "Press Enter to close this window"
    exit 1
}

try {
    $ScriptDir = $PSScriptRoot
    if (-not $ScriptDir) {
        Fail "Could not determine the script's folder. Run this file directly (double-click run_all.bat, or in PowerShell: .\run_all.ps1) rather than pasting its contents into a terminal."
    }
    Set-Location $ScriptDir
    Write-Host "Working in: $ScriptDir"

    if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
        Fail "Python was not found on PATH. Install Python 3 from https://python.org (check 'Add python.exe to PATH' during install), then try again."
    }
    if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
        Fail "Node.js/npm was not found on PATH. Install Node.js from https://nodejs.org, then try again."
    }

    $venvPython = Join-Path $ScriptDir ".venv\Scripts\python.exe"

    if (-not (Test-Path ".venv")) {
        Write-Host "Creating Python virtual environment (.venv)..."
        python -m venv .venv
        if (-not (Test-Path $venvPython)) {
            Fail "Virtual environment creation failed (no .venv\Scripts\python.exe). Check the output above for errors."
        }
    }

    $marker = Join-Path $ScriptDir ".venv\.requirements.installed"
    $needsInstall = -not (Test-Path $marker)
    if (-not $needsInstall) {
        $needsInstall = (Get-Item "requirements.txt").LastWriteTime -gt (Get-Item $marker).LastWriteTime
    }
    if ($needsInstall) {
        Write-Host "Installing Python dependencies (this can take a minute)..."
        & $venvPython -m pip install -q -r requirements.txt
        New-Item -ItemType File -Path $marker -Force | Out-Null
    }

    if (-not (Test-Path "pos_gui\node_modules")) {
        Write-Host "Installing frontend dependencies (npm install, this can take a few minutes)..."
        Push-Location pos_gui
        npm install
        Pop-Location
    }

    Write-Host "Starting services..."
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
    Write-Host ""
    Read-Host "Setup done. Press Enter to close this window (the 3 service windows will stay open)"
}
catch {
    Fail $_.Exception.Message
}
