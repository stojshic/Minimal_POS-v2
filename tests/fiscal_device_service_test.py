import pytest

from fiscal_device import FiscalDeviceError, InvoiceType, TransactionType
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


def _sale_data(payment_type="cash", **payment_overrides):
    payment_info = {"payment_type": payment_type, **payment_overrides}
    return {
        "items": [
            {"item": "Pepsi 2 l", "price": 110.0, "quantity": 1, "vat_rate": 0.20, "total": 110.0},
            {"item": "Hleb", "price": 90.0, "quantity": 1, "vat_rate": 0.10, "total": 90.0},
        ],
        "payment_info": payment_info,
        "customer_info": None,
    }


def test_resolve_label_matches_live_tax_rates(mock_device):
    _, base_url = mock_device
    service = FiscalDeviceService(base_url, pin="1111")
    assert service.resolve_label(0.20) == "A"
    assert service.resolve_label(0.10) == "Đ"


def test_resolve_label_no_match_raises(mock_device):
    _, base_url = mock_device
    service = FiscalDeviceService(base_url, pin="1111")
    with pytest.raises(FiscalDeviceError):
        service.resolve_label(0.17)


def test_create_invoice_happy_path(mock_device):
    state, base_url = mock_device
    service = FiscalDeviceService(base_url, pin="1111")

    result = service.create_invoice(_sale_data(), invoice_type=InvoiceType.NORMAL,
                                     transaction_type=TransactionType.SALE)

    assert result["invoiceNumber"].startswith("MOCK0001")
    sent = state.invoices_received[0]
    assert sent["invoiceType"] == 0
    assert sent["transactionType"] == 0
    assert sent["payment"] == [{"amount": 200.0, "paymentType": 1}]
    assert sent["items"][0]["labels"] == ["A"]
    assert sent["items"][1]["labels"] == ["Đ"]


def test_create_invoice_restores_auto_print(mock_device):
    """A prior free-text ticket may have left auto-print off - a real
    invoice must always force it back on first, per the manual."""
    state, base_url = mock_device
    service = FiscalDeviceService(base_url, pin="1111")

    service.create_invoice(_sale_data(), invoice_type=InvoiceType.NORMAL,
                            transaction_type=TransactionType.SALE)

    assert state.auto_print_calls[-1] is True


def test_print_free_text_disables_auto_print_first(mock_device):
    """Per the manual, free-text printing is silently ineffective unless
    auto-print of the fiscal receipt is off first."""
    state, base_url = mock_device
    service = FiscalDeviceService(base_url, pin="1111")

    ok, _ = service.print_free_text("=== KUHINJA ===\r\nPepsi x1\r\n")

    assert ok
    assert state.auto_print_calls[-1] is False


def test_split_payment_builds_two_entries(mock_device):
    state, base_url = mock_device
    service = FiscalDeviceService(base_url, pin="1111")

    service.create_invoice(_sale_data("split", cash_amount=50.0, card_amount=150.0))

    sent = state.invoices_received[0]
    assert sent["payment"] == [
        {"amount": 50.0, "paymentType": 1},
        {"amount": 150.0, "paymentType": 2},
    ]


def test_pfr_mismatch_blocks_before_printing_when_device_has_history(mock_device):
    state, base_url = mock_device
    state.last_invoice_number = "OTHER001-OTHER001-9"  # device already has history
    service = FiscalDeviceService(base_url, pin="1111", pfr_number="WRONG001-WRONG001")

    with pytest.raises(FiscalDeviceError):
        service.create_invoice(_sale_data())

    assert state.invoices_received == []  # blocked before any invoice was sent


def test_pfr_mismatch_on_fresh_device_allows_first_invoice_then_blocks_second(mock_device):
    """A brand-new device (no invoice history yet) has nothing to compare
    the configured PFR against - the first invoice goes through (can't be
    undone), but its own invoiceNumber reveals the real mismatch right
    after, so every subsequent attempt is blocked before printing."""
    state, base_url = mock_device
    assert state.last_invoice_number == ""
    service = FiscalDeviceService(base_url, pin="1111", pfr_number="WRONG001-WRONG001")

    with pytest.raises(FiscalDeviceError):
        service.create_invoice(_sale_data())
    assert len(state.invoices_received) == 1  # first one slipped through

    with pytest.raises(FiscalDeviceError):
        service.create_invoice(_sale_data())
    assert len(state.invoices_received) == 1  # second one never reached the device


