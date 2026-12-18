Pre-downloaded Windows wheels for offline/fast install
=======================================================

run_all.ps1 installs Python dependencies from this folder with
"pip install --no-index --find-links vendor_wheels -r requirements.txt"
when it finds .whl files here, instead of downloading everything from
PyPI. If this folder is empty (the normal state in a fresh git checkout -
these files are gitignored, only this README is tracked), it just falls
back to a normal "pip install -r requirements.txt" and downloads as usual.

This folder is NOT required for the app to work - it's purely a speed
optimization for a customer install, so a fresh setup doesn't have to wait
on ~35 small downloads from PyPI.

Regenerating this folder
-------------------------
Markers like "sys_platform != 'win32'" (which exclude Linux/macOS-only
packages such as uvloop) are evaluated using the CURRENT interpreter by
plain pip, so running "pip download" for Windows wheels from a Linux/macOS
dev machine resolves the wrong dependency set. Use uv instead, which
supports resolving as if running on a different platform:

    pip install -q uv

    # 1. Resolve the full dependency closure as Windows would see it.
    uv pip compile requirements.txt --python-platform windows \
        --python-version 3.12 -o /tmp/locked.txt

    # 2. Download the exact pinned wheels (no further dependency
    #    resolution, so there's no marker-evaluation mismatch this time).
    grep -v "^#" /tmp/locked.txt | grep -v "^ " > /tmp/pinned.txt
    rm -f vendor_wheels/*.whl
    pip download --platform win_amd64 --python-version 3.12 \
        --implementation cp --abi cp312 --only-binary=:all: --no-deps \
        -r /tmp/pinned.txt -d vendor_wheels

Re-run this whenever requirements.txt changes, or to target a different
Python version (match whatever version run_all.ps1's customers actually
have - adjust --python-version/--abi above to match, e.g. cp311 for 3.11).

The wheels themselves are never committed to git (see .gitignore) - only
this README is tracked. A deployment zip for a customer PC should include
the actual .whl files generated here alongside this README.
