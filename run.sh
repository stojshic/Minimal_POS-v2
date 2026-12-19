#!/usr/bin/env bash
# Customer launcher for Linux/macOS: sets up (if needed) and starts
# MinimalPOS - the retail API (port 8001, serving pos_gui/dist) and the
# waiter API (port 8000, serving waiter_app). No Node/npm needed: a customer
# package ships pos_gui/dist already built. This is the Linux/macOS sibling
# of run_all.bat/run_all.ps1 (Windows) - same "set it up and run it" role.
#
# For active frontend development instead (hot reload via a Vite dev
# server), use run_all.sh in the main project checkout - that one requires
# Node/npm and isn't part of a customer package.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

if ! command -v python3 >/dev/null 2>&1; then
    echo "Python 3 was not found. Install it (e.g. 'sudo apt install python3 python3-venv' on Debian/Ubuntu), then try again." >&2
    exit 1
fi

if [ ! -d .venv ]; then
    echo "Creating Python virtual environment (.venv)..."
    python3 -m venv .venv
fi
# shellcheck disable=SC1091
source .venv/bin/activate

MARKER=".venv/.requirements.installed"
if [ ! -f "$MARKER" ] || [ requirements.txt -nt "$MARKER" ]; then
    if [ -d vendor_wheels ] && ls vendor_wheels/*.whl >/dev/null 2>&1; then
        # Pre-downloaded wheels, if this package shipped any - installs
        # straight from disk instead of fetching everything from PyPI. They're
        # usually built for Windows, so this normally just falls through to
        # the regular download below; kept for the rare matching case.
        echo "Installing Python dependencies (trying bundled wheels first)..."
        if ! pip install -q --no-index --find-links vendor_wheels -r requirements.txt 2>/dev/null; then
            echo "Bundled wheels didn't cover everything - falling back to a normal download."
            pip install -q -r requirements.txt
        fi
    else
        echo "Installing Python dependencies (this can take a minute)..."
        pip install -q -r requirements.txt
    fi
    touch "$MARKER"
fi

PIDS=()
cleanup() {
    echo
    echo "Stopping servers..."
    for pid in "${PIDS[@]}"; do
        kill "$pid" 2>/dev/null || true
    done
}
trap cleanup EXIT INT TERM

python pos_api.py &
PIDS+=($!)
python api_server.py &
PIDS+=($!)

sleep 2
echo
echo "MinimalPOS:  http://localhost:8001"
echo "Waiter app:  http://localhost:8000"
echo
echo "Press Ctrl+C to stop."

wait
