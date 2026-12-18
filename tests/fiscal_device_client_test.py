import pytest

from fiscal_device import FiscalDeviceClient, FiscalDeviceError
from mock_fiscal_device_server import make_server


@pytest.fixture
def mock_device():
    server, state, base_url = make_server()
    try:
        yield state, base_url
    finally:
        server.shutdown()
        server.server_close()


def test_verify_pin_correct(mock_device):
    state, base_url = mock_device
    client = FiscalDeviceClient(base_url)
    assert client.verify_pin(state.correct_pin) == "0100"


def test_verify_pin_wrong(mock_device):
    _, base_url = mock_device
    client = FiscalDeviceClient(base_url)
    assert client.verify_pin("0000") == "2100"


def test_get_status_exposes_tax_rates(mock_device):
    _, base_url = mock_device
    client = FiscalDeviceClient(base_url)
    status = client.get_status()
    assert status["isPinRequired"] is True
    categories = status["currentTaxRates"]["taxCategories"]
    rates = {rate["label"]: rate["rate"] for cat in categories for rate in cat["taxRates"]}
    assert rates == {"A": 20, "Đ": 10}


def test_create_invoice_before_pin_fails(mock_device):
    _, base_url = mock_device
    client = FiscalDeviceClient(base_url)
    with pytest.raises(FiscalDeviceError):
        client.create_invoice({"invoiceType": 0, "transactionType": 0, "payment": [], "items": []})


def test_create_invoice_after_pin_succeeds(mock_device):
    state, base_url = mock_device
    client = FiscalDeviceClient(base_url)
    client.verify_pin(state.correct_pin)

    result = client.create_invoice({
        "invoiceType": 0,
        "transactionType": 0,
        "payment": [{"amount": 100.0, "paymentType": 1}],
        "items": [{"name": "Test", "quantity": 1, "unitPrice": 100.0, "labels": ["A"], "totalAmount": 100.0}],
    })
    assert result["invoiceNumber"] == "MOCK0001-MOCK0001-1"
    assert "journal" in result
    assert state.invoices_received[0]["items"][0]["name"] == "Test"


def test_unreachable_host_raises_fiscal_device_error():
    client = FiscalDeviceClient("http://127.0.0.1:1", timeout=0.5)
    with pytest.raises(FiscalDeviceError) as exc_info:
        client.get_status()
    # Short and cashier-facing, not requests/urllib3's own wall of nested
    # MaxRetryError/NewConnectionError text.
    message = str(exc_info.value)
    assert "MaxRetryError" not in message
    assert "NewConnectionError" not in message
    assert "HTTPConnectionPool" not in message
    # Just the bare IP - no scheme, port or path.
    assert "127.0.0.1" in message
    assert "http://" not in message
    assert ":1" not in message
    assert "/api/" not in message
