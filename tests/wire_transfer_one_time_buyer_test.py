"""A one-time (PIB-only) buyer can now pay via wire transfer too, treated as
already paid rather than unpaid debt (no customer record to track it
against) - see POSService.sell_items' validation and `paid` flag."""
import pytest

from pos_db_layer import Database, InventoryRepository, UnifiedSalesRepository, CustomerRepository
from pos_business_logic import POSService, PaymentInfo


@pytest.fixture
def db(tmp_path):
    database = Database(str(tmp_path / "test.db"))
    with database.get_connection() as conn:
        conn.execute(
            "INSERT INTO inventory (item, price, quantity, vat_rate) VALUES (?, ?, ?, ?)",
            ("Pepsi 2 l", 110.0, 10, 0.20),
        )
    return database


def _pos(db):
    inv_repo = InventoryRepository(db)
    unified_repo = UnifiedSalesRepository(db)
    customer_repo = CustomerRepository(db)
    pos = POSService(
        inventory_repo=inv_repo, sales_repo=None, invoice_repo=None,
        unified_sales_repo=unified_repo, customer_repo=customer_repo,
    )
    item = inv_repo.search("Pepsi")[0]
    return pos, unified_repo, item


def test_wire_transfer_with_only_a_pib_succeeds_and_is_marked_paid(db):
    pos, unified_repo, item = _pos(db)
    result = pos.sell_items(
        [{'id': item['id'], 'quantity': 1}],
        PaymentInfo(payment_type='wire_transfer', buyer_pib='123456789'),
    )
    assert result.success, result.message
    sale = unified_repo.get_sale_with_items(result.sale_id)
    assert sale['sale']['paid'] == 1
    assert sale['sale']['buyer_pib'] == '123456789'
    assert sale['sale']['customer_id'] is None


def test_wire_transfer_with_registered_customer_is_still_unpaid_debt(db):
    pos, unified_repo, item = _pos(db)
    customer_id = pos.customers.create(name="Firma DOO", is_company=True, pib="987654321")
    result = pos.sell_items(
        [{'id': item['id'], 'quantity': 1}],
        PaymentInfo(payment_type='wire_transfer', customer_id=customer_id),
    )
    assert result.success, result.message
    sale = unified_repo.get_sale_with_items(result.sale_id)
    assert sale['sale']['paid'] == 0


def test_wire_transfer_with_neither_customer_nor_pib_still_rejected(db):
    pos, unified_repo, item = _pos(db)
    result = pos.sell_items(
        [{'id': item['id'], 'quantity': 1}],
        PaymentInfo(payment_type='wire_transfer'),
    )
    assert result.success is False
    assert "PIB" in result.message or "kupca" in result.message
