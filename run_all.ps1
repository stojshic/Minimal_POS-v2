#Requires -Version 5.1
# One-time setup (Python itself if missing, venv, pip/npm dependencies, a current frontend
# build), then launches MinimalPOS the same way "Start MinimalPOS.vbs" does:
# a system tray icon, no visible console windows left behind. For active
# frontend development with hot reload instead, run `npm run dev` inside
# pos_gui\ directly - this script is the "set it up and run it" entry point.

$ErrorActionPreference = "Stop"

# The Python version MinimalPOS is installed with. The wheels in vendor_wheels\
# fit only this minor version - build_wheels.sh reads it from here. To change
# it, take the SHA-256 of the "Windows installer (64-bit)" from python.org.
$PythonVersion = "3.13.17"
$PythonSha256 = "5da012101ba2e17113a9a1cd901e9ce1441086f2b7ecb5de06ec94163899a190"
$PythonMinor = $PythonVersion.Substring(0, $PythonVersion.LastIndexOf("."))

function Fail($message) {
    Write-Host ""
    Write-Host "ERROR: $message" -ForegroundColor Red
    Write-Host ""
    Read-Host "Press Enter to close this window"
    exit 1
}

# Path of an installed 64-bit Python $PythonMinor, or $null. Every python.org
# install registers itself here, whether or not it was added to PATH.
function Find-Python {
    foreach ($root in "HKCU:\Software\Python\PythonCore", "HKLM:\Software\Python\PythonCore") {
        $key = Get-ItemProperty -Path "$root\$PythonMinor\InstallPath" -ErrorAction SilentlyContinue
        if ($key -and $key.ExecutablePath -and (Test-Path $key.ExecutablePath)) {
            return $key.ExecutablePath
        }
    }
    return $null
}

# Downloads Python from python.org and installs it for the current Windows
# user only: no admin rights, no PATH change, other Pythons left alone.
function Install-Python {
    $url = "https://www.python.org/ftp/python/$PythonVersion/python-$PythonVersion-amd64.exe"
    $byHand = "Install Python $PythonMinor (64-bit) by hand from $url, then run this again."
    $installer = Join-Path ([IO.Path]::GetTempPath()) "minimalpos-python-$PythonVersion-amd64.exe"
    try {
        Write-Host "Downloading Python $PythonVersion from python.org (about 30 MB)..."
        try {
            # Windows PowerShell 5.1 doesn't always offer TLS 1.2 on its own,
            # and its progress bar makes downloads many times slower.
            [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
            $ProgressPreference = "SilentlyContinue"
            Invoke-WebRequest -Uri $url -OutFile $installer -UseBasicParsing
        } catch {
            Fail "Python could not be downloaded ($($_.Exception.Message)). Check the internet connection and run this again. Or: $byHand"
        }
        if ((Get-FileHash $installer -Algorithm SHA256).Hash -ne $PythonSha256) {
            Fail "The downloaded Python installer is damaged or not the original, so it was not run. Try again. Or: $byHand"
        }
        Write-Host "Installing Python $PythonVersion (this can take a minute)..."
        $options = "/quiet InstallAllUsers=0 PrependPath=0 Include_launcher=0 AssociateFiles=0 Shortcuts=0 Include_doc=0 Include_test=0"
        $process = Start-Process -FilePath $installer -ArgumentList $options -Wait -PassThru
        # 3010 = installed, Windows wants a restart at some point
        if ($process.ExitCode -notin 0, 3010) {
            Fail "Python installation failed (code $($process.ExitCode)). $byHand"
        }
    } finally {
        Remove-Item $installer -Force -ErrorAction SilentlyContinue
    }
    $python = Find-Python
    if (-not $python) { Fail "Python was installed but could not be found. $byHand" }
    return $python
}

try {
    $ScriptDir = $PSScriptRoot
    if (-not $ScriptDir) {
        Fail "Could not determine the script's folder. Run this file directly (double-click run_all.bat, or in PowerShell: .\run_all.ps1) rather than pasting its contents into a terminal."
    }
    Set-Location $ScriptDir
    Write-Host "Working in: $ScriptDir"

    # Node/npm is only required to build the frontend - a customer package
    # ships pos_gui\dist already built, so most installs never need it at all.

    $venvPython = Join-Path $ScriptDir ".venv\Scripts\python.exe"
    $venvPythonw = Join-Path $ScriptDir ".venv\Scripts\pythonw.exe"

    if (-not (Test-Path ".venv")) {
        if (-not [Environment]::Is64BitOperatingSystem) {
            Fail "MinimalPOS needs 64-bit Windows."
        }
        $python = Find-Python
        if (-not $python) { $python = Install-Python }
        Write-Host "Creating Python virtual environment (.venv)..."
        & $python -m venv .venv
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
        $installFailed = "Installing the Python dependencies failed (see above). Check the internet connection, then run this again."
        $vendorWheels = Join-Path $ScriptDir "vendor_wheels"
        if ((Test-Path $vendorWheels) -and (Get-ChildItem $vendorWheels -Filter "*.whl" -ErrorAction SilentlyContinue)) {
            # Pre-downloaded wheels (see vendor_wheels\README.txt) - installs
            # straight from disk instead of fetching everything from PyPI,
            # which is what actually takes most of the time on a fresh setup.
            Write-Host "Installing Python dependencies (from bundled wheels, no download)..."
            & $venvPython -m pip install -q --no-index --find-links $vendorWheels -r requirements.txt
            if ($LASTEXITCODE -ne 0) {
                Write-Host "The bundled files don't match this Python version - downloading from the internet instead. This can take a few minutes..." -ForegroundColor Yellow
                & $venvPython -m pip install -q -r requirements.txt
                if ($LASTEXITCODE -ne 0) { Fail $installFailed }
            }
        } else {
            Write-Host "Installing Python dependencies (this can take a minute)..."
            & $venvPython -m pip install -q -r requirements.txt
            if ($LASTEXITCODE -ne 0) { Fail $installFailed }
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
