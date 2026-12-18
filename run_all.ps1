#Requires -Version 5.1
# One-time setup (Python venv, pip/npm dependencies, a current frontend
# build), then launches MinimalPOS the same way "Start MinimalPOS.vbs" does:
# a system tray icon, no visible console windows left behind. For active
# frontend development with hot reload instead, run `npm run dev` inside
# pos_gui\ directly - this script is the "set it up and run it" entry point.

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
    # Node/npm is only required to build the frontend - a customer package
    # ships pos_gui\dist already built, so most installs never need it at all.

    $venvPython = Join-Path $ScriptDir ".venv\Scripts\python.exe"
    $venvPythonw = Join-Path $ScriptDir ".venv\Scripts\pythonw.exe"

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
        $vendorWheels = Join-Path $ScriptDir "vendor_wheels"
        if ((Test-Path $vendorWheels) -and (Get-ChildItem $vendorWheels -Filter "*.whl" -ErrorAction SilentlyContinue)) {
            # Pre-downloaded wheels (see vendor_wheels\README.txt) - installs
            # straight from disk instead of fetching everything from PyPI,
            # which is what actually takes most of the time on a fresh setup.
            Write-Host "Installing Python dependencies (from bundled wheels, no download)..."
            & $venvPython -m pip install -q --no-index --find-links $vendorWheels -r requirements.txt
            if ($LASTEXITCODE -ne 0) {
                Write-Host "Bundled wheels didn't cover everything (maybe a different Python version) - falling back to a normal download." -ForegroundColor Yellow
                & $venvPython -m pip install -q -r requirements.txt
            }
        } else {
            Write-Host "Installing Python dependencies (this can take a minute)..."
            & $venvPython -m pip install -q -r requirements.txt
        }
        New-Item -ItemType File -Path $marker -Force | Out-Null
    }

    $needsNodeModules = -not (Test-Path "pos_gui\node_modules")
    $needsBuild = -not (Test-Path "pos_gui\dist\index.html")

    # node_modules alone being absent doesn't matter if dist is already built -
    # a customer package ships dist\ without node_modules on purpose, to skip
    # npm entirely. Only actually needing to build should require npm.
    if ($needsBuild) {
        if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
            Fail "Node.js/npm was not found on PATH, and pos_gui\dist isn't already built. Install Node.js from https://nodejs.org, then try again."
        }
    }

    if ($needsNodeModules -and $needsBuild) {
        Write-Host "Installing frontend dependencies (npm install, this can take a few minutes)..."
        Push-Location pos_gui
        npm install
        Pop-Location
    }

    if ($needsBuild) {
        Write-Host "Building the frontend (npm run build)..."
        Push-Location pos_gui
        npm run build
        Pop-Location
    }

    Write-Host "Starting MinimalPOS (system tray icon, no console windows)..."
    Start-Process $venvPythonw -ArgumentList "run_tray.py" -WorkingDirectory $ScriptDir

    Start-Sleep -Seconds 2
    Write-Host ""
    Write-Host "MinimalPOS is running - look for its icon in the system tray (near the clock)."
    Write-Host "Click it to open the app, or right-click it to quit."
    Write-Host ""
    Read-Host "Setup done. Press Enter to close this window"
}
catch {
    Fail $_.Exception.Message
}
