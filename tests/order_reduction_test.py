"""Tests for TablePrintService.update_order_quantity/remove_order's extra
permission/reason/audit/Storno-reprint handling when a reduction drops
below what's already been sent to the kitchen - see pos_business_logic.py."""
import pytest

from pos_db_layer import (
    Database, InventoryRepository, TableRepository, TableSessionRepository,
    TableOrderRepository, UnifiedSalesRepository, SettingsRepository, OrderAdjustmentRepository,
)
from pos_business_logic import TableService, TablePrintService, POSService


class FakePrinter:
    """Minimal double for whatever TicketPrintRouter expects - records
    every dispatched ticket instead of touching real hardware."""

    def __init__(self):
        self.dispatched = []

    def is_enabled(self, printer_type):
        return True

    def get_width(self, printer_type):
        return 32

    def print_text(self, printer_type, ticket_text):
        self.dispatched.append((printer_type, ticket_text))
        return True, "OK"


@pytest.fixture
def db(tmp_path):
    database = Database(str(tmp_path / "test.db"))
    with database.get_connection() as conn:
        conn.execute("DELETE FROM restaurant_tables")
        conn.execute(
            "INSERT INTO inventory (item, price, quantity, vat_rate, item_type) VALUES (?, ?, ?, ?, ?)",
            ("Burger", 500.0, 100, 0.20, "food"),
        )
        conn.execute(
            "INSERT INTO inventory (item, price, quantity, vat_rate, item_type) VALUES (?, ?, ?, ?, ?)",
            ("Sok", 200.0, 100, 0.20, "drink"),
        )
    return database


def _setup(db, allow_reduction=None, permission=None, item_name="Burger", sent_quantity=5, ordered_quantity=5):
    """allow_reduction is a back-compat shorthand for the two states these
    tests originally covered (reason always required when allowed - see the
    old order-reduction setting); pass permission=... directly to exercise
    the third "allowed" (no reason) state too."""
    inv_repo = InventoryRepository(db)
    table_repo = TableRepository(db)
    session_repo = TableSessionRepository(db)
    order_repo = TableOrderRepository(db)
    unified_repo = UnifiedSalesRepository(db)
    settings_repo = SettingsRepository(db)
    adjustment_repo = OrderAdjustmentRepository(db)
    if permission is not None:
        settings_repo.set("restaurant_order_edit_permission", permission)
    elif allow_reduction is not None:
        settings_repo.set("restaurant_order_edit_permission", "allowed_with_reason" if allow_reduction else "forbidden")

    table_service = TableService(table_repo, session_repo, order_repo, inv_repo, settings_repo)
    pos = POSService(inventory_repo=inv_repo, sales_repo=None, invoice_repo=None, unified_sales_repo=unified_repo)
    printer = FakePrinter()
    table_print = TablePrintService(
        table_repo, session_repo, order_repo, table_service, printer=printer,
        pos_service=pos, settings_repo=settings_repo, order_adjustment_repo=adjustment_repo,
    )

    ok, _, table_id = table_service.create_table("Sto 1", 0, 0, 4)
    assert ok
    item = inv_repo.search(item_name)[0]
    session_id = table_service.sessions.open_session(table_id)
    ok, msg = table_service.add_order(session_id, item['id'], quantity=ordered_quantity)
    assert ok, msg
    order = order_repo.find_order_by_item(session_id, item['id'])
    if sent_quantity:
        order_repo.mark_sent([order['id']])
        # mark_sent sets sent_quantity = quantity, but a real kitchen send
        # can also be for a smaller amount than what's since been added to.
        if sent_quantity != ordered_quantity:
            with db.get_connection() as conn:
                conn.execute("UPDATE table_orders SET sent_quantity = ? WHERE id = ?", (sent_quantity, order['id']))
    return table_print, order['id'], printer, adjustment_repo


class TestPermissionAndReasonGate:
    def test_cashier_blocked_without_setting(self, db):
        table_print, order_id, printer, _ = _setup(db, allow_reduction=False)
        success, message = table_print.update_order_quantity(order_id, 2, is_admin=False, reason="pogrešno uneto")
        assert success is False
        assert "administrator" in message.lower()
        assert printer.dispatched == []

    def test_cashier_blocked_without_reason_even_when_setting_allows(self, db):
        table_print, order_id, printer, _ = _setup(db, allow_reduction=True)
        success, message = table_print.update_order_quantity(order_id, 2, is_admin=False, reason="")
        assert success is False
        assert "razlog" in message.lower()
        assert printer.dispatched == []

    def test_cashier_allowed_with_setting_and_reason(self, db):
        table_print, order_id, printer, _ = _setup(db, allow_reduction=True)
        success, message = table_print.update_order_quantity(order_id, 2, is_admin=False, reason="gost odustao")
        assert success is True

    def test_admin_always_allowed_with_reason_regardless_of_setting(self, db):
        table_print, order_id, printer, _ = _setup(db, allow_reduction=False)
        success, message = table_print.update_order_quantity(order_id, 2, is_admin=True, reason="greška konobara")
        assert success is True

    def test_increasing_quantity_needs_no_reason_or_permission(self, db):
        table_print, order_id, printer, _ = _setup(db, allow_reduction=False)
        success, message = table_print.update_order_quantity(order_id, 10, is_admin=False, reason="")
        assert success is True

    def test_reducing_above_sent_quantity_needs_no_reason(self, db):
        # Ordered 5, sent 2 - dropping to 3 is still above what's been
        # sent, so nothing about the kitchen's already-prepared amount
        # is affected.
        table_print, order_id, printer, _ = _setup(db, allow_reduction=False, sent_quantity=2, ordered_quantity=5)
        success, message = table_print.update_order_quantity(order_id, 3, is_admin=False, reason="")
        assert success is True
        assert printer.dispatched == []

    def test_plain_allowed_needs_no_reason_at_all(self, db):
        # The third state - unlike allowed_with_reason, "allowed" lets a
        # cashier through with no typed reason and logs nothing.
        table_print, order_id, printer, adjustment_repo = _setup(db, permission="allowed")
        success, _ = table_print.update_order_quantity(order_id, 2, is_admin=False, reason="")
        assert success is True
        assert adjustment_repo.get_between("2000-01-01", "2100-01-01") == []


