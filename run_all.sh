#!/usr/bin/env bash
# Sets up (if needed) and launches the retail API, waiter API, and React GUI dev server.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

if [ ! -d .venv ]; then
    python3 -m venv .venv
fi
source .venv/bin/activate

if [ ! -f .venv/.requirements.installed ] || [ requirements.txt -nt .venv/.requirements.installed ]; then
    pip install -q -r requirements.txt
    touch .venv/.requirements.installed
fi

if [ ! -d pos_gui/node_modules ]; then
    (cd pos_gui && npm install)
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

(cd pos_gui && npm run dev) &
PIDS+=($!)

sleep 2
echo
echo "Retail GUI:  http://localhost:8080"
echo "Waiter app:  http://localhost:8000"
echo "API docs:    http://localhost:8001/docs"
echo
echo "Press Ctrl+C to stop all servers."

wait
