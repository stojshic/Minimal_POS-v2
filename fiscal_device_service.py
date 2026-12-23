"""
Bridges POSService's sale data to a real Intraster E-SDC fiscal device.

See fiscal_device.py for the underlying REST client and uputstvo_za_programere.pdf
for the vendor's reference docs. When no device is configured (FISCAL_DEVICE_CONFIG
in config.py) or the device is unreachable, POSService falls back to
receipt_printer.FiscalReceipt's text-only simulation - a sale is never
blocked by a device failure either way.
"""
from __future__ import annotations

import logging
import os
import threading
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

    def __init__(self, base_url: str, pin: Optional[str] = None, pfr_number: Optional[str] = None, timeout: float = 5.0):
        self.client = FiscalDeviceClient(base_url, timeout=timeout)
        self.pin = pin
        self.pfr_number = (pfr_number or "").strip() or None
        self._pin_verified = False
        self._pfr_verified = False
        self._tax_labels: list[dict] = []  # [{"rate": 20.0, "label": "A"}, ...]
        self._tax_labels_fetched_at = 0.0
        # This service is a single shared instance across all requests (see
        # pos_api.py's get_services) - a store with two cashiers on two PCs
        # both talk to the one physical device through it. Without this, two
        # near-simultaneous checkouts would fire concurrent HTTP requests at
        # that one device with no serialization on either side, and could
        # also race on the PIN/tax-label state above (one thread acting on
        # state another thread just invalidated).
        self._lock = threading.Lock()

    def ensure_pin_verified(self) -> None:
        """Verifies the configured PIN with the device if not already done
        this process's lifetime. Cheap no-op once verified - the device
        keeps the PIN in RAM until the smart card is removed or it's
        powered off, so there's no need to re-send it before every sale."""
        if self._pin_verified:
            return
        if not self.pin:
            raise FiscalDeviceError(
                "PIN fiskalnog uređaja nije podešen (Podešavanja > Podaci o fiskalnoj kasi)."
            )
        code = self.client.verify_pin(self.pin)
        if code != "0100":
            raise FiscalDeviceError(
                f"Verifikacija PIN-a nije uspela: {describe_status_code(code)}", code=code
            )
        self._pin_verified = True

    def ensure_pfr_matches(self) -> None:
        """Refuses to fiscalize if the admin-configured Broj PFR doesn't
        match the connected device's own identity, read from GET /status's
        lastInvoiceNumber ("requestedBy-signedBy-counter" - see
        uputstvo_za_programere.pdf). Anti-counterfeiting: licensing is keyed
        off this same PFR value (see LicenseService), so a PFR that doesn't
        actually belong to the connected device must not be allowed to
        fiscalize under it. Skipped entirely if no PFR is configured.

        A brand-new device (never issued an invoice) has nothing here to
        compare against - see create_invoice's own post-print check for
        that case, which _check_pfr_identity leaves this unresolved for."""
        if self._pfr_verified or not self.pfr_number:
            return
        status = self.client.get_status()
        self._check_pfr_identity(status.get("lastInvoiceNumber") or "")

    def _check_pfr_identity(self, identity_source: str) -> None:
        """Compares a "requestedBy-signedBy-..." identity string against
        the configured Broj PFR, confirming the match (so neither this nor
        create_invoice's post-print check ever bothers again for this
        process) only when there was actually something to compare - an
        empty string (device has never issued an invoice) leaves it
        unresolved rather than silently trusting a device we've never
        really verified, so the very next invoice - which this device will
        by then have issued, one way or another - gets checked instead."""
        parts = identity_source.split("-")
        if len(parts) < 2:
            return
        device_identity = f"{parts[0]}-{parts[1]}"
        if device_identity.upper() != self.pfr_number.upper():
            raise FiscalDeviceError(
                f"Podešeni Broj PFR ({self.pfr_number}) ne odgovara povezanom uređaju "
                f"({device_identity}). Fiskalizacija je obustavljena."
            )
        self._pfr_verified = True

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
        on any failure - the caller decides whether/how to fall back.

        Holds the service-wide lock for its whole body: two cashiers
        fiscalizing at the same moment must never reach the device with two
        concurrent requests - the second one simply waits its turn."""
        with self._lock:
            self.ensure_pin_verified()
            # A Training invoice is explicitly not a real fiscal act - just a
            # test print to verify the device/SUF-sandbox round-trip (see
            # pos_api.py's fiscalize-as-training) - so the PFR anti-
            # counterfeiting match doesn't apply here: a placeholder Broj
            # PFR of "DEMO" (how a store engages DEMO mode in the first
            # place) must never block the one explicit way to test-print on
            # a real connected device. Every other invoice type still goes
            # through the full check below.
            if invoice_type != InvoiceType.TRAINING:
                self.ensure_pfr_matches()
            # A prior free-text kitchen/bill ticket (see print_free_text)
            # may have left auto-print off on the device - restore it
            # unconditionally so every real fiscal sale/refund still
            # prints its own receipt automatically, per the manual.
            self.client.set_auto_print(True)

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
                result = self.client.create_invoice(payload)
            except FiscalDeviceError as exc:
                if exc.code == "1500":
                    # PIN needs re-entry (card removed, device restarted, etc).
                    # Retry verification once before giving up on this invoice.
                    self._pin_verified = False
                    self.ensure_pin_verified()
                    result = self.client.create_invoice(payload)
                else:
                    raise

            if invoice_type != InvoiceType.TRAINING and not self._pfr_verified and self.pfr_number:
                # ensure_pfr_matches() above had nothing to compare against
                # (device had never issued an invoice) - it has now, so
                # check its own invoiceNumber instead. This invoice has
                # already been signed by the device regardless of the
                # outcome here - that can't be undone - but a mismatch
                # still raises, so every subsequent attempt is blocked
                # before printing (the next ensure_pfr_matches() call will
                # see this invoice in lastInvoiceNumber and catch it then).
                self._check_pfr_identity(result.get("invoiceNumber") or "")

            return result

    def print_free_text(self, text: str) -> tuple[bool, str]:
        """Prints arbitrary ticket text - a kitchen/bar order ticket routed
        through the fiscal device instead of a dedicated thermal printer,
        for stores with only one printer (see store_printer_mode) - on the
        device's own receipt roll via POST /api/datecs/post_free_text. Not
        a fiscal act, so only the PIN (not the PFR match) is verified.

        Also serialized via the same lock as create_invoice - this and a
        fiscal sale share the one physical device and must not overlap."""
        try:
            with self._lock:
                self.ensure_pin_verified()
                # Per the manual: free-text printing is silently ineffective
                # unless auto-print of the fiscal receipt is off first.
                self.client.set_auto_print(False)
                lines = text.replace("\r\n", "\n").split("\n")
                self.client.post_free_text("".join(f"{line}\r\n" for line in lines))
                return True, "Odštampano na fiskalnom uređaju"
        except FiscalDeviceError as exc:
            return False, str(exc)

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


def create_fiscal_device_service(
    config: dict, pin: Optional[str] = None, pfr_number: Optional[str] = None
) -> Optional[FiscalDeviceService]:
    """Builds a FiscalDeviceService from FISCAL_DEVICE_CONFIG (config.py)
    merged with the admin-entered values from the settings table - Broj
    PFR, PIN fiskalnog uređaja and IP adresa uređaja (Podešavanja > Podaci
    o fiskalnoj kasi) - or returns None when no device IP is configured,
    in which case callers use the text-only simulation. `pin`/`pfr_number`
    come from pos_api.py's get_services; the FISCAL_DEVICE_PIN environment
    variable is kept as a fallback for the PIN when no setting is saved."""
    if not config.get("enabled"):
        return None
    return FiscalDeviceService(
        base_url=config["base_url"],
        pin=pin or os.environ.get("FISCAL_DEVICE_PIN"),
        pfr_number=pfr_number,
        timeout=config.get("request_timeout", 5),
    )
