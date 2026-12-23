#!/usr/bin/env python3
"""
Builds the frontend and packages everything a customer PC needs to run
MinimalPOS into a single zip - no TUI, no dev/test files, no docs, no
node_modules. Both run_all.bat (Windows) and run.sh (Linux/macOS) are
included, so the same zip works on either without the customer needing to
know which one to pick - just the one for their OS.

Builds two variants:
  - full (default): includes vendor_wheels/ (~80MB of pre-downloaded Windows
    pip wheels, for a first install with no internet access) and a freshly
    generated demo data.db. For a brand-new customer PC.
  - --update: everything else, minus vendor_wheels/ and the demo data.db -
    an already-set-up PC already has those wheels installed in its .venv,
    and updater.py always preserves the real local data.db anyway. This is
    what shrinks a routine update from ~75MB down to ~1-2MB.

Usage:
    python make_zip.py [output_path]
    python make_zip.py --update [output_path]

Defaults to MinimalPOS-customer-package.zip (or MinimalPOS-update.zip with
--update) in this script's own directory.
"""
from __future__ import annotations

import argparse
import fnmatch
import os
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
ZIP_ROOT_NAME = "MinimalPOS"

# Individual root-level files that never belong on a customer PC.
EXCLUDE_ROOT_FILES = {
    "pos_tui.py",  # TUI - customer PCs only run the web GUI
    "pos_cli_demo.py",  # dev/demo script for business-logic testing
    "make_zip.py",  # this script itself
    "build_demo_db.py",  # generates the demo data.db written into the zip below
    "run_all.sh",  # dev launcher (npm run dev); run.sh replaces it for customers
    "run_bundled.py",  # PyInstaller-only entry point
    "run_bundled.spec",  # PyInstaller spec, built on Windows separately
    "build_exe.bat",  # drives the PyInstaller build above
    "installer.iss",  # Inno Setup script for the separate installer/.exe pipeline
    "build_wheels.sh",  # fills vendor_wheels/ before this script runs
    "requirements-dev.txt",  # dev-only (pytest etc.)
    "mockup_sales.html",  # superseded static mockup
}

# Root-level directories that are either dev-only or handled specially below
# (pos_gui -> only its built dist/, vendor_wheels -> only its *.whl files).
EXCLUDE_ROOT_DIRS = {
    "admin",  # separate license-admin web panel, not part of the customer app
    "tests",
    "exports",  # runtime-generated output
    "invoices",  # runtime-generated output
    "backups",  # real local database backups - never ship another store's data
    "themes",  # legacy/unused JSON theme presets - the real UI themes are
    # pos_gui/public/themes/*.toml, already bundled into pos_gui/dist by the
    # frontend build
    "pos_gui",
    "vendor_wheels",
    "__pycache__",
    ".pytest_cache",
    ".git",
    ".claude",
    ".venv",
    "venv",
}

EXCLUDE_FILE_PATTERNS = ("*.md", "test_*.py", "*.pyc", "*.db", "*.zip")


def build_frontend() -> None:
    if (SCRIPT_DIR / "pos_gui" / "dist" / "index.html").exists():
        # Lets CI build the full and update zip back-to-back without
        # rebuilding the frontend (and re-running npm install) twice.
        print("Frontend already built, skipping npm run build.")
        return
    print("Building frontend (npm run build)...")
    subprocess.run(["npm", "run", "build"], cwd=SCRIPT_DIR / "pos_gui", check=True)


def git_show_clean(relative_path: str) -> bytes:
    """Returns a tracked file's committed content (HEAD), not the possibly
    locally-modified working-tree copy - config.py in particular is
    continuously rewritten with this machine's own real store/fiscal
    settings while the app runs, which must never ship to a customer."""
    return subprocess.run(
        ["git", "show", f"HEAD:{relative_path}"],
        cwd=SCRIPT_DIR,
        check=True,
        capture_output=True,
    ).stdout


def is_excluded_file(name: str) -> bool:
    if name in EXCLUDE_ROOT_FILES:
        return True
    if name.startswith("."):
        return True
    return any(fnmatch.fnmatch(name, pattern) for pattern in EXCLUDE_FILE_PATTERNS)


def add_tree(zf: zipfile.ZipFile, src_dir: Path, arc_prefix: str) -> None:
    for path in sorted(src_dir.rglob("*")):
        if path.is_dir():
            continue
        arcname = f"{arc_prefix}/{path.relative_to(src_dir).as_posix()}"
        zf.write(path, arcname)


def build_demo_db(demo_db_path: Path) -> None:
    print("Building demo database (build_demo_db.py)...")
    subprocess.run([sys.executable, "build_demo_db.py", str(demo_db_path)], cwd=SCRIPT_DIR, check=True)


def make_zip(output_path: Path, *, include_wheels: bool = True, include_demo_db: bool = True) -> None:
    build_frontend()

    dist_dir = SCRIPT_DIR / "pos_gui" / "dist"
    if not (dist_dir / "index.html").exists():
        raise SystemExit(f"Frontend build didn't produce {dist_dir / 'index.html'}")

    with tempfile.TemporaryDirectory() as tmp_dir:
        with zipfile.ZipFile(output_path, "w", zipfile.ZIP_DEFLATED) as zf:
            for entry in sorted(SCRIPT_DIR.iterdir()):
                if entry.name == output_path.name:
                    continue
                if entry.is_dir():
                    if entry.name in EXCLUDE_ROOT_DIRS:
                        continue
                    add_tree(zf, entry, f"{ZIP_ROOT_NAME}/{entry.name}")
                else:
                    if is_excluded_file(entry.name):
                        continue
                    if entry.name == "config.py":
                        zf.writestr(f"{ZIP_ROOT_NAME}/config.py", git_show_clean("config.py"))
                    else:
                        zf.write(entry, f"{ZIP_ROOT_NAME}/{entry.name}")

            if include_demo_db:
                demo_db_path = Path(tmp_dir) / "demo.db"
                build_demo_db(demo_db_path)
                zf.write(demo_db_path, f"{ZIP_ROOT_NAME}/data.db")

            add_tree(zf, dist_dir, f"{ZIP_ROOT_NAME}/pos_gui/dist")

            vendor_wheels = SCRIPT_DIR / "vendor_wheels"
            if include_wheels and vendor_wheels.is_dir():
                wheels = sorted(vendor_wheels.glob("*.whl"))
                for wheel in wheels:
                    zf.write(wheel, f"{ZIP_ROOT_NAME}/vendor_wheels/{wheel.name}")
                readme = vendor_wheels / "README.txt"
                if wheels and readme.exists():
                    zf.write(readme, f"{ZIP_ROOT_NAME}/vendor_wheels/README.txt")

            # zipfile doesn't preserve unix permissions by default - run.sh
            # needs its executable bit set, or "./run.sh" won't work after
            # unzipping.
            run_sh_info = zf.getinfo(f"{ZIP_ROOT_NAME}/run.sh")
            run_sh_info.external_attr = (0o755 & 0xFFFF) << 16

    size_mb = output_path.stat().st_size / (1024 * 1024)
    print(f"Wrote {output_path} ({size_mb:.1f} MB)")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("output", nargs="?", default=None)
    parser.add_argument(
        "--update",
        action="store_true",
        help="Build the lean update zip (no vendor_wheels, no demo data.db) instead of the full first-install zip",
    )
    args = parser.parse_args()

    default_name = "MinimalPOS-update.zip" if args.update else "MinimalPOS-customer-package.zip"
    out = Path(args.output).resolve() if args.output else SCRIPT_DIR / default_name
    make_zip(out, include_wheels=not args.update, include_demo_db=not args.update)