def test_pfr_match_confirms_and_stops_checking(mock_device):
    state, base_url = mock_device
    service = FiscalDeviceService(base_url, pin="1111", pfr_number=state.device_identity)

    service.create_invoice(_sale_data())
    assert service._pfr_verified is True

    service.create_invoice(_sale_data())
    assert len(state.invoices_received) == 2


def test_training_invoice_bypasses_pfr_mismatch(mock_device):
    """A placeholder Broj PFR of "DEMO" (how a store engages DEMO mode) must
    never block the one explicit way to test-print a real "Obuka Prodaja"
    invoice on a real connected device (pos_api.py's fiscalize-as-training)."""
    state, base_url = mock_device
    state.last_invoice_number = "OTHER001-OTHER001-9"  # device already has history
    service = FiscalDeviceService(base_url, pin="1111", pfr_number="DEMO")

    result = service.create_invoice(_sale_data(), invoice_type=InvoiceType.TRAINING)

    assert len(state.invoices_received) == 1
    assert result["invoiceNumber"]
    assert service._pfr_verified is False  # still unresolved for real invoices


def test_missing_pin_raises_before_any_call(mock_device):
    _, base_url = mock_device
    service = FiscalDeviceService(base_url, pin=None)
    with pytest.raises(FiscalDeviceError):
        service.create_invoice(_sale_data())


def test_wrong_pin_raises(mock_device):
    _, base_url = mock_device
    service = FiscalDeviceService(base_url, pin="0000")
    with pytest.raises(FiscalDeviceError):
        service.create_invoice(_sale_data())


def test_retries_once_when_device_demands_pin_again(mock_device):
    """Simulates the card being removed/re-inserted mid-session (status
    code 1500): the service should silently re-verify and retry, rather
    than failing the sale."""
    state, base_url = mock_device
    service = FiscalDeviceService(base_url, pin="1111")
    service.ensure_pin_verified()

    state.force_pin_required_once = True
    result = service.create_invoice(_sale_data())

    assert result["invoiceNumber"].startswith("MOCK0001")
    assert len(state.invoices_received) == 1


def test_training_invoice_type_when_not_fiscal_mode(mock_device):
    state, base_url = mock_device
    service = FiscalDeviceService(base_url, pin="1111")

    service.print_sale_receipt(_sale_data(), fiscal_mode=False)

    assert state.invoices_received[0]["invoiceType"] == int(InvoiceType.TRAINING)


def test_create_refund_invoice_references_original(mock_device):
    state, base_url = mock_device
    service = FiscalDeviceService(base_url, pin="1111")

    service.create_refund_invoice(
        _sale_data(),
        original_invoice_number="MOCK0001-MOCK0001-1",
        original_sdc_date_time="2026-01-01T00:00:01+01:00",
    )

    sent = state.invoices_received[0]
    assert sent["invoiceType"] == int(InvoiceType.NORMAL)
    assert sent["transactionType"] == int(TransactionType.REFUND)
    assert sent["referentDocumentNumber"] == "MOCK0001-MOCK0001-1"
    assert sent["referentDocumentDT"] == "2026-01-01T00:00:01+01:00"


def test_create_copy_invoice_references_original(mock_device):
    state, base_url = mock_device
    service = FiscalDeviceService(base_url, pin="1111")

    service.create_copy_invoice(_sale_data(), original_invoice_number="MOCK0001-MOCK0001-1")

    sent = state.invoices_received[0]
    assert sent["invoiceType"] == int(InvoiceType.COPY)
    assert sent["transactionType"] == int(TransactionType.SALE)
    assert sent["referentDocumentNumber"] == "MOCK0001-MOCK0001-1"
