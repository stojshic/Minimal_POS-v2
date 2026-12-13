@echo off
REM Builds the standalone MinimalPOS.exe from source. Run this on Windows,
REM inside the project folder, after run_all.bat has already set up .venv
REM and run `npm run build` in pos_gui (so pos_gui\dist exists and is current).

if not exist ".venv\Scripts\python.exe" (
    echo .venv not found - run run_all.bat first so the virtual environment exists.
    pause
    exit /b 1
)

if not exist "pos_gui\dist\index.html" (
    echo pos_gui\dist not found - run "npm run build" inside pos_gui first.
    pause
    exit /b 1
)

call .venv\Scripts\activate.bat
pip install -q pyinstaller pyinstaller-hooks-contrib
pyinstaller run_bundled.spec --noconfirm

echo.
echo Build complete: dist\MinimalPOS\MinimalPOS.exe
echo Run it directly to test, or run installer.iss with Inno Setup to make an installer.
pause
