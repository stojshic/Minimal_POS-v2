#!/usr/bin/env python3
"""
Checks GitHub Releases (github.com/stojshic/Minimal_POS-v2) for a newer
MinimalPOS build than the one running locally, and if found, downloads it and
overwrites this installation's files with the new ones - without touching
this store's own data (data.db, config.py, exports/, invoices/, backups/).

Usage:
    python updater.py --check    # print whether an update is available, exit
    python updater.py --apply    # download + install the latest release,
                                  # then relaunch MinimalPOS

Only covers the plain zip/run.sh install (this is a .py file, so it can be
overwritten on disk while a *different* process is running it - see
relaunch() below). The PyInstaller .exe build (run_bundled.py/installer.iss)
needs a different update mechanism, since a running Windows .exe can't be
replaced on disk the same way.
"""
from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile
from pathlib import Path

import requests

REPO = "stojshic/Minimal_POS-v2"
RELEASES_URL = f"https://api.github.com/repos/{REPO}/releases/latest"
INSTALL_DIR = Path(__file__).resolve().parent
VERSION_FILE = INSTALL_DIR / "VERSION"

# Local files/directories a new release must never overwrite - this store's
# own data and settings, never anything that ships in the package itself.
PRESERVE = {
    "data.db",
    "data-backup.db",
    "pos.db",
    "config.py",
    "exports",
    "invoices",
    "backups",
    "app.log",
    "updater.log",
    ".venv",
}

if sys.stdout is None or sys.stderr is None:
    # Same reasoning as run_tray.py's _fix_streams_for_windowed_build(): when
    # this is launched via pythonw.exe (no console subsystem), stdout/stderr
    # are None, and a bare print() would crash with AttributeError.
    _log = open(INSTALL_DIR / "updater.log", "a", encoding="utf-8", buffering=1)
    sys.stdout = sys.stdout or _log
    sys.stderr = sys.stderr or _log


def local_version() -> str:
    return VERSION_FILE.read_text().strip() if VERSION_FILE.exists() else "0.0.0"


def _version_tuple(v: str) -> tuple[int, ...]:
    return tuple(int(p) for p in v.lstrip("v").split("."))


def latest_release() -> dict:
    resp = requests.get(RELEASES_URL, timeout=15, headers={"Accept": "application/vnd.github+json"})
    resp.raise_for_status()
    return resp.json()


def find_zip_asset(release: dict) -> dict:
    assets = release.get("assets", [])
    # Prefer the lean "-update.zip" (no vendor_wheels, no demo data.db) - an
    # already-installed PC doesn't need either. Fall back to any other .zip
    # for a release that was only built/uploaded by hand.
    for asset in assets:
        if asset["name"].endswith("-update.zip"):
            return asset
    for asset in assets:
        if asset["name"].endswith(".zip"):
            return asset
    raise RuntimeError(f"Release {release.get('tag_name')} has no .zip asset")


def check(release: dict | None = None) -> tuple[bool, str, str]:
    """Returns (update_available, local_version, remote_version)."""
    release = release or latest_release()
    remote = release["tag_name"]
    local = local_version()
    try:
        is_newer = _version_tuple(remote) > _version_tuple(local)
    except ValueError:
        # Tag isn't plain semver (e.g. a hand-made pre-release tag) - fall
        # back to "different means newer" rather than silently skipping it.
        is_newer = remote != local
    return is_newer, local, remote


def download_and_extract(asset: dict, dest: Path) -> Path:
    resp = requests.get(asset["browser_download_url"], timeout=60, stream=True)
    resp.raise_for_status()
    zip_path = dest / asset["name"]
    with open(zip_path, "wb") as f:
        for chunk in resp.iter_content(chunk_size=1 << 20):
            f.write(chunk)
    with zipfile.ZipFile(zip_path) as zf:
        zf.extractall(dest)
        # extractall() doesn't restore Unix permission bits - make_zip.py
        # encodes run.sh's executable bit into its external_attr, but
        # extraction never chmod()s with it, silently leaving run.sh
        # non-executable (and relaunch() failing) after every update.
        for info in zf.infolist():
            mode = info.external_attr >> 16
            if mode:
                (dest / info.filename).chmod(mode)
    return next(p for p in dest.iterdir() if p.is_dir())  # the zip's single "MinimalPOS/" root


def copy_new_files(extracted_root: Path) -> None:
    """Overwrites INSTALL_DIR with extracted_root's contents, skipping
    anything in PRESERVE so this store's own data/settings survive."""
    dist_dir = INSTALL_DIR / "pos_gui" / "dist"
    if dist_dir.exists():
        # Pure Vite build output (content-hashed asset filenames) - always
        # fully replaced rather than merged, so a removed/renamed asset from
        # an old build never lingers alongside the new one.
        shutil.rmtree(dist_dir)

    for src in extracted_root.rglob("*"):
        if src.is_dir():
            continue
        rel = src.relative_to(extracted_root)
        if rel.parts[0] in PRESERVE:
            continue
        dst = INSTALL_DIR / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)


def relaunch() -> None:
    if sys.platform == "win32":
        pythonw = INSTALL_DIR / ".venv" / "Scripts" / "pythonw.exe"
        python_exe = str(pythonw) if pythonw.exists() else sys.executable
        subprocess.Popen(
            [python_exe, str(INSTALL_DIR / "run_tray.py")],
            cwd=INSTALL_DIR,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
    else:
        subprocess.Popen(["./run.sh"], cwd=INSTALL_DIR, start_new_session=True)


def apply_update() -> None:
    release = latest_release()
    is_newer, local, remote = check(release)
    if not is_newer:
        print(f"Already up to date (local {local}, latest {remote}).")
        return

    print(f"Updating MinimalPOS: {local} -> {remote}")
    asset = find_zip_asset(release)

    # Give the caller (typically run_tray.py's quit_app) a moment to fully
    # exit and release any file locks before files underneath it get overwritten.
    time.sleep(2)

    with tempfile.TemporaryDirectory() as tmp:
        print("Downloading", asset["name"], "...")
        extracted_root = download_and_extract(asset, Path(tmp))
        print("Installing new files...")
        copy_new_files(extracted_root)

    print(f"Updated to {remote}. Relaunching...")
    relaunch()


def main() -> None:
    parser = argparse.ArgumentParser()
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--check", action="store_true", help="Only report whether an update is available")
    group.add_argument("--apply", action="store_true", help="Download and install the latest release")
    args = parser.parse_args()

    if args.check:
        is_newer, local, remote = check()
        print(f"local={local} latest={remote} update_available={is_newer}")
    else:
        apply_update()


if __name__ == "__main__":
    main()
