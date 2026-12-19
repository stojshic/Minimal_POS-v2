"""Tests for TableService's merge/unmerge logic (pos_business_logic.py)."""
import pytest

from pos_db_layer import Database, TableRepository, TableSessionRepository, TableOrderRepository
from pos_business_logic import TableService


@pytest.fixture
def db(tmp_path):
    database = Database(str(tmp_path / "test.db"))
    # Database() auto-seeds 6 default "Sto 1".."Sto 6" tables on first
    # construction (pos_db_layer.py ~line 795) - clear them so tests start
    # from a clean, predictable floor plan.
    with database.get_connection() as conn:
        conn.execute("DELETE FROM restaurant_tables")
    return database


@pytest.fixture
def service(db):
    return TableService(TableRepository(db), TableSessionRepository(db), TableOrderRepository(db), None)


def _make_table(service, name, row, col):
    ok, _, table_id = service.create_table(name, row, col, 4)
    assert ok
    return table_id


def _occupy(service, table_id):
    session_id = service.sessions.open_session(table_id)
    service.orders.add_order(session_id, item_id=1, item_name="Kafa", quantity=1, unit_price=100)


def _merge_group_for(service, table_id):
    status = {t['id']: t for t in service.get_tables_with_status()}
    return status[table_id]['merge_group']


def test_merge_two_adjacent_tables(service):
    a = _make_table(service, "Sto 1", 0, 0)
    b = _make_table(service, "Sto 2", 0, 1)

    ok, msg = service.merge_tables(b, a)
    assert ok, msg

    group = _merge_group_for(service, a)
    assert group["primary_id"] == a
    assert set(group["member_ids"]) == {a, b}
    assert group["capacity"] == 8
    assert _merge_group_for(service, b) == group


def test_merge_third_table_onto_existing_pair(service):
    a = _make_table(service, "Sto 1", 0, 0)
    b = _make_table(service, "Sto 2", 0, 1)
    c = _make_table(service, "Sto 3", 0, 2)
    assert service.merge_tables(b, a)[0]

    ok, msg = service.merge_tables(c, a)
    assert ok, msg

    group = _merge_group_for(service, a)
    assert set(group["member_ids"]) == {a, b, c}
    assert group["capacity"] == 12


def test_merge_rejects_occupied_table(service):
    a = _make_table(service, "Sto 1", 0, 0)
    b = _make_table(service, "Sto 2", 0, 1)
    _occupy(service, b)

    ok, msg = service.merge_tables(b, a)
    assert not ok
    assert "zauzet" in msg


def test_merge_rejects_non_contiguous_tables(service):
    a = _make_table(service, "Sto 1", 0, 0)
    b = _make_table(service, "Sto 2", 0, 2)  # gap at col 1

    ok, msg = service.merge_tables(b, a)
    assert not ok
    assert "niz" in msg


def test_unmerge_splits_group_back_apart(service):
    a = _make_table(service, "Sto 1", 0, 0)
    b = _make_table(service, "Sto 2", 0, 1)
    assert service.merge_tables(b, a)[0]

    ok, msg = service.unmerge_table(a)
    assert ok, msg
    assert _merge_group_for(service, a) is None
    assert _merge_group_for(service, b) is None


def test_unmerge_blocked_while_occupied(service):
    a = _make_table(service, "Sto 1", 0, 0)
    b = _make_table(service, "Sto 2", 0, 1)
    assert service.merge_tables(b, a)[0]
    _occupy(service, a)

    ok, msg = service.unmerge_table(a)
    assert not ok
    assert _merge_group_for(service, a) is not None


def test_update_table_blocked_while_merged(service):
    a = _make_table(service, "Sto 1", 0, 0)
    b = _make_table(service, "Sto 2", 0, 1)
    assert service.merge_tables(b, a)[0]

    ok, msg = service.update_table(a, "Sto 1", 0, 0, 6)
    assert not ok
    assert "spojen" in msg


def test_delete_table_blocked_while_merged(service):
    a = _make_table(service, "Sto 1", 0, 0)
    b = _make_table(service, "Sto 2", 0, 1)
    assert service.merge_tables(b, a)[0]

    ok, msg = service.delete_table(b)
    assert not ok
    assert "spojen" in msg


def test_toggle_table_active_blocked_while_merged(service):
    a = _make_table(service, "Sto 1", 0, 0)
    b = _make_table(service, "Sto 2", 0, 1)
    assert service.merge_tables(b, a)[0]

    ok, msg = service.toggle_table_active(a)
    assert not ok
    assert "spojen" in msg
