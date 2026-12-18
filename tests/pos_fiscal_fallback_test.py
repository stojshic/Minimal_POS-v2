"""
POSService._print_fiscal_receipt falls back to the text-only simulation
only when no real device is configured at all (or in DEMO mode); when a
real device IS configured, a failed call must raise FiscalDeviceError
straight up rather than silently simulating a receipt, so sell_items() can
abort the sale instead of recording one the device never confirmed. Also
must prefer the real device's own journal text when it succeeds. These are
pure unit tests - no repos/DB/network involved.
"""
import pytest

from fiscal_device import FiscalDeviceError
from pos_business_logic import POSService


def _sale_data():
    return {
        "sale_id": 1,
        "timestamp": "01.01.2026 12:00:00",
        "items": [
            {"item": "Pepsi 2 l", "price": 110.0, "quantity": 1, "vat_rate": 0.20, "total": 110.0},
        ],
        "payment_info": {
            "payment_type": "cash",
            "cash_amount": 110.0,
            "card_amount": 0.0,
            "amount_tendered": 110.0,
            "change_given": 0.0,
        },
        "customer_info": None,
    }


def _make_pos_service(fiscal_device_service=None):
    return POSService(
        inventory_repo=None,
        sales_repo=None,
        invoice_repo=None,
        fiscal_device_service=fiscal_device_service,
    )


def test_falls_back_to_simulation_when_no_device_configured():
    pos = _make_pos_service(fiscal_device_service=None)
    text = pos._print_fiscal_receipt(_sale_data())
    assert "FISKALNI" in text or "RAČUN" in text or "Pepsi" in text


class _RaisingFiscalDevice:
    def print_sale_receipt(self, sale_data, fiscal_mode):
        raise FiscalDeviceError("device unreachable")


def test_raises_when_real_device_is_configured_and_call_fails():
    pos = _make_pos_service(fiscal_device_service=_RaisingFiscalDevice())
    with pytest.raises(FiscalDeviceError):
        pos._print_fiscal_receipt(_sale_data())


class _SucceedingFiscalDevice:
    def print_sale_receipt(self, sale_data, fiscal_mode):
        return {
            "invoiceNumber": "REAL0001-REAL0001-1",
            "journal": "=== REAL FISCAL RECEIPT ===",
            "verificationUrl": "https://sandbox.suf.purs.gov.rs/v/?vl=REAL1",
        }


def test_uses_real_device_journal_when_it_succeeds():
    pos = _make_pos_service(fiscal_device_service=_SucceedingFiscalDevice())
    sale_data = _sale_data()
    text = pos._print_fiscal_receipt(sale_data)
    assert "REAL FISCAL RECEIPT" in text
    assert "https://sandbox.suf.purs.gov.rs/v/?vl=REAL1" in text
    assert sale_data["fiscal_result"]["invoiceNumber"] == "REAL0001-REAL0001-1"
