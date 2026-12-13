"""
Resolves where to read bundled assets from and where to write persistent data,
so the app works unchanged when run from source and when frozen into a single
executable by PyInstaller (whose onefile build extracts read-only assets to a
temporary directory and can land in a read-only install folder like
Program Files, so persistent data can't just live next to the executable).
"""
import os
import sys


def bundle_dir() -> str:
    """Directory containing bundled read-only assets (pos_gui/dist, waiter_app)."""
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        return sys._MEIPASS
    return os.path.dirname(os.path.abspath(__file__))


def data_dir() -> str:
    """Directory for persistent, writable data (the SQLite DB, backups). Only
    redirected to a per-user app-data folder when frozen; during normal
    development (`python pos_api.py`, etc.) it stays the project root, so
    existing dev/demo workflows are unaffected."""
    if not getattr(sys, "frozen", False):
        return os.path.dirname(os.path.abspath(__file__))

    if sys.platform == "win32":
        base = os.environ.get("LOCALAPPDATA") or os.path.expanduser("~")
    elif sys.platform == "darwin":
        base = os.path.expanduser("~/Library/Application Support")
    else:
        base = os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share")

    path = os.path.join(base, "MinimalPOS")
    os.makedirs(path, exist_ok=True)
    return path
