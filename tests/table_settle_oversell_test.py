"""Tests that TablePrintService.settle_table respects the
store_allow_negative_stock setting, same as the two shop-mode sale
endpoints - this was previously hardcoded to block (see pos_api.py's
sell/internal sale endpoints vs. settle_table in pos_business_logic.py)."""
import pytest

from pos_db_layer import (
    Database, InventoryRepository, TableRepository, TableSessionRepository,
    TableOrderRepository, UnifiedSalesRepository, SettingsRepository,
)
from pos_business_logic import TableService, TablePrintService, POSService, PaymentInfo


@pytest.fixture
def db(tmp_path):
    database = Database(str(tmp_path / "test.db"))
    with database.get_connection() as conn:
        conn.execute("DELETE FROM restaurant_tables")
        conn.execute(
            "INSERT INTO inventory (item, price, quantity, vat_rate) VALUES (?, ?, ?, ?)",
            ("Kafa", 100.0, 0, 0.20),
        )
    return database


def _setup(db, allow_negative_stock=None):
    inv_repo = InventoryRepository(db)
    table_repo = TableRepository(db)
    session_repo = TableSessionRepository(db)
    order_repo = TableOrderRepository(db)
    unified_repo = UnifiedSalesRepository(db)
    settings_repo = SettingsRepository(db)
    if allow_negative_stock is not None:
        settings_repo.set("store_allow_negative_stock", "1" if allow_negative_stock else "0")

    table_service = TableService(table_repo, session_repo, order_repo, inv_repo, settings_repo)
    pos = POSService(
        inventory_repo=inv_repo, sales_repo=None, invoice_repo=None,
        unified_sales_repo=unified_repo,
    )
    table_print = TablePrintService(
        table_repo, session_repo, order_repo, table_service, printer=None,
        pos_service=pos, settings_repo=settings_repo,
    )

    ok, _, table_id = table_service.create_table("Sto 1", 0, 0, 4)
    assert ok
    item = inv_repo.search("Kafa")[0]
    session_id = table_service.sessions.open_session(table_id)
    ok, msg = table_service.add_order(session_id, item['id'], quantity=1)
    assert ok, msg
    return table_print, table_id, item


def test_settle_table_blocks_insufficient_stock_when_setting_disabled(db):
    table_print, table_id, _ = _setup(db, allow_negative_stock=False)
    result = table_print.settle_table(table_id, PaymentInfo(payment_type='cash'), fiscal=True, print_bill=False)
    assert result["success"] is False


def test_settle_table_allows_insufficient_stock_when_setting_enabled(db):
    table_print, table_id, item = _setup(db, allow_negative_stock=True)
    result = table_print.settle_table(table_id, PaymentInfo(payment_type='cash'), fiscal=True, print_bill=False)
    assert result["success"] is True

    inv_repo = InventoryRepository(db)
    assert inv_repo.get_by_id(item['id'])['quantity'] == -1


def test_settle_table_allows_insufficient_stock_by_default(db):
    """No explicit setting saved yet (fresh install) - defaults to allowed,
    same as config.py's static CONFIG["allow_oversell"] default."""
    table_print, table_id, _ = _setup(db, allow_negative_stock=None)
    result = table_print.settle_table(table_id, PaymentInfo(payment_type='cash'), fiscal=True, print_bill=False)
    assert result["success"] is True
