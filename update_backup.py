"""Automatic copy of the database before a new version changes it.

Done by the new version when it first opens the database, not by updater.py:
an update is installed by the old version's updater, so a backup added there
would only start working one update later.
"""
import logging
import os
import sqlite3
from contextlib import closing
from datetime import datetime
from pathlib import Path
from typing import Optional

import app_paths

logger = logging.getLogger(__name__)

KEEP = 10
_PREFIX = "pre_update_"
_VERSION_KEY = "database_version"  # the last app version that opened this database


def app_version() -> Optional[str]:
    path = Path(app_paths.bundle_dir()) / "VERSION"
    return path.read_text().strip() if path.exists() else None


def _database_version(conn: sqlite3.Connection) -> Optional[str]:
    try:
        row = conn.execute("SELECT value FROM settings WHERE key = ?", (_VERSION_KEY,)).fetchone()
    except sqlite3.OperationalError:  # older than the settings table
        return None
    return row[0] if row else None


def _remove_old(folder: Path) -> None:
    """Only ever this module's own files - never a backup somebody made."""
    copies = sorted(folder.glob(f"{_PREFIX}*.db"), key=lambda p: p.stat().st_mtime, reverse=True)
    for path in copies[KEEP:]:
        path.unlink()


def backup_before_update(db_path: str) -> bool:
    """Copies the database to backups/ next to it if another version used it
    last. False = the copy failed. That doesn't stop the program (a full disk
    must not close the store), but the next start tries again."""
    source = Path(db_path)
    version = app_version()
    if not version or not source.exists() or source.stat().st_size == 0:
        return True
    partial = None
    try:
        with closing(sqlite3.connect(db_path)) as conn:
            previous = _database_version(conn)
            if previous == version:
                return True
            folder = source.parent / "backups"
            folder.mkdir(exist_ok=True)
            stamp = datetime.now().strftime("%Y%m%d_%H%M%S_%f")
            target = folder / f"{_PREFIX}{version}_{stamp}.db"
            partial = target.with_suffix(".partial")
            with closing(sqlite3.connect(partial)) as copy:
                conn.backup(copy)
        os.replace(partial, target)
        logger.info("Database backed up before version %s (was %s): %s", version, previous or "unknown", target)
    except (OSError, sqlite3.Error):
        logger.exception("Backup before update failed")
        if partial:
            partial.unlink(missing_ok=True)
        return False
    try:
        _remove_old(folder)
    except OSError:
        logger.exception("Old update backups could not be removed")
    return True


def record_version(conn: sqlite3.Connection) -> None:
    """Marks the database as opened by this version, so it is copied once."""
    version = app_version()
    if version and _database_version(conn) != version:
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (_VERSION_KEY, version),
        )
