import pytest

from pos_db_layer import Database, InventoryRepository, UnifiedSalesRepository, RefundRepository, FiscalInvoiceRepository
from pos_business_logic import POSService, RefundService, PaymentInfo
from fiscal_device_service import FiscalDeviceService
from mock_fiscal_device_server import make_server


@pytest.fixture
def mock_device():
    server, state, base_url = make_server()
    try:
        yield state, base_url
    finally:
        server.shutdown()
        server.server_close()


def _make_db(tmp_path):
    database = Database(str(tmp_path / "test.db"))
    with database.get_connection() as conn:
        conn.execute(
            "INSERT INTO inventory (item, price, quantity, vat_rate) VALUES (?, ?, ?, ?)",
            ("Pepsi 2 l", 110.0, 10, 0.20),
        )
    return database


def test_whole_receipt_refund_creates_real_refund_invoice(tmp_path, mock_device):
    """A refund is legally its own fiscal document (transactionType=Refund
    referencing the original invoiceNumber), not just a DB bookkeeping
    entry - when a device is configured and the original sale was really
    fiscalized, process_refund must produce one."""
    _, base_url = mock_device
    db = _make_db(tmp_path)
    inv_repo = InventoryRepository(db)
    unified_repo = UnifiedSalesRepository(db)
    refund_repo = RefundRepository(db)
    fiscal_invoices = FiscalInvoiceRepository(db)
    fiscal_device = FiscalDeviceService(base_url, pin="1111")

    pos = POSService(
        inventory_repo=inv_repo, sales_repo=None, invoice_repo=None,
        unified_sales_repo=unified_repo,
        fiscal_device_service=fiscal_device, fiscal_invoice_repo=fiscal_invoices,
    )
    refund = RefundService(
        sales_repo=None, inventory_repo=inv_repo, refund_repo=refund_repo,
        unified_sales_repo=unified_repo,
        fiscal_device_service=fiscal_device, fiscal_invoice_repo=fiscal_invoices,
    )

    item = inv_repo.search("Pepsi")[0]
    sale_result = pos.sell_items(
        [{'id': item['id'], 'quantity': 2}],
        PaymentInfo(payment_type='cash', amount_tendered=220.0),
    )
    assert sale_result.success

    success, message = refund.process_refund(
        sale_id=sale_result.sale_id, item_name=None, quantity=0,
        refund_method='cash', whole_receipt=True,
    )

    assert success
    assert "Fiskalni povraćaj" in message
    refund_doc = fiscal_invoices.get_for_sale(sale_result.sale_id, kind='refund')
    assert refund_doc is not None
    assert refund_doc['raw_response']['invoiceNumber']


def test_refund_without_original_fiscal_doc_is_noted_not_fabricated(tmp_path, mock_device):
    """A sale made before any device existed (simulated-only) has nothing
    real to reference - the refund itself still succeeds in the DB, but no
    fiscal document is fabricated for it, and the gap is surfaced in the
    message instead of silently pretending it was handled."""
    _, base_url = mock_device
    db = _make_db(tmp_path)
    inv_repo = InventoryRepository(db)
    unified_repo = UnifiedSalesRepository(db)
    refund_repo = RefundRepository(db)
    fiscal_invoices = FiscalInvoiceRepository(db)
    fiscal_device = FiscalDeviceService(base_url, pin="1111")

    # Sale made with NO device configured (today's common case).
    pos = POSService(
        inventory_repo=inv_repo, sales_repo=None, invoice_repo=None,
        unified_sales_repo=unified_repo, fiscal_invoice_repo=fiscal_invoices,
    )
    item = inv_repo.search("Pepsi")[0]
    sale_result = pos.sell_items(
        [{'id': item['id'], 'quantity': 1}],
        PaymentInfo(payment_type='cash', amount_tendered=110.0),
    )
    assert sale_result.success

    # Refund happens later, after a device was installed.
    refund = RefundService(
        sales_repo=None, inventory_repo=inv_repo, refund_repo=refund_repo,
        unified_sales_repo=unified_repo,
        fiscal_device_service=fiscal_device, fiscal_invoice_repo=fiscal_invoices,
    )
    success, message = refund.process_refund(
        sale_id=sale_result.sale_id, item_name=None, quantity=0,
        refund_method='cash', whole_receipt=True,
    )

    assert success
    assert "NIJE fiskalno odštampan" in message
    assert fiscal_invoices.get_for_sale(sale_result.sale_id, kind='refund') is None


def test_refund_without_device_configured_has_no_fiscal_note(tmp_path, mock_device):
    """No device at all (neither for the sale nor the refund): refund
    bookkeeping proceeds exactly as before this feature existed, no
    fiscal-related text appended."""
    _, base_url = mock_device
    db = _make_db(tmp_path)
    inv_repo = InventoryRepository(db)
    unified_repo = UnifiedSalesRepository(db)
    refund_repo = RefundRepository(db)

    pos = POSService(
        inventory_repo=inv_repo, sales_repo=None, invoice_repo=None,
        unified_sales_repo=unified_repo,
    )
    refund = RefundService(
        sales_repo=None, inventory_repo=inv_repo, refund_repo=refund_repo,
        unified_sales_repo=unified_repo,
    )

    item = inv_repo.search("Pepsi")[0]
    sale_result = pos.sell_items(
        [{'id': item['id'], 'quantity': 1}],
        PaymentInfo(payment_type='cash', amount_tendered=110.0),
    )
    success, message = refund.process_refund(
        sale_id=sale_result.sale_id, item_name=None, quantity=0,
        refund_method='cash', whole_receipt=True,
    )

    assert success
    assert "fiskal" not in message.lower()
