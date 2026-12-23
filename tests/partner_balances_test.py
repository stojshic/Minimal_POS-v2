"""Deleting a mistaken payment, and the balance overview sorted by debt."""
import pytest

from partner_balances import build_partner_balances
from pdf_partner_balances import generate_partner_balances
from pos_db_layer import (
    CustomerPaymentRepository, CustomerRepository, Database, SupplierPaymentRepository, SupplierRepository,
)


@pytest.fixture
def db(tmp_path):
    return Database(str(tmp_path / "test.db"))


def _bill(db, customer_id, total, day, paid=0, paid_at=None):
    with db.get_connection() as conn:
        return conn.execute(
            """INSERT INTO sales (customer_id, total_amount, payment_type, sale_type, paid, paid_at, created_at, receipt_number, vat_amount)
               VALUES (?, ?, 'wire_transfer', 'fiscal', ?, ?, ?, ?, 0)""",
            (customer_id, total, paid, paid_at, f"2026-01-{day:02d} 10:00:00", day),
        ).lastrowid


def _state(db, customer_id):
    with db.get_connection() as conn:
        paid = [r["paid"] for r in conn.execute("SELECT paid FROM sales ORDER BY created_at")]
        credit = conn.execute("SELECT credit_balance FROM customers WHERE id = ?", (customer_id,)).fetchone()[0]
    return paid, credit


def test_deleting_customer_payment_restores_bills_and_credit(db):
    customer = CustomerRepository(db).create(name="Firma")
    payments = CustomerPaymentRepository(db)
    for day, total in ((1, 100), (2, 200), (3, 300)):
        _bill(db, customer, total, day)
    payments.create(customer, 150, "2026-01-10")
    before = _state(db, customer)
    assert before == ([1, 0, 0], 50)

    mistake = payments.create(customer, 460, "2026-01-11")
    assert _state(db, customer) == ([1, 1, 1], 10)
    assert payments.delete(customer, mistake)
    assert _state(db, customer) == before


def test_deleting_payment_keeps_manually_confirmed_bills_paid(db):
    customer = CustomerRepository(db).create(name="Firma")
    payments = CustomerPaymentRepository(db)
    _bill(db, customer, 100, 1)
    _bill(db, customer, 500, 2, paid=1, paid_at="2026-01-05 10:00:00")
    payment = payments.create(customer, 100, "2026-01-10")
    payments.delete(customer, payment)
    assert _state(db, customer) == ([0, 1], 0)


def test_payment_can_only_be_deleted_through_its_own_partner(db):
    customers, payments = CustomerRepository(db), CustomerPaymentRepository(db)
    a, b = customers.create(name="A"), customers.create(name="B")
    payment = payments.create(a, 100, "2026-01-10")
    assert not payments.delete(b, payment)
    assert len(payments.get_all(a)) == 1

    supplier_payments = SupplierPaymentRepository(db)
    s = SupplierRepository(db).create(name="S")
    payment = supplier_payments.create(s, 100, "2026-01-10")
    assert not supplier_payments.delete(s + 1, payment)
    assert supplier_payments.delete(s, payment)
    assert supplier_payments.get_all(s) == []


CUSTOMERS = [{"id": 1, "name": "Mali", "pib": ""}, {"id": 2, "name": "Oba & Co", "pib": "111"},
             {"id": 3, "name": "Veliki", "pib": ""}]
SUPPLIERS = [{"id": 1, "name": "Oba", "pib": "111"}, {"id": 2, "name": "Dobavljač", "pib": "222"}]
CUSTOMER_SALDO = {1: 10, 2: 50, 3: 900}
SUPPLIER_SALDO = {1: -70, 2: -400}


def _ledger(customer, supplier):
    opening = CUSTOMER_SALDO[customer["id"]] if customer else 0
    potrazuje = -SUPPLIER_SALDO[supplier["id"]] if supplier else 0
    return {"opening_balance": opening, "total_duguje": 0, "total_potrazuje": potrazuje,
            "closing_balance": opening - potrazuje}


@pytest.mark.parametrize("kind, expected", [
    ("customers", [("Veliki", 900), ("Mali", 10), ("Oba & Co", -20)]),
    ("suppliers", [("Dobavljač", -400), ("Oba", -20)]),
    ("all", [("Veliki", 900), ("Mali", 10), ("Oba & Co", -20), ("Dobavljač", -400)]),
])
def test_overview_is_sorted_by_debt_and_merges_shared_pib(kind, expected):
    overview = build_partner_balances(kind, CUSTOMERS, SUPPLIERS, _ledger)
    assert [(r["name"], r["saldo"]) for r in overview["rows"]] == expected
    assert overview["total_saldo"] == sum(s for _, s in expected)
    for row in overview["rows"]:
        assert row["duguje"] - row["potrazuje"] == row["saldo"]
    assert generate_partner_balances(kind, overview, {"name": "R & O"}).startswith(b"%PDF")
