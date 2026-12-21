import pytest

from pos_db_layer import (
    Database, InventoryRepository, UnifiedSalesRepository, RefundRepository,
    CustomerRepository, CustomerPaymentRepository,
)
from pos_business_logic import POSService, RefundService, PaymentInfo


def _make_db(tmp_path):
    database = Database(str(tmp_path / "test.db"))
    with database.get_connection() as conn:
        conn.execute(
            "INSERT INTO inventory (item, price, quantity, vat_rate) VALUES (?, ?, ?, ?)",
            ("Kabl 100m", 10.0, 500, 0.20),
        )
    return database


def _setup(tmp_path):
    db = _make_db(tmp_path)
    inv_repo = InventoryRepository(db)
    unified_repo = UnifiedSalesRepository(db)
    refund_repo = RefundRepository(db)
    customer_repo = CustomerRepository(db)
    payment_repo = CustomerPaymentRepository(db)

    pos = POSService(
        inventory_repo=inv_repo, sales_repo=None, invoice_repo=None,
        customer_repo=customer_repo, unified_sales_repo=unified_repo,
    )
    refund = RefundService(
        sales_repo=None, inventory_repo=inv_repo, refund_repo=refund_repo,
        unified_sales_repo=unified_repo,
    )

    loyalty_id = customer_repo.create(name="Pera Lojaliti", is_loyalty_buyer=True)
    item = inv_repo.search("Kabl")[0]
    return inv_repo, unified_repo, refund_repo, customer_repo, payment_repo, pos, refund, loyalty_id, item


def test_sponsor_sale_starts_unpaid_and_decrements_inventory(tmp_path):
    inv_repo, unified_repo, refund_repo, customer_repo, payment_repo, pos, refund, loyalty_id, item = _setup(tmp_path)

    result = pos.sell_items(
        [{'id': item['id'], 'quantity': 100}],
        PaymentInfo(payment_type='cash', sponsor_buyer_id=loyalty_id),
    )

    assert result.success
    assert result.sale_type == 'sponsor'
    assert inv_repo.get_by_id(item['id'])['quantity'] == 400

    sale = unified_repo.get_sale_with_items(result.sale_id)['sale']
    assert sale['paid'] == 0
    unpaid = unified_repo.get_unpaid_sponsor_sales(loyalty_id)
    assert len(unpaid) == 1 and unpaid[0]['id'] == result.sale_id


def test_partial_sponsor_return_restocks_and_reduces_owed(tmp_path):
    inv_repo, unified_repo, refund_repo, customer_repo, payment_repo, pos, refund, loyalty_id, item = _setup(tmp_path)

    result = pos.sell_items(
        [{'id': item['id'], 'quantity': 100}],
        PaymentInfo(payment_type='cash', sponsor_buyer_id=loyalty_id),
    )
    assert result.success

    success, message = refund.process_sponsor_adjustment(
        sale_id=result.sale_id, item_name="Kabl 100m", quantity=20, kind='return',
    )
    assert success
    assert inv_repo.get_by_id(item['id'])['quantity'] == 420  # 500 - 100 + 20

    adjustments = refund_repo.get_sponsor_adjustments_for_buyer(loyalty_id)
    assert len(adjustments) == 1
    assert adjustments[0]['reason'] == 'sponsor_return'
    assert adjustments[0]['refund_amount'] == pytest.approx(200.0)  # 20 * 10.0


def test_sponsor_adjustment_cannot_exceed_remaining_quantity(tmp_path):
    inv_repo, unified_repo, refund_repo, customer_repo, payment_repo, pos, refund, loyalty_id, item = _setup(tmp_path)

    result = pos.sell_items(
        [{'id': item['id'], 'quantity': 100}],
        PaymentInfo(payment_type='cash', sponsor_buyer_id=loyalty_id),
    )
    assert result.success

    success, _ = refund.process_sponsor_adjustment(
        sale_id=result.sale_id, item_name="Kabl 100m", quantity=80, kind='return',
    )
    assert success

    # Only 20 left returnable/settleable - asking for more must fail.
    success, message = refund.process_sponsor_adjustment(
        sale_id=result.sale_id, item_name="Kabl 100m", quantity=30, kind='settle',
    )
    assert not success
    assert "Preostalo" in message


def test_offbook_payment_settles_oldest_unpaid_sponsor_sale_fifo(tmp_path):
    inv_repo, unified_repo, refund_repo, customer_repo, payment_repo, pos, refund, loyalty_id, item = _setup(tmp_path)

    first = pos.sell_items(
        [{'id': item['id'], 'quantity': 100}],
        PaymentInfo(payment_type='cash', sponsor_buyer_id=loyalty_id),
    )
    second = pos.sell_items(
        [{'id': item['id'], 'quantity': 50}],
        PaymentInfo(payment_type='cash', sponsor_buyer_id=loyalty_id),
    )
    assert first.success and second.success

    # Return 20 of the first sale, so only 800 RSD (80 * 10.0) remains owed on it.
    refund.process_sponsor_adjustment(
        sale_id=first.sale_id, item_name="Kabl 100m", quantity=20, kind='return',
    )

    # Off-the-books settlement for exactly the first bill's remaining debt.
    payment_repo.create(customer_id=loyalty_id, amount=800.0, payment_date="2026-12-20")

    first_sale = unified_repo.get_sale_with_items(first.sale_id)['sale']
    second_sale = unified_repo.get_sale_with_items(second.sale_id)['sale']
    assert first_sale['paid'] == 1
    assert second_sale['paid'] == 0

    remaining_unpaid = unified_repo.get_unpaid_sponsor_sales(loyalty_id)
    assert len(remaining_unpaid) == 1 and remaining_unpaid[0]['id'] == second.sale_id


def test_wire_transfer_fifo_settlement_unchanged(tmp_path):
    """Regression check: the pre-existing wire-transfer FIFO path (no
    sponsor sales involved at all) must behave exactly as before."""
    inv_repo, unified_repo, refund_repo, customer_repo, payment_repo, pos, refund, loyalty_id, item = _setup(tmp_path)

    b2b_id = customer_repo.create(name="Firma DOO", is_company=True, pib="123456789")
    sale = pos.sell_items(
        [{'id': item['id'], 'quantity': 10}],
        PaymentInfo(payment_type='wire_transfer', customer_id=b2b_id),
    )
    assert sale.success

    payment_repo.create(customer_id=b2b_id, amount=100.0, payment_date="2026-12-20")

    sale_row = unified_repo.get_sale_with_items(sale.sale_id)['sale']
    assert sale_row['paid'] == 1
