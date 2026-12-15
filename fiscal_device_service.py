"""
Bridges POSService's sale data to a real Intraster E-SDC fiscal device.

See fiscal_device.py for the underlying REST client and httpkreator/ for the
vendor's reference docs. When no device is configured (FISCAL_DEVICE_CONFIG
in config.py) or the device is unreachable, POSService falls back to
receipt_printer.FiscalReceipt's text-only simulation - a sale is never
blocked by a device failure either way.
"""
from __future__ import annotations

import logging
import os
import time
from typing import Optional

from fiscal_device import (
    FiscalDeviceClient,
    FiscalDeviceError,
    InvoiceType,
    PaymentType,
    TransactionType,
    describe_status_code,
)

logger = logging.getLogger(__name__)

# How long a cached tax-rate -> label mapping (from GET /status) stays valid
# before being refreshed. Tax rates essentially never change mid-day.
TAX_RATES_CACHE_SECONDS = 600

_PAYMENT_TYPE_MAP = {
    "cash": PaymentType.CASH,
    "card": PaymentType.CARD,
    "wire_transfer": PaymentType.WIRE_TRANSFER,
    "check": PaymentType.CHECK,
    "voucher": PaymentType.VOUCHER,
    "mobile_money": PaymentType.MOBILE_MONEY,
}


