"""
Business logic layer for POS system
Pure business rules - no UI dependencies
"""
import json
import logging
from dataclasses import dataclass
from typing import List, Optional, Tuple, Dict, Any
from datetime import datetime, date
from receipt_printer import FiscalReceipt, OrderTicketPrinter, ReportTicketPrinter
from fiscal_device import FiscalDeviceError
from store_settings import bill_printer, drink_tickets_enabled, printer_mode, store_details

logger = logging.getLogger(__name__)


@dataclass
class PaymentInfo:
    """Payment information for sale"""
    payment_type: str  # 'cash', 'card' or 'split'
    cash_amount: float = 0.0
    card_amount: float = 0.0
    amount_tendered: float = 0.0  # How much customer gave (for cash)
    change_given: float = 0.0  # Change returned
    customer_id: Optional[int] = None  # Selected customer for invoice
    customer_tax_id_type: Optional[str] = None  # 'pib' or 'jmbg'
    buyer_pib: Optional[str] = None  # One-time buyer's PIB (no saved customer record)
    sponsor_buyer_id: Optional[int] = None  # Owner/sponsor buyer - free, non-fiscal sale
    cashier_id: Optional[int] = None  # Who's logged in and making this sale (from the JWT, never client input)


@dataclass
class SaleResult:
    """Result of a sale operation"""
    success: bool
    message: str
    remaining_quantity: Optional[float] = None
    sale_id: Optional[int] = None
    payment_info: Optional['PaymentInfo'] = None
    sale_items: Optional[List[dict]] = None  # Items in the sale for PDF
    customer_info: Optional[dict] = None  # Customer data for PDF invoice
    sale_type: str = 'fiscal'  # 'fiscal' | 'non_fiscal' | 'sponsor'
    receipt_text: Optional[str] = None  # Fiscal journal text (device, DEMO or text-sim) - see POSService._print_fiscal_receipt


@dataclass
class InvoiceItem:
    """Item to be added to invoice"""
    item_name: str
    price: float
    quantity: float
    barcode: Optional[str] = None
    vat_rate: float = 0.20
    purchase_price: float = 0


class LicenseService:
    """
    Checks and caches the store's subscription license.

    Refreshes from the licensing server at most once per calendar day
    (cached in the settings table), never on the hot checkout path. When the
    license is invalid or expired, the store runs in DEMO mode (same as
    explicitly setting Broj PFR to "DEMO") instead of blocking the sale -
    see is_demo_mode() and POSService._print_fiscal_receipt.
    """

    CACHE_KEY = "license_cache"

    def __init__(self, settings_repo, supabase_url: str,
                 supabase_key: str, warning_days: int = 10):
        self.settings = settings_repo
        self.supabase_url = supabase_url
        self.supabase_key = supabase_key
        self.warning_days = warning_days

    def _load_cache(self) -> dict:
        raw = self.settings.get(self.CACHE_KEY) if self.settings else None
        if not raw:
            return {}
        try:
            return json.loads(raw)
        except (json.JSONDecodeError, TypeError):
            return {}

    def _save_cache(self, data: dict) -> None:
        if self.settings:
            self.settings.set(self.CACHE_KEY, json.dumps(data))

    def _license_key(self) -> str:
        """The identifier checked against the licensing server: the
        admin-configured Broj PFR (bound to real fiscal hardware, so it
        can't be copied to an unlicensed install the way a PIB can). No
        fallback to PIB - an unset PFR simply checks as "" (not found),
        which is the same not-licensed state as any other invalid key."""
        pfr = self.settings.get("store_pfr_number") if self.settings else None
        return (pfr or "").strip()

    def _refresh(self) -> dict:
        """Call the licensing server. Network/config failures keep the
        previous cached verdict rather than treating a hiccup as invalid."""
        previous = self._load_cache()
        key = self._license_key()
        if key.upper() == "DEMO":
            # Magic value: always-valid, no network call - lets the store be
            # demoed offline with every add-on unlocked.
            result = {"valid": True, "demo": True, "features": {name: True for name in self.FEATURE_NAMES}}
            result["checked_at"] = date.today().isoformat()
            self._save_cache(result)
            return result
        if not self.supabase_url or "YOUR_PROJECT" in self.supabase_url:
            return previous

        import requests
        try:
            resp = requests.post(
                f"{self.supabase_url}/rest/v1/rpc/check_license",
                headers={
                    "apikey": self.supabase_key,
                    "Authorization": f"Bearer {self.supabase_key}",
                    "Content-Type": "application/json",
                },
                json={"pib_in": key},
                timeout=5,
            )
            resp.raise_for_status()
            result = resp.json()
        except Exception:
            return previous

        result["checked_at"] = date.today().isoformat()
        self._save_cache(result)
        return result

    def get_status(self) -> dict:
        """Cached license status, refreshed at most once per calendar day."""
        cache = self._load_cache()
        if cache.get("checked_at") != date.today().isoformat():
            cache = self._refresh()
        return cache

    def force_refresh(self) -> dict:
        """Re-check with the licensing server right now, bypassing the
        once-a-day cache - lets an admin who just paid (or just changed an
        add-on) unlock it immediately instead of waiting up to a day."""
        return self._refresh()

    def is_fiscal_mode(self) -> bool:
        """True = issue real ('Normal') fiscal receipts; False = 'Training'."""
        status = self.get_status()
        if not status.get("valid"):
            return False
        expires_at = status.get("expires_at")
        if expires_at:
            try:
                if date.fromisoformat(expires_at[:10]) < date.today():
                    return False
            except ValueError:
                return False
        return True

    def is_demo_mode(self) -> bool:
        """True when the store should run in fully-synthetic DEMO mode:
        Broj PFR is explicitly set to "DEMO", the real license is
        invalid/expired, or an admin has manually forced it on (Podešavanja
        > Podaci o fiskalnoj kasi) to print "Obuka Prodaja" receipts on
        demand without touching a valid license's real fiscal sequence -
        either way, sales get a clearly-marked demo receipt instead of
        being blocked or silently fiscalized as "Training" on a real
        device."""
        if self.settings and self.settings.get("store_force_demo_mode") == "1":
            return True
        return self.get_status().get("demo", False) or not self.is_fiscal_mode()

    FEATURE_NAMES = ("quantities", "tables", "multi_cashier", "b2b", "hidden_mode")

    def has_feature(self, name: str) -> bool:
        """Whether a paid add-on is active for this store. Fails closed:
        an invalid/expired/unreachable license grants no add-ons, same
        posture as is_fiscal_mode() falling back to Training receipts
        rather than silently allowing anything."""
        if not self.is_fiscal_mode():
            return False
        status = self.get_status()
        return bool(status.get("features", {}).get(name, False))

    def licensed_for(self, name: str) -> Optional[bool]:
        """Whether the last known license includes an add-on; None when there
        is no valid license to tell. Reads only the cache - this is asked on
        every request from another device, so it never waits for the network."""
        status = self._load_cache()
        if not status.get("valid"):
            return None
        return bool(status.get("features", {}).get(name, False))

    def get_features(self) -> dict:
        """All add-on flags at once, for the GUI (/api/license/status)."""
        return {name: self.has_feature(name) for name in self.FEATURE_NAMES}

    REASON_MESSAGES = {
        "expired": "Licenca je istekla.",
        "inactive": "Licenca nije aktivna.",
        "not_found": "Licenca nije pronađena.",
    }

    def get_expiry_warning(self) -> Optional[str]:
        """User-facing reminder string, or None if there's nothing to show."""
        status = self.get_status()
        if not status.get("valid"):
            # checked_at is only ever set after an actual network check
            # against the licensing server succeeded - its absence means
            # this install has simply never been connected to one (e.g. a
            # fresh/dev install with the placeholder Supabase URL), which
            # isn't the same as a real store whose license lapsed.
            if not status.get("checked_at"):
                return None
            message = self.REASON_MESSAGES.get(status.get("reason"), "Licenca nije važeća.")
            return f"{message} DEMO mod aktiviran."
        if not status.get("expires_at"):
            return None
        try:
            expires = date.fromisoformat(status["expires_at"][:10])
        except ValueError:
            return None
        days_left = (expires - date.today()).days
        if days_left < 0:
            return "Licenca je istekla."
        if days_left <= self.warning_days:
            unit = "dan" if days_left == 1 else "dana"
            return f"Licenca ističe za {days_left} {unit}."
        return None


