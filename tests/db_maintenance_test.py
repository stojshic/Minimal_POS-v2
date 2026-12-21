"""Tests for db_maintenance.py's cleanup groups and year-rollover math."""
import pytest

import db_maintenance as dbm
from pos_db_layer import (
    Database,
    UnifiedSalesRepository,
    CustomerRepository,
    CustomerPaymentRepository,
    SupplierRepository,
    SupplierPaymentRepository,
    InvoiceRepository,
    RefundRepository,
)


@pytest.fixture
def db(tmp_path):
    return Database(str(tmp_path / "test.db"))


def _insert_customer(db, name="Kupac A", pib=""):
    repo = CustomerRepository(db)
    return repo.create(name=name, is_company=False, pib=pib)


def _insert_supplier(db, name="Dobavljac A", pib=""):
    repo = SupplierRepository(db)
    return repo.create(name=name, pib=pib, mb="123")


def _insert_wire_sale(db, customer_id, total, created_at, paid=0, paid_at=None):
    with db.get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(
            """INSERT INTO sales (receipt_number, customer_id, payment_type, total_amount, vat_amount,
                                   paid, paid_at, created_at)
               VALUES (1, ?, 'wire_transfer', ?, 0, ?, ?, ?)""",
            (customer_id, total, paid, paid_at, created_at),
        )
        return cursor.lastrowid


def _insert_sponsor_sale(db, sponsor_buyer_id, total, created_at):
    with db.get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(
            """INSERT INTO sales (receipt_number, sponsor_buyer_id, sale_type, payment_type, total_amount,
                                   vat_amount, created_at)
               VALUES (1, ?, 'sponsor', 'cash', ?, 0, ?)""",
            (sponsor_buyer_id, total, created_at),
        )
        sale_id = cursor.lastrowid
        cursor.execute(
            "INSERT INTO sold_items (sale_id, item, item_price, quantity, total) VALUES (?, 'Artikal', ?, 1, ?)",
            (sale_id, total, total),
        )
        return sale_id


def _insert_sponsor_adjustment(db, original_sale_id, amount, created_at, reason="sponsor_settle"):
    with db.get_connection() as conn:
        conn.execute(
            """INSERT INTO refunds (original_sale_id, item, quantity, refund_amount, reason, refund_method, created_at)
               VALUES (?, 'Artikal', 1, ?, ?, 'cash', ?)""",
            (original_sale_id, amount, reason, created_at),
        )


def _insert_invoice(db, supplier_name, total, date_):
    """What we owe the supplier is purchase_price * quantity, not price *
    quantity (that's the resale value) - purchase_price=total, quantity=1
    here so `total` is still the debt amount callers expect."""
    repo = InvoiceRepository(db)
    invoice_id = repo.create_invoice(invoice_number=f"INV-{date_}", date=date_, time="10:00", supplier=supplier_name)
    repo.add_invoice_item(invoice_id, item="Artikal", price=total, quantity=1, purchase_price=total)
    return invoice_id


class TestCustomerBalanceDelta:
    def test_unpaid_wire_sale_before_cutoff_counts_as_debt(self, db):
        customer_id = _insert_customer(db)
        _insert_wire_sale(db, customer_id, 1000, "2025-06-01 10:00:00")
        delta = dbm._customer_balance_delta(
            UnifiedSalesRepository(db), CustomerPaymentRepository(db), customer_id, "2025-12-31",
            RefundRepository(db),
        )
        assert delta == 1000

    def test_sale_after_cutoff_is_excluded(self, db):
        customer_id = _insert_customer(db)
        _insert_wire_sale(db, customer_id, 1000, "2026-01-15 10:00:00")
        delta = dbm._customer_balance_delta(
            UnifiedSalesRepository(db), CustomerPaymentRepository(db), customer_id, "2025-12-31",
            RefundRepository(db),
        )
        assert delta == 0

    def test_settled_sale_and_payment_both_reduce_debt(self, db):
        customer_id = _insert_customer(db)
        _insert_wire_sale(db, customer_id, 1000, "2025-06-01 10:00:00", paid=1, paid_at="2025-07-01 10:00:00")
        payment_repo = CustomerPaymentRepository(db)
        payment_repo.create(customer_id, amount=200, payment_date="2025-08-01")
        delta = dbm._customer_balance_delta(
            UnifiedSalesRepository(db), payment_repo, customer_id, "2025-12-31", RefundRepository(db),
        )
        # 1000 debt - 1000 settled - 200 separately paid (test data, not realistic
        # double payment, just exercising both Potrazuje sources at once)
        assert delta == -200

    def test_unpaid_sponsor_sale_before_cutoff_counts_as_loyalty_debt(self, db):
        buyer_id = _insert_customer(db, name="Lojaliti kupac")
        _insert_sponsor_sale(db, buyer_id, 300, "2025-06-01 10:00:00")
        delta = dbm._customer_balance_delta(
            UnifiedSalesRepository(db), CustomerPaymentRepository(db), buyer_id, "2025-12-31",
            RefundRepository(db),
        )
        assert delta == 300

    def test_sponsor_sale_after_cutoff_is_excluded(self, db):
        buyer_id = _insert_customer(db, name="Lojaliti kupac")
        _insert_sponsor_sale(db, buyer_id, 300, "2026-01-15 10:00:00")
        delta = dbm._customer_balance_delta(
            UnifiedSalesRepository(db), CustomerPaymentRepository(db), buyer_id, "2025-12-31",
            RefundRepository(db),
        )
        assert delta == 0

    def test_sponsor_settle_adjustment_before_cutoff_reduces_loyalty_debt(self, db):
        buyer_id = _insert_customer(db, name="Lojaliti kupac")
        sale_id = _insert_sponsor_sale(db, buyer_id, 300, "2025-06-01 10:00:00")
        _insert_sponsor_adjustment(db, sale_id, 300, "2025-07-01 10:00:00", reason="sponsor_settle")
        delta = dbm._customer_balance_delta(
            UnifiedSalesRepository(db), CustomerPaymentRepository(db), buyer_id, "2025-12-31",
            RefundRepository(db),
        )
        assert delta == 0