class FiscalDeviceService:
    """
    Creates and prints real fiscal invoices on a configured Intraster E-SDC
    device, resolving our VAT-rate-based items into the device's current
    tax-category labels (e.g. 0.20 -> "A").
    """

    def __init__(self, base_url: str, pin: Optional[str] = None, timeout: float = 5.0):
        self.client = FiscalDeviceClient(base_url, timeout=timeout)
        self.pin = pin
        self._pin_verified = False
        self._tax_labels: list[dict] = []  # [{"rate": 20.0, "label": "A"}, ...]
        self._tax_labels_fetched_at = 0.0

    def ensure_pin_verified(self) -> None:
        """Verifies the configured PIN with the device if not already done
        this process's lifetime. Cheap no-op once verified - the device
        keeps the PIN in RAM until the smart card is removed or it's
        powered off, so there's no need to re-send it before every sale."""
        if self._pin_verified:
            return
        if not self.pin:
            raise FiscalDeviceError(
                "FISCAL_DEVICE_PIN nije podešen (environment varijabla)."
            )
        code = self.client.verify_pin(self.pin)
        if code != "0100":
            raise FiscalDeviceError(
                f"Verifikacija PIN-a nije uspela: {describe_status_code(code)}", code=code
            )
        self._pin_verified = True

    def _refresh_tax_labels(self) -> None:
        status = self.client.get_status()
        if status.get("isPinRequired"):
            self._pin_verified = False
        for code in status.get("gsc") or []:
            if code != "0100":
                logger.warning("Fiskalni uređaj - status upozorenje: %s", describe_status_code(code))

        current = status.get("currentTaxRates") or {}
        labels = []
        for category in current.get("taxCategories", []):
            for rate_entry in category.get("taxRates", []):
                labels.append({"rate": float(rate_entry["rate"]), "label": rate_entry["label"]})
        self._tax_labels = labels
        self._tax_labels_fetched_at = time.monotonic()

    def resolve_label(self, vat_rate: float) -> str:
        """Maps a VAT rate like 0.20 (20%) to the device's current tax
        category label (e.g. "A"), using live data from GET /status."""
        stale = (time.monotonic() - self._tax_labels_fetched_at) > TAX_RATES_CACHE_SECONDS
        if not self._tax_labels or stale:
            self._refresh_tax_labels()

        percent = round(vat_rate * 100, 2)
        for entry in self._tax_labels:
            if abs(entry["rate"] - percent) < 0.01:
                return entry["label"]

        available = [entry["rate"] for entry in self._tax_labels]
        raise FiscalDeviceError(
            f"Nijedna poreska kategorija na uređaju ne odgovara stopi od {percent}%. "
            f"Dostupne stope na uređaju: {available}"
        )

    def _build_payment(self, payment_info: dict, total_amount: float) -> list[dict]:
        payment_type = (payment_info or {}).get("payment_type", "cash")
        if payment_type == "split":
            entries = []
            if payment_info.get("cash_amount"):
                entries.append({"amount": round(payment_info["cash_amount"], 2), "paymentType": int(PaymentType.CASH)})
            if payment_info.get("card_amount"):
                entries.append({"amount": round(payment_info["card_amount"], 2), "paymentType": int(PaymentType.CARD)})
            if entries:
                return entries
        mapped = _PAYMENT_TYPE_MAP.get(payment_type, PaymentType.OTHER)
        return [{"amount": round(total_amount, 2), "paymentType": int(mapped)}]

    def _build_items(self, items: list[dict]) -> list[dict]:
        built = []
        for item in items:
            total = item.get("total", item["price"] * item["quantity"])
            built.append({
                "name": str(item["item"])[:2048],
                "quantity": round(item["quantity"], 3),
                "unitPrice": round(item["price"], 2),
                "labels": [self.resolve_label(item.get("vat_rate", 0.0))],
                "totalAmount": round(total, 2),
            })
        return built

    def create_invoice(
        self,
        sale_data: dict,
        invoice_type: InvoiceType = InvoiceType.NORMAL,
        transaction_type: TransactionType = TransactionType.SALE,
        buyer_id: Optional[str] = None,
        buyer_cost_center_id: Optional[str] = None,
        referent_document_number: Optional[str] = None,
        referent_document_dt: Optional[str] = None,
    ) -> dict:
        """Creates and prints a real fiscal invoice. Raises FiscalDeviceError
        on any failure - the caller decides whether/how to fall back."""
        self.ensure_pin_verified()

        items = sale_data["items"]
        total_amount = sum(i.get("total", i["price"] * i["quantity"]) for i in items)

        payload: dict = {
            "invoiceType": int(invoice_type),
            "transactionType": int(transaction_type),
            "payment": self._build_payment(sale_data.get("payment_info") or {}, total_amount),
            "items": self._build_items(items),
        }

        customer = sale_data.get("customer_info") or {}
        resolved_buyer_id = buyer_id or customer.get("pib") or customer.get("jmbg")
        if resolved_buyer_id:
            payload["buyerId"] = str(resolved_buyer_id)
        if buyer_cost_center_id:
            payload["buyerCostCenterId"] = buyer_cost_center_id
        if referent_document_number:
            payload["referentDocumentNumber"] = referent_document_number
        if referent_document_dt:
            payload["referentDocumentDT"] = referent_document_dt

        try:
            return self.client.create_invoice(payload)
        except FiscalDeviceError as exc:
            if exc.code == "1500":
                # PIN needs re-entry (card removed, device restarted, etc).
                # Retry verification once before giving up on this invoice.
                self._pin_verified = False
                self.ensure_pin_verified()
                return self.client.create_invoice(payload)
            raise

    def print_sale_receipt(self, sale_data: dict, fiscal_mode: bool) -> dict:
        """Convenience wrapper for an ordinary (non-refund) sale.
        fiscal_mode=False prints a real "Training" invoice (non-fiscal, as
        required when the store's subscription has lapsed) instead of a
        Normal one - see LicenseService.is_fiscal_mode()."""
        invoice_type = InvoiceType.NORMAL if fiscal_mode else InvoiceType.TRAINING
        return self.create_invoice(sale_data, invoice_type=invoice_type, transaction_type=TransactionType.SALE)

    def create_refund_invoice(
        self,
        sale_data: dict,
        original_invoice_number: str,
        original_sdc_date_time: Optional[str] = None,
        invoice_type: InvoiceType = InvoiceType.NORMAL,
    ) -> dict:
        """Creates a real fiscal Refund invoice referencing the original
        sale's invoiceNumber/sdcDateTime - the legally required way to
        fiscally document a refund (a DB-only refund record isn't one).
        invoice_type should match whatever the original sale's invoiceType
        was (Normal/Training/Advance)."""
        return self.create_invoice(
            sale_data,
            invoice_type=invoice_type,
            transaction_type=TransactionType.REFUND,
            referent_document_number=original_invoice_number,
            referent_document_dt=original_sdc_date_time,
        )

    def create_copy_invoice(
        self,
        sale_data: dict,
        original_invoice_number: str,
        original_sdc_date_time: Optional[str] = None,
        transaction_type: TransactionType = TransactionType.SALE,
    ) -> dict:
        """Creates a real fiscal Copy invoice referencing the original - the
        legally correct way to "reprint" a fiscal receipt. A thermal reprint
        of already-printed paper isn't itself a fiscal act; this is a new,
        separately signed document explicitly marked as a copy of the
        original."""
        return self.create_invoice(
            sale_data,
            invoice_type=InvoiceType.COPY,
            transaction_type=transaction_type,
            referent_document_number=original_invoice_number,
            referent_document_dt=original_sdc_date_time,
        )


def create_fiscal_device_service(config: dict) -> Optional[FiscalDeviceService]:
    """Builds a FiscalDeviceService from FISCAL_DEVICE_CONFIG (config.py), or
    returns None when disabled - callers then use the text-only simulation.
    The PIN is read from the FISCAL_DEVICE_PIN environment variable, never
    from config.py, since it's a secret tied to the device's smart card."""
    if not config.get("enabled"):
        return None
    return FiscalDeviceService(
        base_url=config["base_url"],
        pin=os.environ.get("FISCAL_DEVICE_PIN"),
        timeout=config.get("request_timeout", 5),
    )