class POSService:
    """Main business logic service for POS operations"""

    def __init__(self, inventory_repo, sales_repo, invoice_repo,
                 customer_repo=None, unified_sales_repo=None,
                 payment_repo=None, receipt_repo=None, settings_repo=None,
                 license_service=None, fiscal_device_service=None,
                 fiscal_invoice_repo=None):
        self.inventory = inventory_repo
        self.sales = sales_repo  # Old SalesRepository (for backward compat)
        self.invoices = invoice_repo
        self.payments = payment_repo  # Deprecated - only used in legacy fallback
        self.receipts = receipt_repo  # Deprecated - only used in legacy fallback
        self.customers = customer_repo
        self.unified_sales = unified_sales_repo  # New UnifiedSalesRepository
        self.settings = settings_repo
        self.license_service = license_service
        self.fiscal_printer = FiscalReceipt(settings_repo=settings_repo)
        self.fiscal_device = fiscal_device_service  # Real device - see fiscal_device_service.py
        self.fiscal_invoices = fiscal_invoice_repo  # Saves the device's raw response - see FiscalInvoiceRepository

    def _is_fiscal_mode(self) -> bool:
        return self.license_service.is_fiscal_mode() if self.license_service else True

    # Fake device identity used for DEMO-mode invoice numbers, in the same
    # "requestedBy-signedBy-counter" shape a real device's invoiceNumber has
    # (see uputstvo_za_programere.pdf) - obviously not a real serial, so it
    # can never be mistaken for one.
    DEMO_DEVICE_SERIAL = "DEMODEMO"
    _VAT_LABELS = (("A", 0.20), ("Đ", 0.10), ("Ђ", 0.0))
    _VAT_LABEL_NAMES = {"A": "ОПШТА", "Đ": "ПОСЕБНА", "Ђ": "НУЛТА"}
    _PAYMENT_LABELS = {"cash": "Готовина", "card": "Картица", "wire_transfer": "Вирман"}

    def _vat_label(self, rate: float) -> str:
        for label, pct in self._VAT_LABELS:
            if abs(rate - pct) < 1e-6:
                return label
        return "Ђ"

    def _print_demo_receipt(self, sale_data: dict) -> str:
        """DEMO mode (Broj PFR setting = "DEMO"): synthesizes a realistic-
        looking fiscal receipt journal with no real device or license
        check, so the app can be demoed fully offline. Stashes a fake
        InvoiceResult on sale_data['fiscal_result'] in the same shape a
        real device's response would have, so _save_fiscal_result persists
        it to fiscal_invoices exactly like a real sale would be."""
        if self.settings:
            # increment() only updates an existing row - a key that's never
            # been set stays missing and it silently returns 0 forever.
            if self.settings.get("demo_invoice_counter") is None:
                self.settings.set("demo_invoice_counter", "0")
            counter = self.settings.increment("demo_invoice_counter")
        else:
            counter = 1
        invoice_number = f"{self.DEMO_DEVICE_SERIAL}-{self.DEMO_DEVICE_SERIAL}-{counter}"
        now = datetime.now()

        items = sale_data["items"]
        payment_info = sale_data.get("payment_info") or {}
        payment_type = payment_info.get("payment_type", "cash")
        total_amount = sum(i.get("total", i["price"] * i["quantity"]) for i in items)

        def line(left: str, right: str, width: int = 42) -> str:
            pad = max(1, width - len(left) - len(right))
            return f"{left}{' ' * pad}{right}"

        def center(text: str, width: int = 42) -> str:
            pad = max(0, (width - len(text)) // 2)
            return " " * pad + text

        by_rate: dict = {}
        item_lines = []
        for it in items:
            rate = it.get("vat_rate", 0.0)
            label = self._vat_label(rate)
            total = it.get("total", it["price"] * it["quantity"])
            item_lines.append(f"{it['item']} ({label})")
            item_lines.append(line(f"  {it['price']:.2f}  x{it['quantity']:.0f}", f"{total:.2f}"))
            tax = total * rate / (1 + rate) if rate else 0.0
            entry = by_rate.setdefault(label, {"base": 0.0, "tax": 0.0})
            entry["base"] += total - tax
            entry["tax"] += tax

        # Mirrors FiscalDeviceService._build_payment: a split/combo payment
        # is two separate payment entries on a real invoice (one Cash, one
        # Card), never a single "mixed" method - the device has no such
        # paymentType, so the demo receipt must not invent one either.
        payment_lines = []
        if payment_type == "split":
            if payment_info.get("cash_amount"):
                payment_lines.append(line(f"{self._PAYMENT_LABELS['cash']}:", f"{payment_info['cash_amount']:.2f}"))
            if payment_info.get("card_amount"):
                payment_lines.append(line(f"{self._PAYMENT_LABELS['card']}:", f"{payment_info['card_amount']:.2f}"))
        if not payment_lines:
            payment_label = self._PAYMENT_LABELS.get(payment_type, payment_type)
            payment_lines.append(line(f"{payment_label}:", f"{total_amount:.2f}"))

        tax_lines = [line("Ознака  Име      Стопа", "Порез")]
        total_tax = 0.0
        tax_items = []
        rate_pct_map = {label: pct * 100 for label, pct in self._VAT_LABELS}
        for label, amounts in sorted(by_rate.items()):
            rate_pct = rate_pct_map.get(label, 0.0)
            tax_lines.append(line(f"{label}       {self._VAT_LABEL_NAMES.get(label, '')}    {rate_pct:.2f}%", f"{amounts['tax']:.2f}"))
            total_tax += amounts["tax"]
            tax_items.append({
                "label": label, "taxRate": rate_pct,
                "taxBaseAmount": round(amounts["base"], 2), "taxAmount": round(amounts["tax"], 2),
            })

        store = store_details(self.settings)
        parts = [
            "=" * 10 + " ФИСКАЛНИ РАЧУН (DEMO) " + "=" * 9,
            center(store["pib"]),
            center(store["name"]),
            center(store["address"]),
            "",
            line("ЕСИР број:", "1/1.0"),
            line("Реф.број:", invoice_number),
            "-" * 15 + " ПРОМЕТ ПРОДАЈА " + "-" * 11,
            "Артикли",
            "=" * 42,
            *item_lines,
            "-" * 42,
            line("За уплату:", f"{total_amount:.2f}"),
            *payment_lines,
            "=" * 42,
            *tax_lines,
            "-" * 42,
            line("Укупан износ пореза:", f"{total_tax:.2f}"),
            line("ПФР време:", now.strftime("%d.%m.%Y. %H:%M:%S")),
            line("ПФР број:", invoice_number),
            "=" * 42,
            "=" * 8 + " КРАЈ ФИСКАЛНОГ РАЧУНА " + "=" * 8,
        ]
        journal = "\r\n".join(parts) + "\r\n"

        sale_data['fiscal_result'] = {
            "invoiceNumber": invoice_number,
            "journal": journal,
            "taxItems": tax_items,
            "totalAmount": round(total_amount, 2),
            "sdcDateTime": now.isoformat(timespec="seconds"),
            "mrc": f"00-0000-{self.DEMO_DEVICE_SERIAL}",
        }
        return journal

    def _print_fiscal_receipt(self, sale_data: dict) -> str:
        """
        Creates a real fiscal invoice on a configured device (see
        FISCAL_DEVICE_CONFIG) when available. Falls back to FiscalReceipt's
        text-only simulation only when no real device is configured at
        all (or in DEMO mode - see below) - if a real device IS configured
        and its call fails, this raises FiscalDeviceError straight to the
        caller instead of silently simulating a receipt, since a sale must
        never be recorded as fiscally completed when the device never
        actually confirmed it. sell_items() relies on this to abort the
        whole sale (nothing written to Istorija) before the device gives a
        real "0100"/invoice response. DEMO mode - Broj PFR explicitly set
        to "DEMO", or the real license invalid/expired - skips the real
        device/license check entirely and always synthesizes a receipt
        instead - see LicenseService.is_demo_mode and _print_demo_receipt.
        """
        if self.license_service and self.license_service.is_demo_mode():
            return self._print_demo_receipt(sale_data)
        fiscal_mode = self._is_fiscal_mode()
        if self.fiscal_device:
            result = self.fiscal_device.print_sale_receipt(sale_data, fiscal_mode=fiscal_mode)
            sale_data['fiscal_result'] = result
            text = result.get('journal') or ''
            if result.get('verificationUrl'):
                text = f"{text}\n{result['verificationUrl']}\n"
            if text:
                return text
        return self.fiscal_printer.generate_receipt(sale_data, fiscal_mode=fiscal_mode)

    def _save_fiscal_result(self, sale_id: int, sale_data: dict, kind: str = 'sale') -> None:
        """Persists the real device's raw response (if any) for this sale,
        so Istorija can show it later and refunds/reprints can reference
        it. A no-op when no device was configured or the call failed -
        there's nothing real to save in that case."""
        result = sale_data.get('fiscal_result')
        if result and self.fiscal_invoices:
            self.fiscal_invoices.create(sale_id, kind, result)

    def sell_items(self, items: List[dict], payment_info: PaymentInfo,
                   allow_oversell: bool = False, fiscal: bool = True) -> SaleResult:
        """
        Sell one or more items in a single transaction.

        Args:
            items: List of dicts with 'id' and 'quantity'
            payment_info: Payment details
            allow_oversell: Allow selling out of stock items
            fiscal: False for the hidden non-fiscal table settlement - no
                receipt is generated and the fiscal receipt-number sequence
                is never consumed, but the sale/inventory bookkeeping still
                happens normally. Always treated as False when a sponsor
                buyer is selected, regardless of what's passed in.

        Returns:
            SaleResult for the transaction
        """
        from datetime import datetime

        if not items:
            return SaleResult(success=False, message="No items to sell")

        sale_type = 'sponsor' if payment_info.sponsor_buyer_id else ('fiscal' if fiscal else 'non_fiscal')

        if sale_type != 'fiscal' and (payment_info.customer_id or payment_info.buyer_pib):
            return SaleResult(success=False, message="Nefiskalna prodaja ne može imati kupca sa PIB/JMBG")

        if payment_info.payment_type == 'wire_transfer' and not payment_info.customer_id and not payment_info.buyer_pib:
            # A registered customer makes this unpaid-until-confirmed debt,
            # tracked and later marked paid against their ledger (see the
            # `paid` flag below). A one-time PIB-only buyer has no ledger to
            # track against, so for them "bezgotovinsko" instead means the
            # transfer already happened before the sale is rung up - either
            # way, there has to be at least a PIB to print on the receipt.
            return SaleResult(success=False, message="Bezgotovinsko plaćanje zahteva izabranog kupca ili unetog PIB-a")

        if payment_info.sponsor_buyer_id:
            # "Lojaliti" buyers are just customers flagged is_loyalty_buyer=1
            # (added via the hidden mode of the normal add-customer dialog),
            # not a separate table/service.
            if not self.customers:
                return SaleResult(success=False, message="Servis kupaca nije dostupan")
            loyalty_buyer = self.customers.get_by_id(payment_info.sponsor_buyer_id)
            if not loyalty_buyer or not loyalty_buyer.get('is_loyalty_buyer'):
                return SaleResult(success=False, message="Kupac lojaliti programa ne postoji")

        # Validate all items first
        all_items_data = []
        total_amount = 0.0
        total_vat = 0.0

        for cart_item in items:
            item = self.inventory.get_by_id(cart_item['id'])
            if not item:
                return SaleResult(
                    success=False,
                    message=f"Item ID {cart_item['id']} not found"
                )

            # Check stock
            if item['quantity'] < cart_item['quantity'] and not allow_oversell:
                return SaleResult(
                    success=False,
                    message=f"Insufficient stock for {item['item']}. Available: {item['quantity']}",
                    remaining_quantity=item['quantity']
                )

            item_total = item['price'] * cart_item['quantity']
            vat_rate = item.get('vat_rate', 0.20)
            item_vat = item_total * vat_rate / (1 + vat_rate)
            total_amount += item_total
            total_vat += item_vat

            all_items_data.append({
                'id': item['id'],
                'item': item['item'],
                'item_name': item['item'],
                'price': item['price'],
                'unit_price': item['price'],
                'quantity': cart_item['quantity'],
                'vat_rate': vat_rate,
                'item_id': item['id'],
                'total': item_total
            })

        # Look up customer if provided
        customer_info = None
        if payment_info.customer_id and self.customers:
            found = self.customers.get_by_id(payment_info.customer_id)
            if found:
                tax_id_type = payment_info.customer_tax_id_type or (
                    'pib' if found.get('is_company') else 'jmbg'
                )
                customer_info = {**found, 'tax_id_type': tax_id_type}
        elif payment_info.buyer_pib:
            # One-time, unregistered buyer: print their PIB only, no saved customer record.
            customer_info = {'pib': payment_info.buyer_pib, 'tax_id_type': 'pib'}

        timestamp = datetime.now().strftime("%d.%m.%Y %H:%M:%S")

        # Use unified sales repository if available (new structure)
        if self.unified_sales:
            if sale_type == 'fiscal':
                receipt_number = self.unified_sales.get_next_receipt_number()
                sale_data = {
                    'sale_id': None,
                    'timestamp': timestamp,
                    'items': all_items_data,
                    'payment_info': {
                        'payment_type': payment_info.payment_type,
                        'cash_amount': payment_info.cash_amount,
                        'card_amount': payment_info.card_amount,
                        'amount_tendered': payment_info.amount_tendered,
                        'change_given': payment_info.change_given,
                    },
                    'customer_info': customer_info
                }
                try:
                    receipt_text = self._print_fiscal_receipt(sale_data)
                except FiscalDeviceError as exc:
                    # Device never confirmed this sale - nothing gets
                    # written (no unified_sales row, no inventory deduction,
                    # no fiscal_invoices row), and the cashier sees the
                    # device's own error message instead of a silently
                    # simulated receipt.
                    return SaleResult(success=False, message=f"Fiskalni uređaj: {exc}")
            else:
                # Non-fiscal settlement or sponsor consumption: no fiscal
                # receipt, no fiscal receipt-number consumed.
                receipt_number = 0
                receipt_text = None

            sale_id = self.unified_sales.create_sale_with_items(
                receipt_number=receipt_number,
                payment_type=payment_info.payment_type,
                total_amount=total_amount,
                vat_amount=total_vat,
                items=all_items_data,
                cash_amount=payment_info.cash_amount,
                card_amount=payment_info.card_amount,
                amount_tendered=payment_info.amount_tendered,
                change_given=payment_info.change_given,
                customer_id=payment_info.customer_id,
                invoice_number=sale_data.get('fiscal_result', {}).get('invoiceNumber') if sale_type == 'fiscal' else None,
                receipt_text=receipt_text,
                sale_type=sale_type,
                sponsor_buyer_id=payment_info.sponsor_buyer_id,
                # Sponsor sales take goods without collecting money at all -
                # treat them as owed debt from the start, exactly like a
                # wire transfer to a registered customer, so they can be
                # tracked/settled the same way. A wire transfer with no
                # customer_id (one-time PIB-only buyer) has no ledger to owe
                # against, so it means the transfer already happened before
                # the sale was rung up - already paid, not a debt to track.
                paid=(payment_info.payment_type != 'wire_transfer' or not payment_info.customer_id) and sale_type != 'sponsor',
                cashier_id=payment_info.cashier_id,
                buyer_pib=payment_info.buyer_pib,
            )
            if sale_type == 'fiscal':
                self._save_fiscal_result(sale_id, sale_data)

            for item_data in all_items_data:
                self.inventory.update_quantity(item_data['id'], -item_data['quantity'])

        else:
            if sale_type != 'fiscal':
                return SaleResult(success=False, message="Nefiskalna prodaja zahteva unified sales")
            # Fallback to old structure (backward compatibility)
            sale_ids = []
            for item_data in all_items_data:
                sale_id = self.sales.record_sale(
                    item=item_data['item'],
                    price=item_data['price'],
                    quantity=item_data['quantity'],
                    amount_paid=None,
                    change_given=None
                )
                sale_ids.append(sale_id)
                self.inventory.update_quantity(item_data['id'], -item_data['quantity'])

            if payment_info.payment_type == 'split':
                self.payments.record_payment(sale_ids[0], 'cash', payment_info.cash_amount)
                self.payments.record_payment(sale_ids[0], 'card', payment_info.card_amount)
            else:
                self.payments.record_payment(sale_ids[0], payment_info.payment_type, total_amount)

            sale_id = sale_ids[0]

            sale_data = {
                'sale_id': sale_id,
                'timestamp': timestamp,
                'items': all_items_data,
                'payment_info': {
                    'payment_type': payment_info.payment_type,
                    'cash_amount': payment_info.cash_amount,
                    'card_amount': payment_info.card_amount,
                    'amount_tendered': payment_info.amount_tendered,
                    'change_given': payment_info.change_given,
                },
                'customer_info': customer_info
            }

            receipt_text = self._print_fiscal_receipt(sale_data)
            self.receipts.save_receipt(
                sale_id=sale_id,
                receipt_number=self.fiscal_printer.receipt_counter - 1,
                receipt_text=receipt_text
            )

        # Calculate remaining quantity for single-item sales
        remaining_qty = None
        if len(items) == 1:
            item = self.inventory.get_by_id(items[0]['id'])
            if item:
                remaining_qty = item['quantity']

        return SaleResult(
            success=True,
            message=f"Sold {len(items)} item(s)",
            sale_id=sale_id,
            payment_info=payment_info,
            sale_items=all_items_data,
            customer_info=customer_info,
            remaining_quantity=remaining_qty,
            sale_type=sale_type,
            receipt_text=receipt_text,
        )

    def search_inventory(self, search_term: str = "") -> List[dict]:
        """Search inventory items"""
        return self.inventory.search(search_term)
    
    def get_inventory_item(self, item_id: int) -> Optional[dict]:
        """Get single inventory item"""
        return self.inventory.get_by_id(item_id)
    
    def find_item_by_barcode(self, barcode: str) -> Optional[dict]:
        """
        Look up item by barcode - this is what gets called when scanner record_sale
        
        Args:
            barcode: The scanned barcode string


        Returns:
            Item dict if found, None if not found
        """
        return self.inventory.get_by_barcode(barcode)

    def search_sales(self, search_term: str) -> List[dict]:
        """Search sales history"""
        return self.sales.search_sales(search_term)
    
    def get_recent_sales(self, limit: int = 10) -> List[dict]:
        """Get recent sales"""
        return self.sales.get_recent_sales(limit)
    
    def create_invoice_from_items(
        self,
        invoice_number: str,
        items: List[InvoiceItem],
        supplier: str = "",
        date: Optional[str] = None,
        due_date: str = "",
        user_id: Optional[int] = None,
    ) -> Tuple[bool, str, Optional[int]]:
        """
        Create invoice and add items to inventory

        `date` overrides the receiving date (defaults to today); `due_date`
        is the "Valuta placanja" - when the invoice is due to the supplier.

        Returns: (success, message, invoice_id)
        """
        if not items:
            return False, "No items provided", None

        # Create invoice header
        now = datetime.now()
        date_str = date or now.strftime("%d.%m.%Y")
        time_str = now.strftime("%H:%M")

        try:
            invoice_id = self.invoices.create_invoice(invoice_number, date_str, time_str, supplier, due_date)
            
            # Process each item
            for item in items:
                # Update inventory first, so the resolved item_id (new or
                # matched) can be snapshotted onto the invoice line below.
                matches = self.inventory.search(item.item_name)
                exact = next((m for m in matches if m['item'].lower() == item.item_name.lower()), None)
                if exact:
                    resolved_item_id = exact['id']
                    self.inventory.update(resolved_item_id, item.price, item.quantity, vat_rate=item.vat_rate,
                                          changed_by=user_id, invoice_number=invoice_number)
                else:
                    # Add new
                    resolved_item_id = self.inventory.add(item.item_name, item.price, item.quantity, item.barcode, vat_rate=item.vat_rate)

                # Add to invoice
                self.invoices.add_invoice_item(
                    invoice_id=invoice_id,
                    item=item.item_name,
                    price=item.price,
                    quantity=item.quantity,
                    item_id=resolved_item_id,
                    purchase_price=item.purchase_price,
                    vat_rate=item.vat_rate,
                )
            
            return True, f"Invoice {invoice_number} created successfully", invoice_id
            
        except Exception as e:
            return False, f"Error creating invoice: {str(e)}", None
    
    def get_all_invoices(self) -> List[dict]:
        """Get all invoices"""
        return self.invoices.get_all_invoices()
    
    def get_invoice_details(self, invoice_id: int) -> Optional[dict]:
        """Get complete invoice details"""
        return self.invoices.get_invoice_details(invoice_id)

class ReportService:
    """Service for generating reports"""
    
    def __init__(self, inventory_repo, sales_repo):
        self.inventory = inventory_repo
        self.sales = sales_repo
    
    def low_stock_report(self, threshold: float = 10.0) -> List[dict]:
        """Get items below stock threshold"""
        all_items = self.inventory.get_all()
        return [item for item in all_items if item['quantity'] < threshold]
    
    def inventory_value_report(self) -> dict:
        """Calculate total inventory value"""
        all_items = self.inventory.get_all()
        total_value = sum(item['price'] * item['quantity'] for item in all_items)
        return {
            "total_items": len(all_items),
            "total_value": total_value,
            "items": all_items
        }
    
    def sales_summary(self, limit: int = 100) -> dict:
        """Get sales summary"""
        recent_sales = self.sales.get_recent_sales(limit)
        total_revenue = sum(sale['total'] for sale in recent_sales)
        total_items_sold = sum(sale['quantity'] for sale in recent_sales)

        return {
            "total_sales": len(recent_sales),
            "total_revenue": total_revenue,
            "total_items_sold": total_items_sold,
            "sales": recent_sales
        }

    def top_sellers_report(self, days: int = 30, limit: int = 20) -> List[dict]:
        """
        Get top selling items by quantity and revenue.

        Args:
            days: Number of days to look back
            limit: Maximum items to return

        Returns:
            List of dicts with item stats sorted by revenue
        """
        from datetime import datetime, timedelta
        start_date = (datetime.now() - timedelta(days=days)).strftime("%Y-%m-%d")

        # Get all sales from the period
        all_sales = self.sales.get_recent_sales(10000)  # Get lots of sales

        # Filter by date and aggregate
        item_stats = {}
        for sale in all_sales:
            # Use sale_date from joined query, fallback to time or created_at
            sale_date = sale.get('sale_date') or sale.get('time') or sale.get('created_at') or ''
            if sale_date and sale_date[:10] >= start_date:
                item_name = sale['item']
                if item_name not in item_stats:
                    item_stats[item_name] = {
                        'item': item_name,
                        'quantity_sold': 0,
                        'revenue': 0,
                        'transactions': 0
                    }
                item_stats[item_name]['quantity_sold'] += sale['quantity']
                item_stats[item_name]['revenue'] += sale['total']
                item_stats[item_name]['transactions'] += 1

        # Sort by revenue and return top N
        sorted_items = sorted(
            item_stats.values(),
            key=lambda x: x['revenue'],
            reverse=True
        )
        return sorted_items[:limit]


class DailyReportService:
    """Service for generating daily reports"""

    def __init__(self, sales_repo, payment_repo, inventory_repo, unified_sales_repo=None):
        self.sales = sales_repo  # Old SalesRepository (sold_items)
        self.payments = payment_repo  # Deprecated
        self.inventory = inventory_repo
        self.unified_sales = unified_sales_repo  # New UnifiedSalesRepository

    def generate_daily_report(self, date: str) -> dict:
        """
        Generate comprehensive daily report

        Args:
            date: Date in format 'YYYY-MM-DD'

        Returns:
            Dict containing all report data
        """
        # Use unified sales if available, otherwise fall back to old structure
        if self.unified_sales:
            return self._generate_report_unified(date)
        else:
            return self._generate_report_legacy(date)

    @staticmethod
    def _vat_breakdown(sales_data: List[dict], refunds: List[dict]) -> Dict[float, Dict[str, float]]:
        """Base/VAT/total per VAT rate, net of refunds."""
        lines = [(item.get('vat_rate', 0.20), item['total']) for s in sales_data for item in s['items']]
        lines += [(refund['vat_rate'], -refund['refund_amount']) for refund in refunds]
        breakdown: Dict[float, Dict[str, float]] = {}
        for rate, total in lines:
            entry = breakdown.setdefault(rate, {'base': 0, 'vat': 0, 'total': 0})
            base = total / (1 + rate)
            entry['base'] += base
            entry['vat'] += total - base
            entry['total'] += total
        return breakdown

    def _generate_report_unified(self, date: str) -> dict:
        """Generate report using new unified sales table"""
        sales_data = self.unified_sales.get_sales_with_items_by_date(date)
        payment_summary = self.unified_sales.get_payment_summary_by_date(date)
        # "Budzetski korisnik" refunds (restock=0) are a paper-only fiscal
        # formality for a cashless sale - no money actually left the
        # business, so they must not show up in financial reports at all.
        refunds = [r for r in self.unified_sales.get_fiscal_refunds_between(date, date) if r['restock']]

        if not sales_data and not refunds:
            return {
                'date': date,
                'has_sales': False,
                'message': 'Nema prodaje niti povraćaja za ovaj datum'
            }

        # Calculate basic stats
        total_refunds = sum(r['refund_amount'] for r in refunds)
        total_revenue = sum(s['sale']['total_amount'] for s in sales_data) - total_refunds
        total_transactions = len(sales_data)
        total_items_sold = sum(
            sum(item['quantity'] for item in s['items'])
            for s in sales_data
        )

        vat_summary = self._vat_breakdown(sales_data, refunds)

        # Top selling items
        item_sales = {}
        for sale_data in sales_data:
            for item in sale_data['items']:
                item_name = item['item']
                if item_name not in item_sales:
                    item_sales[item_name] = {'quantity': 0, 'revenue': 0}

                item_sales[item_name]['quantity'] += item['quantity']
                item_sales[item_name]['revenue'] += item['total']

        top_items = sorted(
            item_sales.items(),
            key=lambda x: x[1]['revenue'],
            reverse=True
        )[:10]

        # Hourly breakdown
        hourly_sales = {}
        for sale_data in sales_data:
            sale = sale_data['sale']
            hour = sale['created_at'].split()[1].split(':')[0]

            if hour not in hourly_sales:
                hourly_sales[hour] = {'transactions': 0, 'revenue': 0}

            hourly_sales[hour]['transactions'] += 1
            hourly_sales[hour]['revenue'] += sale['total_amount']

        avg_transaction = total_revenue / total_transactions if total_transactions > 0 else 0

        # Flatten sales for detail view
        sales_detail = []
        for sale_data in sales_data:
            sale = sale_data['sale']
            for item in sale_data['items']:
                sales_detail.append({
                    'sale_id': sale['id'],
                    'item': item['item'],
                    'item_price': item['item_price'],
                    'quantity': item['quantity'],
                    'total': item['total'],
                    'time': sale['created_at'],
                    'payment_type': sale['payment_type']
                })

        return {
            'date': date,
            'has_sales': True,
            'summary': {
                'total_revenue': total_revenue,
                'total_transactions': total_transactions,
                'total_items_sold': total_items_sold,
                'avg_transaction': avg_transaction,
                'total_refunds': total_refunds,
                'refund_count': len(refunds)
            },
            'payments': payment_summary,
            'vat_breakdown': vat_summary,
            'top_items': top_items,
            'hourly_sales': sorted(hourly_sales.items()),
            'sales_detail': sales_detail,
            'refunds': refunds
        }

    def _generate_report_legacy(self, date: str) -> dict:
        """Generate report using old sales structure (backward compatibility)"""
        sales = self.sales.get_sales_by_date(date)
        payment_summary = self.payments.get_payment_summary_by_date(date)

        from pos_db_layer import RefundRepository
        # "Budzetski korisnik" refunds (restock=0) are a paper-only fiscal
        # formality for a cashless sale - no money actually left the
        # business, so they must not show up in financial reports at all.
        refunds = [r for r in RefundRepository(self.sales.db).get_refunds_by_date(date) if r.get('restock', 1)]

        if not sales and not refunds:
            return {
                'date': date,
                'has_sales': False,
                'message': 'Nema prodaje niti povraćaja za ovaj datum'
            }

        # Calculate basic stats
        total_refunds = sum(r['refund_amount'] for r in refunds)
        total_revenue = sum(sale['total'] for sale in sales) - total_refunds
        total_transactions = len(sales)
        total_items_sold = sum(sale['quantity'] for sale in sales)

        # Calculate VAT breakdown
        vat_summary = {}
        for sale in sales:
            # Get VAT rate from sold_items record (stored when sale was made)
            vat_rate = sale.get('vat_rate', 0.20)

            if vat_rate not in vat_summary:
                vat_summary[vat_rate] = {'base': 0, 'vat': 0, 'total': 0}

            base = sale['total'] / (1 + vat_rate)
            vat = sale['total'] - base

            vat_summary[vat_rate]['base'] += base
            vat_summary[vat_rate]['vat'] += vat
            vat_summary[vat_rate]['total'] += sale['total']

        # Top selling items
        item_sales = {}
        for sale in sales:
            item_name = sale['item']
            if item_name not in item_sales:
                item_sales[item_name] = {'quantity': 0, 'revenue': 0}

            item_sales[item_name]['quantity'] += sale['quantity']
            item_sales[item_name]['revenue'] += sale['total']

        # Sort by revenue
        top_items = sorted(
            item_sales.items(),
            key=lambda x: x[1]['revenue'],
            reverse=True
        )[:10]  # Top 10

        # Hourly breakdown
        hourly_sales = {}
        for sale in sales:
            # Extract hour from timestamp (format: 'YYYY-MM-DD HH:MM:SS')
            hour = sale['time'].split()[1].split(':')[0]  # Get HH

            if hour not in hourly_sales:
                hourly_sales[hour] = {'transactions': 0, 'revenue': 0}

            hourly_sales[hour]['transactions'] += 1
            hourly_sales[hour]['revenue'] += sale['total']

        # Calculate average transaction
        avg_transaction = total_revenue / total_transactions if total_transactions > 0 else 0

        return {
            'date': date,
            'has_sales': True,
            'summary': {
                'total_revenue': total_revenue,
                'total_transactions': total_transactions,
                'total_items_sold': total_items_sold,
                'avg_transaction': avg_transaction,
                'total_refunds': total_refunds,
                'refund_count': len(refunds)
            },
            'payments': payment_summary,
            'vat_breakdown': vat_summary,
            'top_items': top_items,
            'hourly_sales': sorted(hourly_sales.items()),
            'sales_detail': sales,
            'refunds': refunds
        }

    def generate_cash_reconciliation(self, date: str, actual_cash_in_drawer: float) -> dict:
        """
        Compare expected cash with actual counted cash

        Args:
            date: Date in format 'YYYY-MM-DD'
            actual_cash_in_drawer: Amount counted in cash drawer

        Returns:
            Reconciliation report
        """
        # Use unified sales if available
        if self.unified_sales:
            payment_summary = self.unified_sales.get_payment_summary_by_date(date)
            sales = self.unified_sales.get_sales_by_date(date)
            total_change_given = sum(
                sale.get('change_given', 0) or 0
                for sale in sales
            )
        else:
            payment_summary = self.payments.get_payment_summary_by_date(date)
            sales = self.sales.get_sales_by_date(date)
            total_change_given = sum(
                sale.get('change_given', 0) or 0
                for sale in sales
                if sale.get('change_given')
            )

        expected_cash = payment_summary['cash']
        difference = actual_cash_in_drawer - expected_cash

        return {
            'date': date,
            'expected_cash': expected_cash,
            'actual_cash': actual_cash_in_drawer,
            'difference': difference,
            'total_change_given': total_change_given,
            'is_balanced': abs(difference) < 0.01  # Within 1 dinar
        }

    def generate_weekly_report(self, year: int, week: int) -> dict:
        """
        Generate weekly report for a given ISO week number

        Args:
            year: Year (e.g., 2026)
            week: ISO week number (1-53)

        Returns:
            Dict containing weekly report data
        """
        from datetime import datetime, timedelta

        # Calculate start and end dates for the ISO week
        jan4 = datetime(year, 1, 4)
        start_of_week1 = jan4 - timedelta(days=jan4.isoweekday() - 1)
        start_date = start_of_week1 + timedelta(weeks=week - 1)
        end_date = start_date + timedelta(days=6)

        start_str = start_date.strftime("%Y-%m-%d")
        end_str = end_date.strftime("%Y-%m-%d")

        return self._generate_period_report(start_str, end_str, f"Nedelja {week}, {year}")

    def generate_monthly_report(self, year: int, month: int) -> dict:
        """
        Generate monthly report

        Args:
            year: Year (e.g., 2026)
            month: Month (1-12)

        Returns:
            Dict containing monthly report data
        """
        from datetime import datetime
        import calendar

        start_date = datetime(year, month, 1)
        last_day = calendar.monthrange(year, month)[1]
        end_date = datetime(year, month, last_day)

        start_str = start_date.strftime("%Y-%m-%d")
        end_str = end_date.strftime("%Y-%m-%d")

        month_names = [
            "", "Januar", "Februar", "Mart", "April", "Maj", "Jun",
            "Jul", "Avgust", "Septembar", "Oktobar", "Novembar", "Decembar"
        ]
        period_name = f"{month_names[month]} {year}"

        return self._generate_period_report(start_str, end_str, period_name)

    def generate_custom_report(self, start_date: str, end_date: str) -> dict:
        """Arbitrary-range report for the Reports page's "Period" tab - same
        shape as the weekly/monthly reports, just with caller-supplied bounds
        instead of ones derived from a year/week or year/month."""
        return self._generate_period_report(start_date, end_date, f"{start_date} - {end_date}")

    def get_wire_transfer_summary(self, start_date: str, end_date: str) -> dict:
        """Wire-transfer totals (paid vs unpaid) for the Reports page."""
        if not self.unified_sales:
            return {"count": 0, "total": 0, "paid_total": 0, "unpaid_total": 0, "unpaid_count": 0}
        return self.unified_sales.get_wire_transfer_summary(start_date, end_date)

    def get_cashier_summary(self, start_date: str, end_date: str) -> list:
        """Per-cashier revenue breakdown for the Reports page - full rows
        for every cashier; the API layer reduces this to a single row for
        a non-admin caller before it ever reaches the response."""
        if not self.unified_sales:
            return []
        return self.unified_sales.get_cashier_summary_between(start_date, end_date)

    def generate_a4_report(self, start_date: str, end_date: str) -> dict:
        """Accounting overview for the A4 printout: fiscal turnover per
        cashier, VAT, and refunds split into "GS" (real returns, subtracted
        from turnover) and "BK" (Budzetski korisnik - paper-only, so shown
        but not subtracted, as in every other report)."""
        columns = ('cash', 'card', 'other', 'total')
        cashiers = {row['cashier_id']: row for row in
                    self.unified_sales.get_fiscal_turnover_by_cashier(start_date, end_date)}
        vat_totals = self.unified_sales.get_fiscal_vat_totals(start_date, end_date)
        refund_vat: Dict[str, Dict[float, float]] = {'bk': {}, 'gs': {}}

        for refund in self.unified_sales.get_fiscal_refunds_between(start_date, end_date):
            amount, rate = refund['refund_amount'], refund['vat_rate']
            if not refund['restock']:
                refund_vat['bk'][rate] = refund_vat['bk'].get(rate, 0.0) + amount
                continue
            refund_vat['gs'][rate] = refund_vat['gs'].get(rate, 0.0) - amount
            vat_totals[rate] = vat_totals.get(rate, 0.0) - amount
            row = cashiers.setdefault(
                refund['processed_by'], {'name': refund['name'], **{c: 0.0 for c in columns}}
            )
            column = refund['refund_method'] if refund['refund_method'] in ('cash', 'card') else 'other'
            row[column] -= amount
            row['total'] -= amount

        # The two standard rates always get a line, even at zero.
        rates = sorted({0.20, 0.10, *vat_totals, *refund_vat['bk'], *refund_vat['gs']}, reverse=True)

        def vat_rows(totals: Dict[float, float]) -> List[dict]:
            rows = []
            for rate in rates:
                total = round(totals.get(rate, 0.0), 2)
                vat = round(total * rate / (1 + rate), 2)
                rows.append({'rate': rate, 'base': round(total - vat, 2), 'vat': vat, 'total': total})
            return rows

        rows = sorted(cashiers.values(), key=lambda r: r['total'], reverse=True)
        return {
            'start_date': start_date,
            'end_date': end_date,
            'cashiers': [{'name': r['name'], **{c: round(r[c], 2) for c in columns}} for r in rows],
            'totals': {c: round(sum(r[c] for r in rows), 2) for c in columns},
            'vat': vat_rows(vat_totals),
            'refunds_bk': vat_rows(refund_vat['bk']),
            'refunds_gs': vat_rows(refund_vat['gs']),
        }

    def generate_internal_report(self, start_date: str, end_date: str) -> dict:
        """Admin-only: non-fiscal table settlements + per-sponsor consumption
        for the period. Deliberately separate from the fiscal report methods
        above - never mixed into normal totals."""
        if not self.unified_sales:
            return {'non_fiscal': {'count': 0, 'total_amount': 0.0, 'items': []}, 'sponsors': [], 'grand_total_value': 0.0}

        non_fiscal = self.unified_sales.get_non_fiscal_summary_between(start_date, end_date)
        sponsors = self.unified_sales.get_sponsor_consumption_between(start_date, end_date)
        grand_total_value = non_fiscal['total_amount'] + sum(s['total_value'] for s in sponsors)

        return {
            'non_fiscal': non_fiscal,
            'sponsors': sponsors,
            'grand_total_value': grand_total_value,
        }

    def _generate_period_report(self, start_date: str, end_date: str, period_name: str) -> dict:
        """
        Generate report for a date range

        Args:
            start_date: Start date 'YYYY-MM-DD'
            end_date: End date 'YYYY-MM-DD'
            period_name: Human-readable period name

        Returns:
            Dict containing period report data
        """
        if not self.unified_sales:
            return {
                'period': period_name,
                'has_sales': False,
                'message': 'Nedeljni/mesečni izveštaji zahtevaju novu strukturu baze'
            }

        sales_data = self.unified_sales.get_sales_with_items_between_dates(start_date, end_date)
        payment_summary = self.unified_sales.get_payment_summary_between_dates(start_date, end_date)
        daily_totals = self.unified_sales.get_daily_totals_between_dates(start_date, end_date)

        # "Budzetski korisnik" refunds (restock=0) are a paper-only fiscal
        # formality for a cashless sale - no money actually left the
        # business, so they must not show up in financial reports at all.
        refunds = [r for r in self.unified_sales.get_fiscal_refunds_between(start_date, end_date) if r['restock']]

        if not sales_data and not refunds:
            return {
                'period': period_name,
                'start_date': start_date,
                'end_date': end_date,
                'has_sales': False,
                'message': f'Nema prodaje za period {period_name}'
            }

        # Calculate basic stats
        total_refunds = sum(r['refund_amount'] for r in refunds)
        total_revenue = sum(s['sale']['total_amount'] for s in sales_data) - total_refunds
        total_transactions = len(sales_data)
        total_items_sold = sum(
            sum(item['quantity'] for item in s['items'])
            for s in sales_data
        )

        vat_summary = self._vat_breakdown(sales_data, refunds)

        # Top selling items
        item_sales = {}
        for sale_data in sales_data:
            for item in sale_data['items']:
                item_name = item['item']
                if item_name not in item_sales:
                    item_sales[item_name] = {'quantity': 0, 'revenue': 0}

                item_sales[item_name]['quantity'] += item['quantity']
                item_sales[item_name]['revenue'] += item['total']

        top_items = sorted(
            item_sales.items(),
            key=lambda x: x[1]['revenue'],
            reverse=True
        )[:10]

        avg_transaction = total_revenue / total_transactions if total_transactions > 0 else 0
        days_with_sales = len(daily_totals)
        avg_daily_revenue = total_revenue / days_with_sales if days_with_sales > 0 else 0

        return {
            'period': period_name,
            'start_date': start_date,
            'end_date': end_date,
            'has_sales': True,
            'summary': {
                'total_revenue': total_revenue,
                'total_transactions': total_transactions,
                'total_items_sold': total_items_sold,
                'avg_transaction': avg_transaction,
                'avg_daily_revenue': avg_daily_revenue,
                'days_with_sales': days_with_sales,
                'total_refunds': total_refunds,
                'refund_count': len(refunds)
            },
            'payments': payment_summary,
            'vat_breakdown': vat_summary,
            'top_items': top_items,
            'daily_totals': daily_totals,
            'refunds': refunds
        }

    def generate_restaurant_report(self, date: str, session_repo) -> dict:
        """
        Generate restaurant-specific daily report

        Args:
            date: Date in format 'YYYY-MM-DD'
            session_repo: TableSessionRepository instance

        Returns:
            Dict containing restaurant report data
        """
        # Get session data for the date
        sessions = session_repo.get_sessions_by_date(date)
        sales_by_table = session_repo.get_sales_by_table(date)
        sales_by_waiter = session_repo.get_sales_by_waiter(date)
        turnover_stats = session_repo.get_turnover_stats(date)

        if not sessions:
            return {
                'date': date,
                'has_data': False,
                'message': 'Nema podataka za ovaj datum'
            }

        # Calculate totals
        total_revenue = sum(s['total_amount'] or 0 for s in sessions)
        total_sessions = len(sessions)

        # Payment breakdown
        payment_breakdown = {}
        for session in sessions:
            ptype = session.get('payment_type', 'cash')
            if ptype not in payment_breakdown:
                payment_breakdown[ptype] = {'count': 0, 'total': 0}
            payment_breakdown[ptype]['count'] += 1
            payment_breakdown[ptype]['total'] += session['total_amount'] or 0

        # Hourly breakdown
        hourly_sessions = {}
        for session in sessions:
            if session.get('closed_at'):
                hour = session['closed_at'].split('T')[1].split(':')[0] if 'T' in session['closed_at'] else session['closed_at'].split()[1].split(':')[0]
                if hour not in hourly_sessions:
                    hourly_sessions[hour] = {'count': 0, 'revenue': 0}
                hourly_sessions[hour]['count'] += 1
                hourly_sessions[hour]['revenue'] += session['total_amount'] or 0

        return {
            'date': date,
            'has_data': True,
            'summary': {
                'total_revenue': total_revenue,
                'total_sessions': total_sessions,
                'avg_ticket': total_revenue / total_sessions if total_sessions > 0 else 0,
                'avg_duration_minutes': turnover_stats.get('avg_duration_minutes') or 0,
                'min_duration_minutes': turnover_stats.get('min_duration_minutes') or 0,
                'max_duration_minutes': turnover_stats.get('max_duration_minutes') or 0
            },
            'sales_by_table': sales_by_table,
            'sales_by_waiter': sales_by_waiter,
            'payment_breakdown': payment_breakdown,
            'hourly_sessions': sorted(hourly_sessions.items()),
            'sessions': sessions
        }


class UserService:
    """Service for user management and authentication"""

    def __init__(self, user_repo):
        self.users = user_repo

    def login(self, username: str, password: str) -> Tuple[bool, Optional[dict], str]:
        """
        Authenticate user with brute-force protection.

        Returns:
            (success, user_dict, message)
        """
        if not username or not password:
            return False, None, "Korisničko ime i lozinka su obavezni!"

        # Get lockout settings from config
        from config import CONFIG
        max_attempts = CONFIG.get('max_login_attempts', 5)
        lockout_minutes = CONFIG.get('lockout_duration_minutes', 15)

        user, error = self.users.authenticate(
            username, password,
            max_attempts=max_attempts,
            lockout_minutes=lockout_minutes
        )

        if user:
            return True, user, f"Dobrodošli, {user['full_name']}!"
        elif error and error.startswith("locked:"):
            remaining = error.split(":")[1]
            return False, None, f"Nalog zaključan! Pokušajte ponovo za {remaining} minuta."
        else:
            return False, None, "Pogrešno korisničko ime ili lozinka!"

    def login_with_pin(self, user_id: int, pin: str) -> Tuple[bool, Optional[dict], str]:
        """Fast cashier login via short PIN (admin accounts are never
        PIN-loginable - enforced in UserRepository.authenticate_pin).

        Returns:
            (success, user_dict, message)
        """
        if not pin:
            return False, None, "PIN je obavezan!"

        from config import CONFIG
        max_attempts = CONFIG.get('max_login_attempts', 5)
        lockout_minutes = CONFIG.get('lockout_duration_minutes', 15)

        user, error = self.users.authenticate_pin(
            user_id, pin,
            max_attempts=max_attempts,
            lockout_minutes=lockout_minutes
        )

        if user:
            return True, user, f"Dobrodošli, {user['full_name']}!"
        elif error and error.startswith("locked:"):
            remaining = error.split(":")[1]
            return False, None, f"Nalog zaključan! Pokušajte ponovo za {remaining} minuta."
        else:
            return False, None, "Pogrešan PIN!"

    def change_own_password(self, user_id: int, username: str, current_password: str, new_password: str) -> Tuple[bool, str]:
        """Self-service password change - requires the current password as
        proof of identity (goes through the same brute-force-protected check
        a real login would, so repeated wrong attempts here lock the account
        exactly like a failed login does)."""
        if not current_password or not new_password:
            return False, "Trenutna i nova lozinka su obavezne!"
        user, error = self.users.authenticate(username, current_password)
        if not user:
            if error and error.startswith("locked:"):
                remaining = error.split(":")[1]
                return False, f"Nalog zaključan! Pokušajte ponovo za {remaining} minuta."
            return False, "Pogrešna trenutna lozinka!"
        self.users.update_password(user_id, new_password)
        return True, "Lozinka promenjena"

    def change_own_pin(self, user_id: int, username: str, role: str, current_password: str, pin: str) -> Tuple[bool, str]:
        """Self-service PIN set/change/clear - requires the current password.
        Admin accounts can never have a PIN (same rule as the admin-managed path)."""
        if role == 'admin':
            return False, "Administratorski nalozi ne mogu imati PIN"
        if not current_password:
            return False, "Trenutna lozinka je obavezna!"
        user, error = self.users.authenticate(username, current_password)
        if not user:
            if error and error.startswith("locked:"):
                remaining = error.split(":")[1]
                return False, f"Nalog zaključan! Pokušajte ponovo za {remaining} minuta."
            return False, "Pogrešna trenutna lozinka!"
        self.users.set_pin(user_id, pin)
        return True, "PIN sačuvan" if pin else "PIN uklonjen"

    def get_all_users(self) -> List[dict]:
        """Get all users (admin only)"""
        return self.users.get_all_users()

    def check_username(self, username: str, user_id: Optional[int] = None) -> str:
        """Return the username ready to save, or raise ValueError if it is
        empty or belongs to an account other than `user_id`."""
        cleaned = username.strip()
        if not cleaned:
            raise ValueError("Корисничко име је обавезно")
        for user in self.users.get_all_users():
            if user['id'] != user_id and user['username'].lower() == cleaned.lower():
                raise ValueError(f"Корисничко име „{cleaned}“ је већ заузето")
        return cleaned

    def current_username(self, token_data: dict) -> Optional[str]:
        """A login token keeps the username from when it was issued; this is
        the one the account has now."""
        return self.users.get_username(token_data["user_id"]) or token_data.get("username")

    def delete_user(self, user_id: int) -> Tuple[bool, str]:
        """
        Delete user permanently

        Returns:
            (success, message)
        """
        # Safety check: prevent deleting yourself
        # (You'd need to pass current_user_id to check this)

        # Safety check: prevent deleting last admin
        all_users = self.users.get_all_users()
        admins = [u for u in all_users if u['role'] == 'admin' and u['is_active']]
        user_to_delete = next((u for u in all_users if u['id'] == user_id), None)

        if user_to_delete and user_to_delete['role'] == 'admin' and len(admins) == 1:
            return False, "Ne možete obrisati poslednjeg administratora!"

        success = self.users.delete_user(user_id)
        if success:
            return True, f"Korisnik obrisan"
        else:
            return False, "Greška pri brisanju korisnika"


class RefundService:
    """Service for handling refunds and returns"""

    def __init__(self, sales_repo, inventory_repo, refund_repo, unified_sales_repo=None,
                 fiscal_device_service=None, fiscal_invoice_repo=None):
        self.sales = sales_repo
        self.inventory = inventory_repo
        self.refunds = refund_repo
        self.unified_sales = unified_sales_repo
        self.fiscal_device = fiscal_device_service  # Real device - see fiscal_device_service.py
        self.fiscal_invoices = fiscal_invoice_repo  # See FiscalInvoiceRepository

    def _restore_inventory_in_tx(self, cursor, item_id: Optional[int], item_name: str, quantity: float) -> None:
        """
        Return items to inventory stock using the caller's cursor, so this
        commits/rolls back together with the refund record it belongs to.

        Prefers the sold item's own item_id (exact match). Only falls back to
        a name search for legacy rows with no item_id link - a name search
        alone can match the wrong item when two products have similar names.
        """
        if item_id is not None:
            cursor.execute(
                "UPDATE inventory SET quantity = quantity + ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                (quantity, item_id)
            )
            if cursor.rowcount > 0:
                return
        inv_items = self.inventory.search(item_name)
        if inv_items:
            cursor.execute(
                "UPDATE inventory SET quantity = quantity + ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                (quantity, inv_items[0]['id'])
            )

    # Razlog "Budzetski korisnik" is the fiscal-receipt-then-refund-then-
    # eFaktura workflow Serbian law requires for cashless (bezgotovinsko)
    # sales to a budzetski korisnik (JBKJS) - the goods were genuinely sold,
    # the refund exists only on paper, so stock must NOT go back. Any other
    # reason ("Greska") is a real return and restocks as before.
    REASON_CODES = {
        'error': 'Greška',
        'budget_user': 'Budžetski korisnik',
    }

    def _record_refund_in_tx(self, cursor, original_sale_id: int, item: str, quantity: float,
                              refund_amount: float, refund_method: str, reason: str,
                              processed_by: Optional[int], restock: bool) -> int:
        cursor.execute(
            """INSERT INTO refunds
               (original_sale_id, item, quantity, refund_amount, reason, refund_method, processed_by, restock)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (original_sale_id, item, quantity, refund_amount, reason, refund_method, processed_by, int(restock))
        )
        return cursor.lastrowid

    def _try_fiscal_refund(self, sale_id: int, refund_items: List[dict], refund_method: str) -> str:
        """
        Best-effort: fiscally documents a refund on a configured device,
        referencing the original sale's saved fiscal invoice (the legally
        correct way to document a refund - a DB-only refund record isn't
        one). Returns a short suffix to append to the user-facing message
        (empty if there's nothing to report).

        Never raises and never undoes the refund already committed to the
        DB - a device failure here only means the legally-required fiscal
        document wasn't produced, which is surfaced in the message instead.
        """
        if not self.fiscal_device or not self.fiscal_invoices:
            return ""
        original = self.fiscal_invoices.get_for_sale(sale_id, kind='sale')
        if not original or not original.get('invoice_number'):
            return (" (Napomena: originalna prodaja nema fiskalni račun sa uređaja - "
                    "povraćaj NIJE fiskalno odštampan)")
        sale_data = {
            'items': refund_items,
            'payment_info': {'payment_type': refund_method},
        }
        try:
            result = self.fiscal_device.create_refund_invoice(
                sale_data,
                original_invoice_number=original['invoice_number'],
                original_sdc_date_time=original.get('sdc_date_time'),
            )
            self.fiscal_invoices.create(sale_id, 'refund', result)
            return f" Fiskalni povraćaj: {result.get('invoiceNumber', '')}"
        except FiscalDeviceError as exc:
            logger.error("Fiskalni uređaj nije uspeo da odštampa povraćaj za prodaju #%s: %s", sale_id, exc)
            return " (Napomena: fiskalni uređaj nije uspeo da odštampa povraćaj)"

    def process_refund(
        self,
        sale_id: int,
        item_name: Optional[str],
        quantity: float,
        refund_method: str,
        reason_code: str = "error",
        user_id: Optional[int] = None,
        whole_receipt: bool = False,
    ) -> Tuple[bool, str]:
        """
        Process a refund for a single item or the entire receipt.

        When whole_receipt=True, item_name and quantity are ignored and all
        remaining (not yet refunded) items on the sale are refunded.
        Quantity validation ensures we never refund more than was sold minus
        what has already been refunded.

        reason_code="budget_user" records the refund but skips restocking
        (see REASON_CODES above); any other reason restocks as usual.

        The refund record(s) and the inventory restore run in one DB
        transaction, so a failure partway through never leaves refunded
        stock un-restored (or vice versa).
        """
        if self.unified_sales is None:
            return False, "Servis nije pravilno konfiguran (nedostaje unified_sales_repo)"

        sale_data = self.unified_sales.get_sale_with_items(sale_id)
        if not sale_data:
            return False, f"Prodaja #{sale_id} nije pronađena"

        if sale_data['sale'].get('sale_type', 'fiscal') != 'fiscal':
            return False, "Nefiskalna prodaja se ne može refundirati"

        reason = self.REASON_CODES.get(reason_code, self.REASON_CODES['error'])
        restock = reason_code != 'budget_user'

        sold_items = sale_data['items']
        already_refunded = self.refunds.get_refunded_quantities_for_sale(sale_id)

        if whole_receipt:
            total_refund = 0.0
            refunded_lines: List[str] = []
            refund_items: List[dict] = []
            with self.inventory.db.get_connection() as conn:
                cursor = conn.cursor()
                for sold_item in sold_items:
                    iname = sold_item['item']
                    sold_qty = sold_item['quantity']
                    prev_refunded = already_refunded.get(iname, 0.0)
                    remaining = sold_qty - prev_refunded
                    if remaining <= 0:
                        continue
                    price = sold_item['item_price']
                    amount = price * remaining
                    self._record_refund_in_tx(
                        cursor, sale_id, iname, remaining, amount, refund_method, reason, user_id, restock
                    )
                    if restock:
                        self._restore_inventory_in_tx(cursor, sold_item.get('item_id'), iname, remaining)
                    total_refund += amount
                    refunded_lines.append(f"{remaining}x {iname}")
                    refund_items.append({
                        'item': iname, 'price': price, 'quantity': remaining,
                        'total': amount, 'vat_rate': sold_item.get('vat_rate', 0.20),
                    })

            if not refunded_lines:
                return False, "Sve stavke su već refundirane"
            note = self._try_fiscal_refund(sale_id, refund_items, refund_method)
            return True, f"Povraćaj celog računa: {', '.join(refunded_lines)} = {total_refund:.2f} RSD{note}"

        # --- Single-item refund ---
        if not item_name:
            return False, "Naziv artikla je obavezan za delimičan povraćaj"

        sold_item = next((i for i in sold_items if i['item'] == item_name), None)
        if not sold_item:
            return False, f"Artikal '{item_name}' nije prodat u prodaji #{sale_id}"

        sold_qty = sold_item['quantity']
        prev_refunded = already_refunded.get(item_name, 0.0)
        remaining = sold_qty - prev_refunded

        if quantity > remaining:
            return False, (
                f"Nije moguće refundirati {quantity}x '{item_name}'. "
                f"Dostupno za povraćaj: {remaining}"
            )

        price = sold_item['item_price']
        refund_amount = price * quantity
        with self.inventory.db.get_connection() as conn:
            cursor = conn.cursor()
            self._record_refund_in_tx(
                cursor, sale_id, item_name, quantity, refund_amount, refund_method, reason, user_id, restock
            )
            if restock:
                self._restore_inventory_in_tx(cursor, sold_item.get('item_id'), item_name, quantity)
        refund_items = [{
            'item': item_name, 'price': price, 'quantity': quantity,
            'total': refund_amount, 'vat_rate': sold_item.get('vat_rate', 0.20),
        }]
        note = self._try_fiscal_refund(sale_id, refund_items, refund_method)
        return True, f"Povraćaj: {quantity}x {item_name} = {refund_amount:.2f} RSD{note}"

    def process_sponsor_adjustment(
        self,
        sale_id: int,
        item_name: str,
        quantity: float,
        kind: str,
        user_id: Optional[int] = None,
    ) -> Tuple[bool, str]:
        """
        Partial return or fiscal-settlement restock for a sponsor
        ("lojaliti") sale - goods that left inventory for free, never
        fiscally sold, now being either brought back unused (kind='return')
        or put back in stock so they can be properly re-sold and fiscally
        paid for (kind='settle'). Either way nothing was ever paid, so
        there's no cash refund and no fiscal document to reference - just an
        inventory restore and a refunds-table record the Kartica kupca
        ledger reads back to compute the loyalty buyer's remaining debt.

        Unlike process_refund, this is the only path that can touch a
        sale_type='sponsor' sale at all (process_refund rejects anything
        that isn't 'fiscal').
        """
        if self.unified_sales is None:
            return False, "Servis nije pravilno konfiguran (nedostaje unified_sales_repo)"
        if kind not in ('return', 'settle'):
            return False, "Nepoznata vrsta akcije"

        sale_data = self.unified_sales.get_sale_with_items(sale_id)
        if not sale_data:
            return False, f"Prodaja #{sale_id} nije pronađena"
        if sale_data['sale'].get('sale_type') != 'sponsor':
            return False, "Ova akcija je samo za lojaliti (sponsor) prodaje"

        sold_item = next((i for i in sale_data['items'] if i['item'] == item_name), None)
        if not sold_item:
            return False, f"Artikal '{item_name}' nije prodat u prodaji #{sale_id}"

        already_adjusted = self.refunds.get_refunded_quantities_for_sale(sale_id).get(item_name, 0.0)
        remaining = sold_item['quantity'] - already_adjusted
        if quantity > remaining:
            return False, (
                f"Nije moguće obraditi {quantity}x '{item_name}'. Preostalo: {remaining}"
            )

        price = sold_item['item_price']
        amount = price * quantity
        reason = 'sponsor_return' if kind == 'return' else 'sponsor_settle'
        with self.inventory.db.get_connection() as conn:
            cursor = conn.cursor()
            self._record_refund_in_tx(
                cursor, sale_id, item_name, quantity, amount, 'none', reason, user_id, restock=True
            )
            self._restore_inventory_in_tx(cursor, sold_item.get('item_id'), item_name, quantity)

        if kind == 'return':
            return True, f"Vraćeno u magacin: {quantity}x {item_name} (bez naplate)"
        return True, (
            f"Vraćeno u magacin: {quantity}x {item_name} - spremno za fiskalnu prodaju"
        )


class StockAdjustmentService:
    """Service for stock adjustments with audit trail"""

    def __init__(self, inventory_repo, adjustment_repo):
        self.inventory = inventory_repo
        self.adjustments = adjustment_repo

    def adjust_stock(
        self,
        item_id: int,
        new_quantity: float,
        reason_code: str,
        notes: str = "",
        user_id: Optional[int] = None
    ) -> Tuple[bool, str]:
        """
        Adjust stock to a specific quantity.

        Args:
            item_id: Inventory item ID
            new_quantity: New absolute quantity to set
            reason_code: Reason code for adjustment
            notes: Optional notes
            user_id: User making the adjustment

        Returns:
            (success, message)
        """
        # Get current item
        item = self.inventory.get_by_id(item_id)
        if not item:
            return False, "Artikal nije pronađen"

        old_quantity = item['quantity']
        quantity_change = new_quantity - old_quantity

        if quantity_change == 0:
            return False, "Količina je ista, nema promene"

        adjustment_type = "increase" if quantity_change > 0 else "decrease"

        # Update inventory
        # We need to set the absolute quantity, not add to it
        with self.inventory.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """UPDATE inventory
                   SET quantity = ?, updated_at = CURRENT_TIMESTAMP
                   WHERE id = ?""",
                (new_quantity, item_id)
            )

        # Record adjustment
        self.adjustments.record_adjustment(
            item_id=item_id,
            item_name=item['item'],
            adjustment_type=adjustment_type,
            quantity_before=old_quantity,
            quantity_change=quantity_change,
            quantity_after=new_quantity,
            reason_code=reason_code,
            notes=notes,
            adjusted_by=user_id
        )

        reason_label = self.adjustments.REASON_CODES.get(reason_code, reason_code)
        return True, f"Korekcija: {item['item']} {old_quantity} → {new_quantity} ({reason_label})"

    def get_adjustment_history(self, item_id: int = None, limit: int = 100) -> List[dict]:
        """Get adjustment history, optionally filtered by item"""
        if item_id:
            return self.adjustments.get_adjustments_by_item(item_id, limit)
        return self.adjustments.get_recent_adjustments(limit)

    def get_reason_codes(self) -> dict:
        """Get available reason codes with labels"""
        return self.adjustments.REASON_CODES


class TableService:
    """Service for restaurant table management"""

    VALID_SHAPES = ('round', 'rectangle')
    DEFAULT_GRID_ROWS = 8
    DEFAULT_GRID_COLS = 8

    def __init__(self, table_repo, session_repo, order_repo, inventory_repo, settings_repo=None):
        self.tables = table_repo
        self.sessions = session_repo
        self.orders = order_repo
        self.inventory = inventory_repo
        self.settings = settings_repo

    # ============================================================
    # Floor plan grid
    # ============================================================

    def get_grid_size(self) -> Tuple[int, int]:
        """Get the floor-plan grid dimensions (rows, cols)."""
        if not self.settings:
            return self.DEFAULT_GRID_ROWS, self.DEFAULT_GRID_COLS
        rows = self.settings.get_int('restaurant_grid_rows', self.DEFAULT_GRID_ROWS)
        cols = self.settings.get_int('restaurant_grid_cols', self.DEFAULT_GRID_COLS)
        return rows, cols

    def set_grid_size(self, rows: int, cols: int) -> Tuple[bool, str]:
        """Set the floor-plan grid dimensions. Refuses to shrink below any existing table's position."""
        if rows < 1 or cols < 1:
            return False, "Mreža mora imati bar 1 red i 1 kolonu"
        if not self.settings:
            return False, "Servis nije pravilno konfiguran (nedostaje settings_repo)"

        out_of_bounds = [
            t for t in self.tables.get_all()
            if t['position_row'] >= rows or t['position_col'] >= cols
        ]
        if out_of_bounds:
            names = ', '.join(t['name'] for t in out_of_bounds)
            return False, f"Ova veličina mreže bi izbacila stolove van mreže: {names}. Premestite ih prvo."

        self.settings.set('restaurant_grid_rows', str(rows))
        self.settings.set('restaurant_grid_cols', str(cols))
        return True, f"Mreža podešena na {rows}x{cols}"

    # ============================================================
    # Table Management
    # ============================================================

    def get_all_tables(self) -> List[dict]:
        """Get all tables"""
        return self.tables.get_all()

    DEFAULT_TABLE_NAME = "Сто 1"

    def get_or_create_default_table(self) -> dict:
        """The one permanent table used in restaurant mode when the Tables
        add-on isn't active - created lazily on first use, found by name
        afterward. Bypasses grid placement validation (position doesn't
        matter - there's no floor plan to show it on)."""
        existing = self.tables.get_by_name(self.DEFAULT_TABLE_NAME)
        if existing:
            return existing
        table_id = self.tables.create(self.DEFAULT_TABLE_NAME, 0, 0, 4, 'rectangle')
        return self.tables.get_by_id(table_id)

    def get_tables_with_status(self) -> List[dict]:
        """Get all active tables with their current status (for grid display)"""
        tables = self.tables.get_tables_with_status()

        # The underlying query LEFT JOINs each table's one open session - if
        # a table ever ends up with more than one (a pre-existing data
        # issue, not something this method should have to assume can't
        # happen), dedupe to one row per table id here rather than letting a
        # single real table appear twice (and, for a non-merged table,
        # confuse it for a 2-member merge group below).
        seen_ids = set()
        deduped = []
        for table in tables:
            if table['id'] in seen_ids:
                continue
            seen_ids.add(table['id'])
            deduped.append(table)
        tables = deduped

        # Enhance with calculated totals from orders
        for table in tables:
            if table.get('session_id'):
                table['total'] = self.orders.get_session_total(table['session_id'])
                # Only mark as occupied if there are actual orders (total > 0)
                table['occupied'] = table['total'] > 0
            else:
                table['total'] = 0.0
                table['occupied'] = False

        # Attach merge_group (primary_id, member_ids, combined capacity) to
        # every table that's part of one - None otherwise. Computed in
        # memory from this same list (already has merged_into per row), no
        # extra queries needed.
        by_primary: Dict[int, List[dict]] = {}
        for table in tables:
            primary_id = table['merged_into'] or table['id']
            by_primary.setdefault(primary_id, []).append(table)
        for table in tables:
            primary_id = table['merged_into'] or table['id']
            members = by_primary.get(primary_id, [])
            if len(members) > 1:
                table['merge_group'] = {
                    "primary_id": primary_id,
                    "member_ids": [m['id'] for m in members],
                    "capacity": sum(m['capacity'] for m in members),
                }
            else:
                table['merge_group'] = None

        return tables

    def _validate_placement(self, name: str, row: int, col: int, shape: str,
                             exclude_id: Optional[int] = None) -> Optional[str]:
        """Shared validation for create/update: name uniqueness, shape, grid bounds, cell collision. Returns an error message, or None if valid."""
        if not name or not name.strip():
            return "Naziv stola je obavezan"
        if self.tables.get_by_name(name.strip(), exclude_id=exclude_id):
            return f"Sto sa nazivom '{name}' već postoji"
        if shape not in self.VALID_SHAPES:
            return f"Nevažeći oblik stola: {shape}"
        grid_rows, grid_cols = self.get_grid_size()
        if row < 0 or row >= grid_rows or col < 0 or col >= grid_cols:
            return f"Pozicija ({row}, {col}) je van mreže ({grid_rows}x{grid_cols})"
        occupied_by = self.tables.get_by_position(row, col, exclude_id=exclude_id)
        if occupied_by:
            return f"Mesto je već zauzeto stolom '{occupied_by['name']}'"
        return None

    def create_table(self, name: str, row: int, col: int, capacity: int,
                      shape: str = 'rectangle') -> Tuple[bool, str, int]:
        """Create a new table"""
        error = self._validate_placement(name, row, col, shape)
        if error:
            return False, error, 0
        try:
            table_id = self.tables.create(name.strip(), row, col, capacity, shape)
            return True, f"Sto '{name}' kreiran", table_id
        except Exception as e:
            return False, f"Greška: {str(e)}", 0

    def update_table(self, table_id: int, name: str, row: int, col: int, capacity: int,
                      shape: str = 'rectangle') -> Tuple[bool, str]:
        """Update table info"""
        existing = self.tables.get_by_id(table_id)
        if existing and self._is_merged(existing):
            return False, "Sto je spojen - razdvojite ga prvo"

        error = self._validate_placement(name, row, col, shape, exclude_id=table_id)
        if error:
            return False, error
        success = self.tables.update(table_id, name.strip(), row, col, capacity, shape)
        if success:
            return True, f"Sto '{name}' ažuriran"
        return False, "Greška pri ažuriranju"

    def _is_occupied(self, table_id: int) -> bool:
        """An open session with no orders yet counts as empty - same
        definition get_tables_with_status uses for the floor-plan display."""
        session = self.sessions.get_open_session(table_id)
        return bool(session and self.orders.get_session_total(session['id']) > 0)

    def _is_merged(self, table: dict) -> bool:
        """True if table is a merge group member, or hosts one as primary."""
        if table.get('merged_into'):
            return True
        return len(self.tables.get_merge_group(table['id'])) > 1

    def delete_table(self, table_id: int) -> Tuple[bool, str]:
        """Delete a table (only if not occupied, and not part of a merge
        group - unmerge it first). A table whose only open session has no
        orders counts as empty - so that leftover empty session is closed
        out first instead of silently blocking deletion or being left as an
        orphaned row."""
        table = self.tables.get_by_id(table_id)
        if table and self._is_merged(table):
            return False, "Sto je spojen - razdvojite ga prvo"

        session = self.sessions.get_open_session(table_id)
        if session:
            if self.orders.get_session_total(session['id']) > 0:
                return False, "Ne možete obrisati zauzet sto!"
            self.sessions.close_session(session['id'])

        success = self.tables.delete(table_id)
        if success:
            return True, "Sto obrisan"
        return False, "Greška pri brisanju"

    def toggle_table_active(self, table_id: int) -> Tuple[bool, str]:
        """Toggle table active status"""
        table = self.tables.get_by_id(table_id)
        if not table:
            return False, "Sto nije pronađen"

        if table['is_active'] and self._is_merged(table):
            return False, "Sto je spojen - razdvojite ga prvo"

        # Check if trying to deactivate occupied table
        if table['is_active'] and self._is_occupied(table_id):
            return False, "Ne možete deaktivirati zauzet sto!"

        new_status = not table['is_active']
        success = self.tables.set_active(table_id, new_status)
        if success:
            status_text = "aktiviran" if new_status else "deaktiviran"
            return True, f"Sto {status_text}"
        return False, "Greška pri promeni statusa"

    # ============================================================
    # Merging tables
    # ============================================================

    @staticmethod
    def _is_contiguous_line(positions: List[Tuple[int, int]]) -> bool:
        """True iff every position is in the same row with a gap-free run
        of columns, or the same column with a gap-free run of rows - the
        only shape a merge group is allowed to form. Appending a table that
        keeps this gap-free is automatically adjacent to the line's current
        end, so no separate adjacency check is needed on top of this."""
        rows = {r for r, c in positions}
        cols = {c for r, c in positions}
        if len(rows) == 1:
            return (max(cols) - min(cols) + 1) == len(cols)
        if len(cols) == 1:
            return (max(rows) - min(rows) + 1) == len(rows)
        return False

    def merge_tables(self, dragged_id: int, target_id: int) -> Tuple[bool, str]:
        """Merges dragged_id's table (and its own merge group, if it was
        already hosting one) into target_id's group. The resulting group's
        primary is always target_id's current primary - dragged_id (and
        anything already merged into it) gets repointed at that primary.
        Both sides must be active, unoccupied, and the combined group must
        still form a single straight line (see _is_contiguous_line)."""
        if dragged_id == target_id:
            return False, "Isti sto"

        dragged_group = self.tables.get_merge_group(dragged_id)
        target_group = self.tables.get_merge_group(target_id)
        if not dragged_group or not target_group:
            return False, "Sto nije pronađen"

        combined = {t['id']: t for t in dragged_group + target_group}
        for t in combined.values():
            if not t['is_active']:
                return False, f"Sto '{t['name']}' nije aktivan"
            if self._is_occupied(t['id']):
                return False, f"Sto '{t['name']}' je zauzet"

        positions = [(t['position_row'], t['position_col']) for t in combined.values()]
        if not self._is_contiguous_line(positions):
            return False, "Stolovi moraju biti u nizu, jedan do drugog"

        primary_id = combined[target_id]['merged_into'] or target_id
        for t in dragged_group:
            self.tables.set_merged_into(t['id'], primary_id)
        return True, "Stolovi spojeni"

    def unmerge_table(self, table_id: int) -> Tuple[bool, str]:
        """Fully splits table_id's merge group back into standalone tables.
        Refused while the group's shared order isn't empty yet - the order
        always lives on the group's primary, see merge_tables/sell_items."""
        group = self.tables.get_merge_group(table_id)
        if not group:
            return False, "Sto nije pronađen"
        if len(group) == 1:
            return False, "Sto nije spojen"

        primary = next((t for t in group if not t['merged_into']), group[0])
        if self._is_occupied(primary['id']):
            return False, "Ne možete razdvojiti zauzet sto - prvo naplatite ili ispraznite"

        for t in group:
            if t['merged_into']:
                self.tables.set_merged_into(t['id'], None)
        return True, "Stolovi razdvojeni"

    # ============================================================
    # Session Management
    # ============================================================

    def open_table(self, table_id: int, waiter_id: int = None) -> Tuple[bool, str, Optional[int]]:
        """Open a table (start new session)"""
        # Check if already open
        existing = self.sessions.get_open_session(table_id)
        if existing:
            return True, "Sto je već otvoren", existing['id']

        session_id = self.sessions.open_session(table_id, waiter_id)
        return True, "Sto otvoren", session_id

    def mark_visit_opened(self, table_id: int, waiter_id: int = None) -> Tuple[bool, str, Optional[int]]:
        """Called once when the table screen is (re)opened - not on every
        background poll - so every order currently on the table has its
        quantity captured as its new locked floor (see _is_order_locked)."""
        success, message, session_id = self.open_table(table_id, waiter_id)
        if not success:
            return success, message, None
        self.orders.snapshot_locked_quantities(session_id)
        return True, "Poseta otvorena", session_id

    def close_table(self, session_id: int, payment_type: str = 'cash') -> Tuple[bool, str]:
        """Close a table (finalize payment)"""
        session = self.sessions.get_by_id(session_id)
        if not session:
            return False, "Sesija nije pronađena"

        if session['status'] != 'open':
            return False, "Sesija je već zatvorena"

        # Calculate final total
        total = self.orders.get_session_total(session_id)
        self.sessions.update_total(session_id, total)

        # Close the session
        success = self.sessions.close_session(session_id, payment_type)
        if success:
            return True, f"Sto zatvoren. Ukupno: {total:.2f} RSD"
        return False, "Greška pri zatvaranju stola"

    # ============================================================
    # Order Management
    # ============================================================

    def add_order(
        self,
        session_id: int,
        item_id: int,
        quantity: float = 1.0,
        notes: str = "",
        waiter_id: Optional[int] = None
    ) -> Tuple[bool, str]:
        """Add an item to a table's order (aggregates if item already exists).

        waiter_id, when given, is whoever is adding right now - it updates
        the session's waiter so "served by" tracks whoever is actively
        working the table, not just whoever happened to open it first."""
        # Get item from inventory
        item = self.inventory.get_by_id(item_id)
        if not item:
            return False, "Artikal nije pronađen"

        # Check if this item already exists in the session
        existing_order = self.orders.find_order_by_item(session_id, item_id)

        if existing_order:
            # Item exists - increment quantity
            new_qty = existing_order['quantity'] + quantity
            self.orders.increment_quantity(existing_order['id'], quantity)
            msg = f"Ažurirano: {new_qty:.0f}x {item['item']}"
        else:
            # New item - add to orders
            item_type = item.get('item_type', 'other')
            order_id = self.orders.add_order(
                session_id=session_id,
                item_id=item_id,
                item_name=item['item'],
                quantity=quantity,
                unit_price=item['price'],
                item_type=item_type,
                notes=notes
            )
            msg = f"Dodato: {quantity:.0f}x {item['item']}"

        # Update session total
        total = self.orders.get_session_total(session_id)
        self.sessions.update_total(session_id, total)
        if waiter_id is not None:
            self.sessions.update_waiter(session_id, waiter_id)

        return True, msg

    def _is_order_locked(self, order: dict, new_quantity: float = 0) -> bool:
        """An order's locked_quantity is the floor it had at the start of the
        current table visit (set by snapshot_locked_quantities) - decreasing
        below that floor, or removing it entirely, is blocked unless the
        admin-configured setting allows it. Freely adding more on top of the
        floor (or decreasing down to it) is always allowed."""
        return new_quantity < (order.get('locked_quantity') or 0)

    def _order_edit_permission(self) -> str:
        """The single admin-configured dial ("forbidden" / "allowed" /
        "allowed_with_reason") covering both ways a table-order line can be
        locked - see TablePrintService._order_edit_permission for the
        already-sent-to-kitchen counterpart, which reads the same setting."""
        if not self.settings:
            return 'forbidden'
        return self.settings.get('restaurant_order_edit_permission', 'forbidden')

    def remove_order(self, order_id: int, is_admin: bool = False) -> Tuple[bool, str]:
        """Remove an order from a table. An admin always bypasses the
        previous-visit lock - this mirrors the frontend's own
        canEditLockedOrders check (isAdmin always unlocks the buttons there),
        which otherwise this server-side check would silently override."""
        order = self.orders.get_by_id(order_id)
        if not order:
            return False, "Porudžbina nije pronađena"

        if self._is_order_locked(order, 0) and not is_admin and self._order_edit_permission() == 'forbidden':
            return False, "Stavka je naručena u prethodnoj poseti stolu - samo administrator to može dozvoliti"

        session_id = order['session_id']
        item_name = order['item_name']

        success = self.orders.delete_order(order_id)
        if success:
            # Update session total
            total = self.orders.get_session_total(session_id)
            self.sessions.update_total(session_id, total)
            return True, f"Uklonjeno: {item_name}"
        return False, "Greška pri uklanjanju"

    def update_order_quantity(self, order_id: int, new_quantity: float, is_admin: bool = False) -> Tuple[bool, str]:
        """Update quantity of an existing order. See remove_order for why
        is_admin bypasses the previous-visit lock here too."""
        order = self.orders.get_by_id(order_id)
        if not order:
            return False, "Porudžbina nije pronađena"

        if self._is_order_locked(order, new_quantity) and not is_admin and self._order_edit_permission() == 'forbidden':
            return False, "Stavka je naručena u prethodnoj poseti stolu - samo administrator to može dozvoliti"

        if new_quantity <= 0:
            return self.remove_order(order_id, is_admin=is_admin)

        if order['status'] != 'ordered' and new_quantity > order['quantity']:
            # Already sent to the kitchen - route the increase through
            # add_order so it goes through the same merge-and-reopen path as
            # re-adding the item from the menu (flips the row back to
            # 'ordered' without touching sent_quantity, so only the new
            # delta gets reprinted - see add_order/find_order_by_item). A
            # decrease on an already-printed row still just shrinks it in
            # place, below.
            delta = new_quantity - order['quantity']
            return self.add_order(order['session_id'], order['item_id'], delta, order.get('notes', ''))

        success = self.orders.update_quantity(order_id, new_quantity, order['unit_price'])
        if success:
            # Update session total
            total = self.orders.get_session_total(order['session_id'])
            self.sessions.update_total(order['session_id'], total)
            return True, f"Količina ažurirana: {new_quantity}x {order['item_name']}"
        return False, "Greška pri ažuriranju"

    def get_table_orders(self, session_id: int) -> List[dict]:
        """Get all orders for a session"""
        return self.orders.get_session_orders(session_id)

    def get_orders_for_print(self, session_id: int) -> List[dict]:
        """All orders for a session, with item_type resolved from the item's
        category (falls back to the item's own item_type, then 'other')."""
        return self.orders.get_session_orders_for_print(session_id)

    def get_unsent_food_orders(self, session_id: int) -> List[dict]:
        return self.get_unsent_orders(session_id, ('food',))

    def get_unsent_orders(self, session_id: int, item_types: Tuple[str, ...]) -> List[dict]:
        """Food/drink orders not yet sent to the kitchen/bar printer. A row that was
        already partially sent (more of the same item added after the first
        batch went to the kitchen - see TableService.add_order) reports only
        the still-unsent amount (quantity - sent_quantity) as its quantity,
        so the kitchen ticket doesn't reprint what it's already preparing."""
        result = []
        for o in self.get_orders_for_print(session_id):
            if o['status'] != 'ordered' or o['item_type'] not in item_types:
                continue
            pending = o['quantity'] - o.get('sent_quantity', 0)
            if pending <= 0:
                continue
            result.append({**o, 'quantity': pending})
        return result

    def get_table_total(self, session_id: int) -> float:
        """Get total for a session"""
        return self.orders.get_session_total(session_id)

    def update_order_status(self, order_id: int, status: str) -> Tuple[bool, str]:
        """Update order status (ordered -> preparing -> served)"""
        valid_statuses = ['ordered', 'preparing', 'served']
        if status not in valid_statuses:
            return False, f"Nevažeći status. Dozvoljeni: {', '.join(valid_statuses)}"

        success = self.orders.update_status(order_id, status)
        if success:
            return True, f"Status ažuriran: {status}"
        return False, "Greška pri ažuriranju statusa"

    # ============================================================
    # Kitchen / Bar Display
    # ============================================================

    def get_pending_orders(self) -> List[dict]:
        """Get all pending orders for kitchen display"""
        return self.orders.get_pending_orders()

    def get_open_sessions(self) -> List[dict]:
        """Get all currently open sessions"""
        return self.sessions.get_open_sessions()

    def get_new_orders_by_type(self, session_id: int, item_type: str) -> List[dict]:
        """Get new (not yet printed) orders filtered by item type"""
        return self.orders.get_new_orders_by_type(session_id, item_type)

    def save_last_ticket(self, session_id: int, ticket_text: str) -> bool:
        """Save last printed ticket for re-printing"""
        return self.sessions.save_last_ticket(session_id, ticket_text)

    def get_last_ticket(self, session_id: int) -> Optional[str]:
        """Get last printed ticket for a session"""
        return self.sessions.get_last_ticket(session_id)


class TicketPrintRouter:
    """Decides where a non-fiscal ticket physically prints, and at what
    width, based on the admin's choices in Podešavanja: a thermal printer
    ("kitchen"/"bar"), or free text on the fiscal device ("fiscal").

    printer_type "kitchen"/"bar" is for order tickets, which all go to the
    fiscal device in "fiscal" printer mode. "bill" is for predračun and
    reports, which have their own setting (store_settings.bill_printer).

    Shared by TablePrintService (order/bill tickets) and report printing -
    one source of truth for the fiscal-vs-thermal decision so the two can't
    drift apart."""

    def __init__(self, printer, settings_repo=None, fiscal_device=None, printer_type: str = 'kitchen',
                 license_service=None):
        self.printer = printer
        self.settings = settings_repo
        self.fiscal_device = fiscal_device
        self.printer_type = printer_type
        self.license_service = license_service

    def destination(self) -> str:
        """"fiscal", "kitchen" or "bar"."""
        if self.printer_type == "bill":
            return bill_printer(self.settings)
        return "fiscal" if printer_mode(self.settings) == "fiscal" else self.printer_type

    def prints_large(self) -> bool:
        """Order tickets and bills come out enlarged on a thermal printer, but
        not as free text on the fiscal device. For the on-screen preview."""
        return self.destination() != "fiscal"

    def _is_demo_mode(self) -> bool:
        return bool(self.license_service and self.license_service.is_demo_mode())

    def ticket_width(self) -> int:
        """Characters per line for a generated ticket. The fiscal device's
        free-text printing uses its own roll-width convention (40 for a
        58mm roll, 48 for 80mm/FP-700MX - see store_fiscal_printer_width,
        Podešavanja), independent of PRINTER_CONFIG's thermal-printer
        widths used otherwise."""
        destination = self.destination()
        if destination == "fiscal":
            return self.settings.get_int("store_fiscal_printer_width", 40) if self.settings else 40
        return self.printer.get_width(destination)

    def destination_configured(self) -> bool:
        # DEMO mode never has a real device to talk to - of either kind -
        # but printing is always simulated successfully, same reasoning as
        # POSService._print_fiscal_receipt/_print_demo_receipt.
        if self._is_demo_mode():
            return True
        destination = self.destination()
        if destination == "fiscal":
            return bool(self.fiscal_device)
        return self.printer.is_enabled(destination)

    def dispatch(self, ticket_text: str, large: bool = True) -> Tuple[bool, str]:
        """Sends ticket text to destination(): the fiscal device's
        free-text printing, or a thermal printer (in bigger text, unless
        large is False). In DEMO mode, neither branch ever touches a real device - there may not
        even be one configured, and if there is, it's not hardware this
        software is actually licensed/paired with."""
        if self._is_demo_mode():
            return True, "DEMO režim - nije poslato na štampač"
        destination = self.destination()
        if destination == "fiscal":
            if not self.fiscal_device:
                return False, "Fiskalni uređaj nije podešen"
            return self.fiscal_device.print_free_text(ticket_text)
        return self.printer.print_text(destination, ticket_text, large=large)


class TablePrintService:
    """Prints kitchen/bill tickets for a restaurant table, and settles a
    table without going through a normal fiscal checkout (the hidden
    Ctrl+F12 action). Kept separate from TableService, which is already
    large and is about order/session CRUD rather than printing.

    Where a ticket actually prints is routed by TicketPrintRouter - see its
    docstring."""

    def __init__(self, table_repo, session_repo, order_repo,
                 table_service: 'TableService', printer, pos_service=None,
                 settings_repo=None, fiscal_device=None, license_service=None,
                 order_adjustment_repo=None, kitchen_log_repo=None):
        self.tables = table_repo
        self.sessions = session_repo
        self.orders = order_repo
        self.table_service = table_service
        self.printer = printer
        self.pos = pos_service
        self.settings = settings_repo
        self.fiscal_device = fiscal_device
        self.order_adjustments = order_adjustment_repo
        self.kitchen_log = kitchen_log_repo
        self._kitchen_router, self._bar_router, self._bill_router = (
            TicketPrintRouter(printer, settings_repo, fiscal_device, printer_type=printer_type,
                              license_service=license_service)
            for printer_type in ('kitchen', 'bar', 'bill')
        )

    def _order_routes(self) -> Dict[str, TicketPrintRouter]:
        """Which item types get an order ticket, and where it prints. Food and
        drinks are always separate tickets, even on one shared printer.
        Drinks are left out when their printing is off (see
        drink_tickets_enabled), so they are never marked as sent."""
        routes = {'food': self._kitchen_router}
        if drink_tickets_enabled(self.settings):
            shared = printer_mode(self.settings) == 'single'
            routes['drink'] = self._kitchen_router if shared else self._bar_router
        return routes

    @staticmethod
    def _order_ticket(width: int, table_name: str, orders: List[dict],
                      waiter_name: Optional[str], title_prefix: str = "") -> str:
        """Titled KUHINJA or ŠANK; `orders` are all of one item type."""
        ticket_type = "bar" if orders[0]['item_type'] == 'drink' else "kitchen"
        return OrderTicketPrinter(width=width).generate_ticket(
            table_name, orders, ticket_type, waiter_name, title_prefix
        )

    def _table_context(self, table_id: int) -> Tuple[Optional[dict], str]:
        session = self.sessions.get_open_session(table_id)
        if not session:
            return None, ""
        table = self.tables.get_by_id(table_id)
        table_name = table['name'] if table else f"Sto {table_id}"
        return session, table_name

    def _ticket_width(self) -> int:
        return self._bill_router.ticket_width()

    def _print_destination_configured(self) -> bool:
        return self._bill_router.destination_configured()

    def _dispatch_ticket(self, ticket_text: str) -> Tuple[bool, str]:
        return self._bill_router.dispatch(ticket_text)

    def _order_edit_permission(self) -> str:
        """Same single setting as TableService._order_edit_permission - this
        copy just lives on the class that also needs the reason/audit/
        reprint handling for the already-sent-to-kitchen case."""
        if not self.settings:
            return 'forbidden'
        return self.settings.get('restaurant_order_edit_permission', 'forbidden')

    def _printed_item_type(self, order: dict) -> Optional[str]:
        """'food'/'drink' when this line gets order tickets, else None.
        item_type on the raw row is just a snapshot ('other' for any
        GUI-added item) - resolve it from the item's category instead, same
        as the normal kitchen-print path. Only works while the row exists."""
        resolved = self.table_service.get_orders_for_print(order['session_id'])
        item_type = next((o for o in resolved if o['id'] == order['id']), order).get('item_type')
        return item_type if item_type in self._order_routes() else None

    def _log_adjustment(self, order: dict, new_quantity: float, reason: str, changed_by: Optional[int]) -> None:
        """Audit row for a regulated reduction that came with a typed reason."""
        if not self.order_adjustments:
            return
        session = self.sessions.get_by_id(order['session_id'])
        self.order_adjustments.create(
            order_id=order['id'], table_id=session['table_id'] if session else None, item=order['item_name'],
            old_quantity=order['quantity'], new_quantity=new_quantity,
            reason=reason, changed_by=changed_by,
        )

    def _storno_reduction(self, order: dict, item_type: str, new_quantity: float, reason: str,
                          changed_by: Optional[int], waiter_name: Optional[str]) -> Optional[Dict[str, Any]]:
        """Tells the kitchen (or bar, for a drink) that a line it already has was reduced:
        voids the old sent amount with a STORNO ticket, then (if anything's
        still wanted) prints a normal ticket for the corrected amount. A
        failed print never undoes the already-confirmed correction - the
        result is returned so the cashier can be told. None = the kitchen
        isn't affected."""
        sent_quantity = order.get('sent_quantity') or 0
        if new_quantity >= sent_quantity:
            return None
        if new_quantity > 0 and not self.orders.lower_sent(order['id'], new_quantity):
            return None

        _, table_name = self._table_context_for_session(order['session_id'])
        router = self._order_routes()[item_type]
        width = router.ticket_width()
        line = {**order, 'item_type': item_type}
        tickets = [self._order_ticket(
            width, table_name, [{**line, 'quantity': sent_quantity}], waiter_name, title_prefix="STORNO"
        )]
        if new_quantity > 0:
            tickets.append(self._order_ticket(
                width, table_name, [{**line, 'quantity': new_quantity}], waiter_name
            ))

        printed, message = False, "Štampač nije podešen"
        if router.destination_configured():
            for ticket in tickets:
                printed, message = router.dispatch(ticket)
                if not printed:
                    break

        if self.kitchen_log and item_type == 'food':
            self.kitchen_log.add(
                'storno', table_name, [{**order, 'quantity': sent_quantity - new_quantity}],
                printed, changed_by, reason,
            )
        return {
            "printed": printed, "message": message, "ticket_text": "\n\n".join(tickets),
            "destination": "bar" if item_type == 'drink' else "kitchen", "large": router.prints_large(),
        }

    def _table_context_for_session(self, session_id: int) -> Tuple[Optional[dict], str]:
        session = self.sessions.get_by_id(session_id)
        table_id = session['table_id'] if session else None
        table = self.tables.get_by_id(table_id) if table_id else None
        table_name = table['name'] if table else f"Sto {table_id}"
        return session, table_name

    def update_order_quantity(self, order_id: int, new_quantity: float, is_admin: bool = False,
                               reason: str = "", changed_by: Optional[int] = None,
                               waiter_name: Optional[str] = None) -> Tuple[bool, str, Optional[dict]]:
        """Wraps TableService.update_order_quantity with the extra
        permission/reason/audit/Storno-reprint handling that applies to
        EITHER way a line can be locked - dropping below what's already
        been sent to the kitchen, or below the previous-visit floor (see
        TableService._is_order_locked) - both read the same single
        restaurant_order_edit_permission setting (forbidden/allowed/
        allowed_with_reason). TableService itself stays printer-agnostic.
        The third return value is the kitchen storno, see _storno_reduction."""
        order = self.orders.get_by_id(order_id)
        if not order:
            return False, "Porudžbina nije pronađena", None

        locked_by_previous_visit = self.table_service._is_order_locked(order, new_quantity)
        locked_by_sent = new_quantity < (order.get('sent_quantity') or 0)
        being_regulated = locked_by_previous_visit or locked_by_sent
        if being_regulated:
            permission = self._order_edit_permission()
            if not is_admin and permission == 'forbidden':
                if locked_by_previous_visit:
                    return False, "Stavka je naručena u prethodnoj poseti stolu - samo administrator to može dozvoliti", None
                return False, "Smanjenje već poslate porudžbine - samo administrator to može dozvoliti", None
            if permission == 'allowed_with_reason' and not reason.strip():
                return False, "Potreban je razlog za ovu izmenu porudžbine", None

        item_type = self._printed_item_type(order) if locked_by_sent else None
        success, message = self.table_service.update_order_quantity(order_id, new_quantity, is_admin=is_admin)
        if not success:
            return False, message, None
        if being_regulated and reason.strip():
            self._log_adjustment(order, max(new_quantity, 0), reason.strip(), changed_by)
        storno = self._storno_reduction(order, item_type, max(new_quantity, 0), reason.strip(), changed_by, waiter_name) if item_type else None
        return True, message, storno

    def remove_order(self, order_id: int, is_admin: bool = False, reason: str = "",
                      changed_by: Optional[int] = None,
                      waiter_name: Optional[str] = None) -> Tuple[bool, str, Optional[dict]]:
        """Wraps TableService.remove_order with the same extra handling as
        update_order_quantity above, for removing the line entirely."""
        order = self.orders.get_by_id(order_id)
        if not order:
            return False, "Porudžbina nije pronađena", None

        locked_by_previous_visit = self.table_service._is_order_locked(order, 0)
        locked_by_sent = (order.get('sent_quantity') or 0) > 0
        being_regulated = locked_by_previous_visit or locked_by_sent
        if being_regulated:
            permission = self._order_edit_permission()
            if not is_admin and permission == 'forbidden':
                if locked_by_previous_visit:
                    return False, "Stavka je naručena u prethodnoj poseti stolu - samo administrator to može dozvoliti", None
                return False, "Uklanjanje već poslate porudžbine - samo administrator to može dozvoliti", None
            if permission == 'allowed_with_reason' and not reason.strip():
                return False, "Potreban je razlog za uklanjanje ove porudžbine", None

        item_type = self._printed_item_type(order) if locked_by_sent else None
        success, message = self.table_service.remove_order(order_id, is_admin=is_admin)
        if not success:
            return False, message, None
        if being_regulated and reason.strip():
            self._log_adjustment(order, 0, reason.strip(), changed_by)
        storno = self._storno_reduction(order, item_type, 0, reason.strip(), changed_by, waiter_name) if item_type else None
        return True, message, storno

    def print_new_orders(self, table_id: int, item_type: str, waiter_name: Optional[str] = None,
                         user_id: Optional[int] = None) -> Dict[str, Any]:
        """Send only the not-yet-printed items of one type ("food" = the
        Kuhinja button, "drink" = Šank) to the printer _order_routes picks."""
        def nothing_printed(message: str) -> Dict[str, Any]:
            return {"printed": False, "count": 0, "message": message, "ticket_text": ""}

        session, table_name = self._table_context(table_id)
        if not session:
            return nothing_printed("Sto nije otvoren")
        router = self._order_routes().get(item_type)
        if not router:
            return nothing_printed("Štampa porudžbina za šank je isključena u Podešavanjima")
        unsent = self.table_service.get_unsent_orders(session['id'], (item_type,))
        if not unsent:
            return nothing_printed("Nema novih pića za šank" if item_type == 'drink' else "Nema novih jela za kuhinju")

        claimed_ids = self.orders.claim_for_print([o['id'] for o in unsent])
        claimed = [o for o in unsent if o['id'] in claimed_ids]
        if not claimed:
            return nothing_printed("Stavke je već poslao neko drugi")

        ticket_text = self._order_ticket(router.ticket_width(), table_name, claimed, waiter_name)
        place, sent_to = ("Šank", "Poslato u šank") if item_type == 'drink' else ("Kuhinja", "Poslato u kuhinju")

        # No print destination configured (dev/testing without hardware):
        # the claim stays in place - these items are considered sent, so
        # they're never shown again on the next print - only an actual send
        # failure rolls the claim back.
        printed, message = False, "Štampač nije podešen (prikaz)"
        if router.destination_configured():
            printed, error = router.dispatch(ticket_text)
            if not printed:
                self.orders.release_claim(claimed_ids)
                return {"printed": False, "count": len(claimed), "message": f"{place}: {error}",
                        "ticket_text": ticket_text, "large": router.prints_large()}
            message = f"{sent_to}: {len(claimed)} stavki"

        self.orders.mark_sent(claimed_ids)
        self.table_service.save_last_ticket(session['id'], ticket_text)
        if self.kitchen_log and item_type == 'food':
            self.kitchen_log.add('order', table_name, claimed, printed, user_id)
        return {"printed": printed, "count": len(claimed), "message": message,
                "ticket_text": ticket_text, "large": router.prints_large()}

    def build_bill_text(self, orders: List[dict], table_name: str, waiter_name: Optional[str] = None) -> str:
        ticket_printer = OrderTicketPrinter(width=self._ticket_width())
        return ticket_printer.generate_bill_ticket(table_name, orders, waiter_name)

    def print_new_bill(self, table_id: int, waiter_name: Optional[str] = None) -> Dict[str, Any]:
        """The Račun button: every item with prices, but only what an earlier
        Račun hasn't printed yet. Independent of what the kitchen and bar got."""
        session, table_name = self._table_context(table_id)
        if not session:
            return {"printed": False, "count": 0, "message": "Sto nije otvoren", "ticket_text": ""}

        unbilled = [
            o for o in self.table_service.get_orders_for_print(session['id'])
            if o['quantity'] > o['billed_quantity']
        ]
        if not unbilled:
            return {"printed": False, "count": 0, "message": "Nema novih stavki za račun", "ticket_text": ""}

        claimed_ids = self.orders.claim_for_bill(unbilled)
        claimed = [o for o in unbilled if o['id'] in claimed_ids]
        if not claimed:
            return {"printed": False, "count": 0, "message": "Stavke je već odštampao neko drugi", "ticket_text": ""}

        lines = []
        for o in claimed:
            quantity = round(o['quantity'] - o['billed_quantity'], 3)
            lines.append({**o, 'quantity': quantity, 'total_price': quantity * o['unit_price']})
        ticket_text = self.build_bill_text(lines, table_name, waiter_name)

        # Without a printer the ticket is shown on screen and counts as
        # printed, same as in print_new_orders.
        printed, message = False, "Štampač nije podešen (prikaz)"
        if self._print_destination_configured():
            printed, message = self._dispatch_ticket(ticket_text)
            if not printed:
                self.orders.release_bill_claim(claimed)
        return {"printed": printed, "count": len(claimed), "message": message,
                "ticket_text": ticket_text, "large": self._bill_router.prints_large()}

    def settle_table(self, table_id: int, payment: 'PaymentInfo', fiscal: bool,
                     print_bill: bool, waiter_name: Optional[str] = None) -> Dict[str, Any]:
        """Finalize a table's orders into a sale (fiscal or non-fiscal) and
        free the table, optionally printing the full bill first. Orders are
        aggregated by item_id first, since an item can be split across
        several table_orders rows (e.g. after a kitchen print splits off a
        later, unprinted delta)."""
        if self.pos is None:
            return {"success": False, "message": "POS servis nije dostupan"}

        session = self.sessions.get_open_session(table_id)
        if not session:
            return {"success": False, "message": "Sto nije otvoren"}
        session_id = session['id']

        orders = self.table_service.get_orders_for_print(session_id)
        if not orders:
            return {"success": False, "message": "Sto nema porudžbina"}

        # A loyalty/sponsor sale has no fiscal or paper trail by design (see
        # POSService.sell_items' sponsor branch) - never print a pre-bill
        # for one, regardless of what the caller asked for.
        print_bill = print_bill and not payment.sponsor_buyer_id

        ticket_text = ""
        if print_bill:
            table = self.tables.get_by_id(table_id)
            table_name = table['name'] if table else f"Sto {table_id}"
            ticket_text = self.build_bill_text(orders, table_name, waiter_name)

        totals: Dict[int, float] = {}
        for o in orders:
            totals[o['item_id']] = totals.get(o['item_id'], 0) + o['quantity']
        items = [{"id": item_id, "quantity": qty} for item_id, qty in totals.items()]

        allow_oversell = bool(self.settings.get_int("store_allow_negative_stock", 1)) if self.settings else True
        result = self.pos.sell_items(items, payment, fiscal=fiscal, allow_oversell=allow_oversell)
        if not result.success:
            return {"success": False, "message": result.message}

        self.table_service.close_table(session_id, payment.payment_type)

        print_ok = False
        if print_bill:
            if self._print_destination_configured():
                print_ok, _ = self._dispatch_ticket(ticket_text)
        else:
            print_ok = True

        return {
            "success": True,
            "sale_id": result.sale_id,
            "message": result.message,
            "print_ok": print_ok,
            "ticket_text": ticket_text,
            "large": self._bill_router.prints_large(),
            "journal": result.receipt_text,
        }


class ReportPrintService:
    """Prints a sales report or top-sellers list already generated by
    DailyReportService/ReportService - builds the ticket text and routes it
    to wherever store_settings.bill_printer says, the same way TablePrintService
    does for kitchen/bill tickets (see TicketPrintRouter). Doesn't generate
    report data itself - the caller re-derives that server-side and hands
    it over, same as every other report endpoint."""

    def __init__(self, printer, settings_repo=None, fiscal_device=None, license_service=None):
        self.settings_repo = settings_repo
        self._print_router = TicketPrintRouter(printer, settings_repo, fiscal_device, printer_type='bill',
                                                license_service=license_service)

    def _print(self, ticket_text: str) -> Dict[str, Any]:
        if not self._print_router.destination_configured():
            return {"printed": False, "message": "Štampač nije podešen", "ticket_text": ticket_text}
        success, msg = self._print_router.dispatch(ticket_text, large=False)  # long: normal text saves paper
        return {"printed": success, "message": msg, "ticket_text": ticket_text}

    def print_sales_report(self, report: dict, title: str, internal: Optional[dict] = None) -> Dict[str, Any]:
        ticket_printer = ReportTicketPrinter(store_details(self.settings_repo), width=self._print_router.ticket_width())
        return self._print(ticket_printer.generate_sales_report(report, title, internal=internal))

    def print_top_sellers(self, items: list, days: int) -> Dict[str, Any]:
        ticket_printer = ReportTicketPrinter(store_details(self.settings_repo), width=self._print_router.ticket_width())
        return self._print(ticket_printer.generate_top_sellers_report(items, days))


class CategoryService:
    """Service for managing item categories"""

    def __init__(self, category_repo, inventory_repo):
        self.categories = category_repo
        self.inventory = inventory_repo

    def get_all_categories(self, include_inactive: bool = False) -> List[dict]:
        """Get all categories, optionally including inactive ones"""
        return self.categories.get_all(include_inactive)

    def get_category(self, category_id: int) -> Optional[dict]:
        """Get a specific category by ID"""
        return self.categories.get_by_id(category_id)

    def create_category(self, name: str, display_order: int = 0, icon: str = "",
                        menu_group: Optional[str] = None) -> Tuple[bool, str, Optional[int]]:
        """
        Create a new category

        Returns:
            (success, message, category_id)
        """
        if not name or not name.strip():
            return False, "Naziv kategorije je obavezan!", None
        if menu_group not in (None, "food", "drink"):
            return False, "Nevažeća grupa menija", None

        # Check for duplicate name
        existing = self.categories.get_by_name(name.strip())
        if existing:
            return False, f"Kategorija '{name}' već postoji!", None

        try:
            category_id = self.categories.create(name.strip(), display_order, icon, menu_group)
            return True, f"Kategorija '{name}' kreirana", category_id
        except Exception as e:
            return False, f"Greška: {str(e)}", None

    def update_category(self, category_id: int, name: str, display_order: int, icon: str,
                        menu_group: Optional[str] = None) -> Tuple[bool, str]:
        """
        Update a category

        Returns:
            (success, message)
        """
        if not name or not name.strip():
            return False, "Naziv kategorije je obavezan!"
        if menu_group not in (None, "food", "drink"):
            return False, "Nevažeća grupa menija"

        # Check for duplicate name (excluding current category)
        existing = self.categories.get_by_name(name.strip())
        if existing and existing['id'] != category_id:
            return False, f"Kategorija '{name}' već postoji!"

        try:
            success = self.categories.update(category_id, name.strip(), display_order, icon, menu_group)
            if success:
                return True, f"Kategorija '{name}' ažurirana"
            return False, "Greška pri ažuriranju kategorije"
        except Exception as e:
            return False, f"Greška: {str(e)}"

    def delete_category(self, category_id: int) -> Tuple[bool, str]:
        """
        Delete a category (prevents deleting "Bez kategorije")

        Returns:
            (success, message)
        """
        # Prevent deleting the default "Bez kategorije" category (id=1)
        if category_id == 1:
            return False, "Ne možete obrisati kategoriju 'Bez kategorije'!"

        category = self.categories.get_by_id(category_id)
        if not category:
            return False, "Kategorija nije pronađena!"

        item_count = self.categories.get_item_count(category_id)

        try:
            success = self.categories.delete(category_id)
            if success:
                msg = f"Kategorija '{category['name']}' obrisana"
                if item_count > 0:
                    msg += f" ({item_count} artikala prebačeno u 'Bez kategorije')"
                return True, msg
            return False, "Greška pri brisanju kategorije"
        except Exception as e:
            return False, f"Greška: {str(e)}"

    def toggle_category_active(self, category_id: int) -> Tuple[bool, str]:
        """
        Toggle category active status

        Returns:
            (success, message)
        """
        # Prevent deactivating the default category
        if category_id == 1:
            return False, "Ne možete deaktivirati kategoriju 'Bez kategorije'!"

        category = self.categories.get_by_id(category_id)
        if not category:
            return False, "Kategorija nije pronađena!"

        new_status = not category['is_active']
        try:
            success = self.categories.set_active(category_id, new_status)
            if success:
                status_text = "aktivirana" if new_status else "deaktivirana"
                return True, f"Kategorija '{category['name']}' {status_text}"
            return False, "Greška pri promeni statusa"
        except Exception as e:
            return False, f"Greška: {str(e)}"

    def get_items_by_category(self, category_id: Optional[int] = None, search: str = "") -> List[dict]:
        """Get inventory items filtered by category and search term"""
        return self.inventory.get_by_category(category_id, search)
