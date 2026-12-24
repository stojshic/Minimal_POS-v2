"""A table has at most one open session, however many requests open it at once."""
from concurrent.futures import ThreadPoolExecutor

import pytest

from pos_business_logic import TableService
from pos_db_layer import (
    Database, InventoryRepository, TableOrderRepository, TableRepository, TableSessionRepository,
)


def _service(db):
    return TableService(TableRepository(db), TableSessionRepository(db), TableOrderRepository(db), InventoryRepository(db))


@pytest.fixture
def db(tmp_path):
    return Database(str(tmp_path / "test.db"))


def _open_sessions(db):
    with db.get_connection() as conn:
        return [r[0] for r in conn.execute("SELECT id FROM table_sessions WHERE status = 'open' ORDER BY id")]


def test_simultaneous_opens_share_one_session(db):
    sessions = TableSessionRepository(db)
    with ThreadPoolExecutor(8) as pool:
        ids = list(pool.map(lambda _: sessions.open_session(1), range(16)))
    assert len(set(ids)) == 1 and _open_sessions(db) == ids[:1]


def test_table_can_be_opened_again_after_closing(db):
    sessions = TableSessionRepository(db)
    first = sessions.open_session(1)
    assert sessions.close_session(first)
    assert sessions.open_session(1) != first
    assert sessions.open_session(2) not in (None, first)


def test_existing_duplicates_are_joined_and_the_table_shows_occupied(db):
    with db.get_connection() as conn:
        conn.execute("DROP INDEX idx_one_open_session_per_table")
        item = conn.execute("INSERT INTO inventory (item, price, quantity, vat_rate) VALUES ('Burger', 100, 9, 0.2)").lastrowid
        first, second, third = (
            conn.execute("INSERT INTO table_sessions (table_id, status) VALUES (1, 'open')").lastrowid for _ in range(3))
        for session, quantity in ((first, 2), (third, 1)):
            conn.execute(
                "INSERT INTO table_orders (session_id, item_id, item_name, quantity, unit_price, total_price) "
                "VALUES (?, ?, 'Burger', ?, 100, ?)", (session, item, quantity, quantity * 100))
    for _ in range(2):  # starting again changes nothing more
        db = Database(db.db_path)
        assert _open_sessions(db) == [first]
        table = next(t for t in _service(db).get_tables_with_status() if t["id"] == 1)
        assert table["occupied"] and table["total"] == 300 == table["current_total"]
