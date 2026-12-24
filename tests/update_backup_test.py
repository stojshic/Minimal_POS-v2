"""The database is copied once, before a new version changes it."""
import sqlite3
from concurrent.futures import ThreadPoolExecutor

import pytest

import update_backup
from pos_db_layer import Database


@pytest.fixture
def store(tmp_path, monkeypatch):
    """start(version) opens the store's database the way that version would."""
    def start(version):
        monkeypatch.setattr(update_backup, "app_version", lambda: version)
        return Database(str(tmp_path / "data.db"))
    start.copies = lambda: sorted((tmp_path / "backups").glob("*"))
    return start


def test_new_store_and_ordinary_restarts_are_not_copied(store):
    for _ in range(3):
        store("1.0.8")
    assert store.copies() == []


def test_update_copies_the_database_as_it_was(store):
    with store("1.0.8").get_connection() as conn:  # make it look like a 1.0.6 database
        conn.execute("INSERT INTO inventory (item, price, quantity, vat_rate) VALUES ('Burger', 100, 9, 0.2)")
        conn.execute("ALTER TABLE table_orders DROP COLUMN billed_quantity")
        conn.execute("DELETE FROM settings WHERE key = 'database_version'")
    store("1.0.8")
    store("1.0.8")
    [copy] = store.copies()
    assert copy.name.startswith("pre_update_1.0.8_") and copy.suffix == ".db"
    conn = sqlite3.connect(copy)
    assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
    assert conn.execute("SELECT item FROM inventory").fetchall() == [("Burger",)]
    assert "billed_quantity" not in [c[1] for c in conn.execute("PRAGMA table_info(table_orders)")]
    conn.close()


def test_simultaneous_first_requests_make_one_copy(store):
    store("1.0.7")
    with ThreadPoolExecutor(6) as pool:
        list(pool.map(lambda _: store("1.0.8"), range(6)))
    assert len(store.copies()) == 1


def test_only_the_newest_ten_are_kept_and_manual_backups_stay(store, tmp_path):
    store("1.0.0")
    (tmp_path / "backups").mkdir()
    (tmp_path / "backups" / "data_backup_20260101_000000.db").write_text("by hand")
    for n in range(1, 13):
        store(f"1.1.{n}")
    names = [p.name for p in store.copies()]
    assert "data_backup_20260101_000000.db" in names and len(names) == 11
    assert not any(n.startswith(("pre_update_1.1.1_", "pre_update_1.1.2_")) for n in names)


def test_failed_copy_does_not_stop_the_program_and_is_retried(store, tmp_path):
    store("1.0.7")
    (tmp_path / "backups").write_text("a file where the folder should be")
    store("1.0.8")
    (tmp_path / "backups").unlink()
    store("1.0.8")
    assert len(store.copies()) == 1
