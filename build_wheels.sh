#!/usr/bin/env bash
# Fills vendor_wheels/ with the ready-made Windows packages ("wheels") a
# first install needs, so a customer PC doesn't have to download them. Built
# for the Python version run_all.ps1 installs. Used by the release workflow;
# needs uv and pip. Replaces existing wheels.
#
#   ./build_wheels.sh [output_dir]
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

VERSION="$(sed -nE 's/^\$PythonVersion = "([0-9]+\.[0-9]+)\.[0-9]+"$/\1/p' run_all.ps1)"
[ -n "$VERSION" ] || { echo "No \$PythonVersion found in run_all.ps1" >&2; exit 1; }
OUT="${1:-vendor_wheels}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$OUT"

# uv resolves as if on Windows; plain pip would evaluate markers such as
# "sys_platform != 'win32'" for the machine running this script.
resolve() {
    uv pip compile -q requirements.txt --python-platform windows --python-version "$VERSION" \
        --no-annotate --no-header "$@" >/dev/null
}

resolve -o "$TMP/locked.txt"
python3 -m pip download -q --platform win_amd64 --python-version "$VERSION" \
    --implementation cp --abi "cp${VERSION/./}" --abi abi3 --abi none \
    --only-binary=:all: --no-deps -r "$TMP/locked.txt" -d "$TMP/wheels"
# Same thing the customer's PC will do: install with no internet.
resolve --no-index --find-links "$TMP/wheels" -o "$TMP/check.txt"

rm -f "$OUT"/*.whl
mv "$TMP"/wheels/*.whl "$OUT/"
echo "$(ls "$OUT"/*.whl | wc -l) wheels for Python $VERSION in $OUT"