class TestAuditTrail:
    def test_reduction_writes_audit_row(self, db):
        table_print, order_id, printer, adjustment_repo = _setup(db, allow_reduction=True)
        table_print.update_order_quantity(order_id, 2, is_admin=False, reason="gost odustao", changed_by=7)

        rows = adjustment_repo.get_between("2000-01-01", "2100-01-01")
        assert len(rows) == 1
        assert rows[0]["old_quantity"] == 5
        assert rows[0]["new_quantity"] == 2
        assert rows[0]["reason"] == "gost odustao"
        assert rows[0]["changed_by"] == 7
        assert rows[0]["item"] == "Burger"

    def test_removal_writes_audit_row_with_zero_new_quantity(self, db):
        table_print, order_id, printer, adjustment_repo = _setup(db, allow_reduction=True)
        success, _ = table_print.remove_order(order_id, is_admin=False, reason="sto otkazan")
        assert success is True

        rows = adjustment_repo.get_between("2000-01-01", "2100-01-01")
        assert len(rows) == 1
        assert rows[0]["new_quantity"] == 0


class TestKitchenStornoReprint:
    def test_partial_reduction_of_food_item_prints_storno_then_corrected_ticket(self, db):
        table_print, order_id, printer, _ = _setup(db, allow_reduction=True, item_name="Burger")
        table_print.update_order_quantity(order_id, 2, is_admin=False, reason="gost odustao")

        assert len(printer.dispatched) == 2
        storno_text, corrected_text = printer.dispatched[0][1], printer.dispatched[1][1]
        assert "STORNO" in storno_text
        assert "5x" in storno_text  # voids the full original sent amount
        assert "STORNO" not in corrected_text
        assert "2x" in corrected_text  # reissues the corrected amount

    def test_full_removal_of_food_item_prints_only_storno(self, db):
        table_print, order_id, printer, _ = _setup(db, allow_reduction=True, item_name="Burger")
        table_print.remove_order(order_id, is_admin=False, reason="gost odustao")

        assert len(printer.dispatched) == 1
        assert "STORNO" in printer.dispatched[0][1]

    def test_drink_item_reduction_writes_audit_but_prints_nothing(self, db):
        table_print, order_id, printer, adjustment_repo = _setup(db, allow_reduction=True, item_name="Sok")
        success, _ = table_print.update_order_quantity(order_id, 2, is_admin=False, reason="gost odustao")

        assert success is True
        assert printer.dispatched == []
        assert len(adjustment_repo.get_between("2000-01-01", "2100-01-01")) == 1

    def test_unsent_order_reduction_prints_nothing(self, db):
        table_print, order_id, printer, _ = _setup(db, allow_reduction=True, sent_quantity=0)
        success, _ = table_print.update_order_quantity(order_id, 2, is_admin=False, reason="")
        assert success is True
        assert printer.dispatched == []


class TestPreviousVisitLockUsesSameSetting:
    """A line left over from an earlier visit (locked_quantity) and a line
    already sent to the kitchen (sent_quantity) are two different reasons a
    row can be locked, but as of this test both are gated by the single
    restaurant_order_edit_permission setting - see TablePrintService.
    update_order_quantity/remove_order."""

    def _setup_previous_visit_only(self, db, permission):
        table_print, order_id, printer, adjustment_repo = _setup(db, permission=permission, sent_quantity=0)
        session_id = table_print.orders.get_by_id(order_id)['session_id']
        table_print.orders.snapshot_locked_quantities(session_id)
        return table_print, order_id, printer, adjustment_repo

    def test_forbidden_blocks_cashier_on_previous_visit_floor(self, db):
        table_print, order_id, printer, _ = self._setup_previous_visit_only(db, "forbidden")
        success, message = table_print.update_order_quantity(order_id, 2, is_admin=False, reason="gost odustao")
        assert success is False
        assert "administrator" in message.lower()

    def test_allowed_with_reason_requires_reason_even_though_nothing_was_sent(self, db):
        table_print, order_id, printer, adjustment_repo = self._setup_previous_visit_only(db, "allowed_with_reason")
        success, message = table_print.update_order_quantity(order_id, 2, is_admin=False, reason="")
        assert success is False
        assert "razlog" in message.lower()

        success, _ = table_print.update_order_quantity(order_id, 2, is_admin=False, reason="gost odustao")
        assert success is True
        assert printer.dispatched == []  # nothing was sent, so no Storno/reprint
        assert len(adjustment_repo.get_between("2000-01-01", "2100-01-01")) == 1

    def test_plain_allowed_skips_reason_on_previous_visit_floor_too(self, db):
        table_print, order_id, printer, adjustment_repo = self._setup_previous_visit_only(db, "allowed")
        success, _ = table_print.update_order_quantity(order_id, 2, is_admin=False, reason="")
        assert success is True
        assert adjustment_repo.get_between("2000-01-01", "2100-01-01") == []