class TestSupplierBalanceDelta:
    def test_invoice_before_cutoff_counts_as_debt(self, db):
        supplier_id = _insert_supplier(db, name="Dobavljac A")
        _insert_invoice(db, "Dobavljac A", 500, "2025-03-01")
        delta = dbm._supplier_balance_delta(
            InvoiceRepository(db), SupplierPaymentRepository(db), "Dobavljac A", supplier_id, "2025-12-31"
        )
        assert delta == 500

    def test_payment_reduces_debt(self, db):
        supplier_id = _insert_supplier(db, name="Dobavljac A")
        _insert_invoice(db, "Dobavljac A", 500, "2025-03-01")
        payment_repo = SupplierPaymentRepository(db)
        payment_repo.create(supplier_id, amount=500, payment_date="2025-04-01")
        delta = dbm._supplier_balance_delta(
            InvoiceRepository(db), payment_repo, "Dobavljac A", supplier_id, "2025-12-31"
        )
        assert delta == 0


class TestCleanupGroups:
    def test_delete_sales_clears_sales_domain(self, db):
        customer_id = _insert_customer(db)
        sale_id = _insert_wire_sale(db, customer_id, 1000, "2025-06-01 10:00:00")
        with db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "INSERT INTO sold_items (sale_id, item, item_price, quantity, total) VALUES (?, 'X', 10, 1, 10)",
                (sale_id,),
            )
            cursor.execute(
                "INSERT INTO fiscal_invoices (sale_id, raw_response) VALUES (?, '{}')", (sale_id,)
            )
            cursor.execute(
                "INSERT INTO refunds (original_sale_id, item, quantity, refund_amount, refund_method) "
                "VALUES (?, 'X', 1, 10, 'cash')",
                (sale_id,),
            )

        with db.get_connection() as conn:
            cursor = conn.cursor()
            dbm._delete_sales(cursor)

        assert dbm._count(db, "SELECT COUNT(*) FROM sales") == 0
        assert dbm._count(db, "SELECT COUNT(*) FROM sold_items") == 0
        assert dbm._count(db, "SELECT COUNT(*) FROM fiscal_invoices") == 0
        assert dbm._count(db, "SELECT COUNT(*) FROM refunds") == 0
        # Customer itself is a separate group, untouched here
        assert dbm._count(db, "SELECT COUNT(*) FROM customers") == 1

    def test_delete_customers_clears_customers_and_payments(self, db):
        customer_id = _insert_customer(db)
        CustomerPaymentRepository(db).create(customer_id, amount=100, payment_date="2025-01-01")
        with db.get_connection() as conn:
            cursor = conn.cursor()
            dbm._delete_customers(cursor)
        assert dbm._count(db, "SELECT COUNT(*) FROM customers") == 0
        assert dbm._count(db, "SELECT COUNT(*) FROM customer_payments") == 0


class TestRunRollover:
    def test_rollover_writes_opening_balance_and_deletes_old_rows(self, db, monkeypatch):
        customer_id = _insert_customer(db, name="Kupac A")
        _insert_wire_sale(db, customer_id, 1000, "2025-06-01 10:00:00")
        new_sale_id = _insert_wire_sale(db, customer_id, 300, "2026-02-01 10:00:00")

        supplier_id = _insert_supplier(db, name="Dobavljac A")
        _insert_invoice(db, "Dobavljac A", 500, "2025-03-01")

        monkeypatch.setattr(dbm, "backup_full_project", lambda _db: "fake_backup.zip")
        inputs = iter(["2025-12-31", "da"])
        monkeypatch.setattr("builtins.input", lambda _prompt="": next(inputs))

        dbm.run_rollover(db)

        customer = CustomerRepository(db).get_by_id(customer_id)
        assert customer["opening_balance"] == 1000

        supplier = SupplierRepository(db).get_by_id(supplier_id)
        assert supplier["opening_balance"] == 500

        # Old (pre-cutoff) sale gone, new (post-cutoff) sale kept
        with db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT id FROM sales")
            remaining_ids = {row[0] for row in cursor.fetchall()}
        assert remaining_ids == {new_sale_id}

        assert dbm._count(db, "SELECT COUNT(*) FROM invoice") == 0

    def test_rollover_aborts_when_backup_fails(self, db, monkeypatch):
        customer_id = _insert_customer(db, name="Kupac A")
        _insert_wire_sale(db, customer_id, 1000, "2025-06-01 10:00:00")

        monkeypatch.setattr(dbm, "backup_full_project", lambda _db: None)
        inputs = iter(["2025-12-31", "da"])
        monkeypatch.setattr("builtins.input", lambda _prompt="": next(inputs))

        dbm.run_rollover(db)

        # Backup failed -> nothing should have been touched
        customer = CustomerRepository(db).get_by_id(customer_id)
        assert customer["opening_balance"] == 0
        assert dbm._count(db, "SELECT COUNT(*) FROM sales") == 1
