import pytest

from pos_db_layer import Database, InventoryRepository, UnifiedSalesRepository, FiscalInvoiceRepository
from pos_business_logic import POSService, PaymentInfo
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


@pytest.fixture
def db(tmp_path):
    database = Database(str(tmp_path / "test.db"))
    with database.get_connection() as conn:
        conn.execute(
            "INSERT INTO inventory (item, price, quantity, vat_rate) VALUES (?, ?, ?, ?)",
            ("Pepsi 2 l", 110.0, 10, 0.20),
        )
    return database


def test_sell_items_persists_real_fiscal_result_and_invoice_number(db, mock_device):
    """The whole point of fiscal_invoices/invoice_number: a sale made while
    a real device is configured must end up with both the sales row's
    invoice_number populated and the full device response saved, so
    Istorija/refunds/reprints have something real to reference later."""
    _, base_url = mock_device
    inv_repo = InventoryRepository(db)
    unified_repo = UnifiedSalesRepository(db)
    fiscal_invoices = FiscalInvoiceRepository(db)
    fiscal_device = FiscalDeviceService(base_url, pin="1111")

    pos = POSService(
        inventory_repo=inv_repo, sales_repo=None, invoice_repo=None,
        unified_sales_repo=unified_repo,
        fiscal_device_service=fiscal_device,
        fiscal_invoice_repo=fiscal_invoices,
    )

    item = inv_repo.search("Pepsi")[0]
    result = pos.sell_items(
        [{'id': item['id'], 'quantity': 2}],
        PaymentInfo(payment_type='cash', amount_tendered=220.0),
    )

    assert result.success
    sale = unified_repo.get_sale_with_items(result.sale_id)
    assert sale['sale']['invoice_number'] == "MOCK0001-MOCK0001-1"

    saved = fiscal_invoices.get_for_sale(result.sale_id, kind='sale')
    assert saved is not None
    assert saved['invoice_number'] == "MOCK0001-MOCK0001-1"
    assert saved['raw_response']['invoiceNumber'] == "MOCK0001-MOCK0001-1"


def test_sell_items_without_device_saves_nothing_fiscal(db):
    """No device configured (the common case today): the sale still
    succeeds via the text-only simulated receipt, but there's no real
    fiscal document to save - fiscal_invoices must stay empty rather than
    fabricate one, and invoice_number must stay NULL."""
    inv_repo = InventoryRepository(db)
    unified_repo = UnifiedSalesRepository(db)
    fiscal_invoices = FiscalInvoiceRepository(db)

    pos = POSService(
        inventory_repo=inv_repo, sales_repo=None, invoice_repo=None,
        unified_sales_repo=unified_repo,
        fiscal_invoice_repo=fiscal_invoices,
    )

    item = inv_repo.search("Pepsi")[0]
    result = pos.sell_items(
        [{'id': item['id'], 'quantity': 1}],
        PaymentInfo(payment_type='cash', amount_tendered=110.0),
    )

    assert result.success
    sale = unified_repo.get_sale_with_items(result.sale_id)
    assert sale['sale']['invoice_number'] is None
    assert fiscal_invoices.list_for_sale(result.sale_id) == []
