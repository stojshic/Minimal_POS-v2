"""
Serbian fiscal receipt generator
"""
from datetime import datetime
from typing import List, Dict, Optional, Any
import qrcode
import textwrap
from io import BytesIO

from store_settings import store_details


def table_display_number(table_name: str) -> str:
    """Strips a leading "Sto"/"Сто" word (either script, any case) from a
    table's own name, so a "Sto: {table_name}" ticket line doesn't read
    "Sto: Sto 1" when the table was itself named "Sto 1" - callers that
    prefix their own "Sto"/"Сто" label should use this instead of the raw
    name."""
    stripped = table_name.strip()
    lowered = stripped.lower()
    for prefix in ("sto", "сто"):
        if lowered.startswith(prefix):
            rest = stripped[len(prefix):].strip()
            return rest if rest else stripped
    return stripped


class FiscalReceipt:
    """Generates Serbian fiscal receipts"""

    def __init__(self, store_config: Optional[dict] = None, settings_repo=None):
        """store_config: what to print in the header; when not given, the
        currently saved store settings."""
        self._store_config = store_config
        self.settings_repo = settings_repo
        # Load receipt counter from DB if available, otherwise use 1
        if settings_repo:
            self.receipt_counter = settings_repo.get_int('receipt_counter', 1)
        else:
            self.receipt_counter = 1  # Fallback for standalone use

    @property
    def config(self) -> dict:
        if self._store_config is not None:
            return self._store_config
        cashier = self.settings_repo.get("store_cashier") if self.settings_repo else None
        return {**store_details(self.settings_repo), "cashier": cashier or "Kasir 1"}

    def generate_qr_ascii(self, data: str) -> str:
        """Generate ASCII art QR code for terminal display"""
        qr = qrcode.QRCode(
            version=1,
            error_correction=qrcode.constants.ERROR_CORRECT_L,
            box_size=1,
            border=1,
        )
        qr.add_data(data)
        qr.make(fit=True)

        # Get the QR matrix
        matrix = qr.get_matrix()

        # Convert to ASCII using unicode blocks
        ascii_qr = []
        for row in matrix:
            line = ""
            for cell in row:
                line += "██" if cell else "  "
            ascii_qr.append(line)

        return "\n".join(ascii_qr)

    def _training_banner(self) -> str:
        """
        Non-fiscal watermark, per Serbia's eFiskalizacija spec: a receipt
        issued without an active license is a "Training" document, not a
        real fiscal receipt, and must say so clearly.
        """
        line = "*" * 40
        return "\n".join([
            line,
            "OVO NIJE FISKALNI RACUN".center(40),
            "(TRENING REZIM - PRETPLATA NEAKTIVNA)".center(40),
            line,
        ])

    def generate_receipt(self, sale_data: dict, fiscal_mode: bool = True) -> str:
        """
        Generate fiscal receipt text

        Args:
            sale_data: Dict containing:
                - items: List of sold items with prices, quantities, VAT
                - payment_info: Payment details (cash/card/split)
                - sale_id: Transaction ID
                - timestamp: When sale occurred
            fiscal_mode: True for a real fiscal receipt, False to print a
                clearly-marked non-fiscal "Training" receipt instead (used
                when the store's license/subscription has lapsed - see
                LicenseService). The sale itself is never blocked either way.
        """
        receipt = []

        if not fiscal_mode:
            receipt.append(self._training_banner())
            receipt.append("")

        # Header - Store info
        receipt.append("=" * 40)
        receipt.append(self.config['name'].center(40))
        receipt.append(self.config['address'].center(40))
        receipt.append(f"PIB: {self.config['pib']}".center(40))
        receipt.append("=" * 40)
        receipt.append("")

        # Fiscal device info
        receipt.append(f"PFR: {self.config['pfr_number'] if fiscal_mode else 'TRENING REZIM'}")
        receipt.append(f"Broj računa: {self.receipt_counter:06d}")
        receipt.append(f"Kasir: {self.config['cashier']}")
        receipt.append(f"Datum: {sale_data['timestamp']}")
        receipt.append("-" * 40)

        # Customer info (if provided)
        customer_info = sale_data.get('customer_info')
        if customer_info:
            receipt.append("")
            receipt.append("KUPAC:")
            customer_name = customer_info.get('company_name') or customer_info.get('name', '')
            if customer_name:
                receipt.append(f"  {customer_name[:36]}")
            if customer_info.get('address'):
                receipt.append(f"  {customer_info['address'][:36]}")
            tax_id_type = customer_info.get('tax_id_type', 'pib')
            if tax_id_type == 'pib' and customer_info.get('pib'):
                receipt.append(f"  PIB: {customer_info['pib']}")
            elif tax_id_type == 'jmbg' and customer_info.get('jmbg'):
                receipt.append(f"  JMBG: {customer_info['jmbg']}")
            receipt.append("-" * 40)

        # Items
        receipt.append("")
        receipt.append("ARTIKLI:")
        receipt.append("-" * 40)

        total_by_vat = {}
        grand_total = 0

        for item in sale_data['items']:
            name = item['item']
            qty = item['quantity']
            price = item['price']
            vat_rate = item.get('vat_rate', 0.20)

            # Calculate line total
            line_total = price * qty
            grand_total += line_total

            # Track by VAT rate
            if vat_rate not in total_by_vat:
                total_by_vat[vat_rate] = {'base': 0, 'vat': 0, 'total': 0}

            base_price = line_total / (1 + vat_rate)
            vat_amount = line_total - base_price

            total_by_vat[vat_rate]['base'] += base_price
            total_by_vat[vat_rate]['vat'] += vat_amount
            total_by_vat[vat_rate]['total'] += line_total

            # Format item line
            receipt.append(f"{name[:25]:<25}")
            receipt.append(f"  {qty:.2f} x {price:.2f} = {line_total:>10.2f} RSD")

        receipt.append("-" * 40)

        # VAT breakdown
        receipt.append("")
        receipt.append("REKAPITULACIJA PDV:")
        receipt.append("-" * 40)
        receipt.append(f"{'Stopa':<10} {'Osnovica':<12} {'PDV':<12} {'Ukupno':<12}")

        for vat_rate in sorted(total_by_vat.keys()):
            data = total_by_vat[vat_rate]
            vat_percent = int(vat_rate * 100)
            receipt.append(
                f"{vat_percent}%{'':<7} "
                f"{data['base']:>10.2f}  "
                f"{data['vat']:>10.2f}  "
                f"{data['total']:>10.2f}"
            )

        receipt.append("-" * 40)
        receipt.append(f"{'UKUPNO:':<28} {grand_total:>10.2f} RSD")
        receipt.append("")

        # Payment info
        payment = sale_data.get('payment_info')
        if payment:
            receipt.append("NAČIN PLAĆANJA:")
            receipt.append("-" * 40)

            if payment['payment_type'] == 'cash':
                receipt.append(f"Gotovina:{'':<18} {payment['cash_amount']:>10.2f} RSD")
                receipt.append(f"Primljeno:{'':<17} {payment['amount_tendered']:>10.2f} RSD")
                receipt.append(f"Kusur:{'':<21} {payment['change_given']:>10.2f} RSD")

            elif payment['payment_type'] == 'card':
                receipt.append(f"Kartica:{'':<19} {payment['card_amount']:>10.2f} RSD")

            elif payment['payment_type'] == 'split':
                receipt.append(f"Gotovina:{'':<18} {payment['cash_amount']:>10.2f} RSD")
                receipt.append(f"Kartica:{'':<19} {payment['card_amount']:>10.2f} RSD")
                if payment['change_given'] > 0:
                    receipt.append(f"Kusur:{'':<21} {payment['change_given']:>10.2f} RSD")

        receipt.append("")
        receipt.append("=" * 40)
        receipt.append("Hvala na kupovini!".center(40))
        receipt.append("=" * 40)

        if fiscal_mode:
            # QR code data (simplified - real fiscal QR has specific format)
            qr_data = f"PFR:{self.config['pfr_number']},ID:{sale_data['sale_id']},Total:{grand_total:.2f}"
            receipt.append("")
            receipt.append("QR KOD ZA VERIFIKACIJU:")
            receipt.append("")
            qr_ascii = self.generate_qr_ascii(qr_data)
            receipt.append(qr_ascii)
        else:
            receipt.append("")
            receipt.append(self._training_banner())

        # Increment counter and persist to DB
        self.receipt_counter += 1
        if self.settings_repo:
            self.settings_repo.set('receipt_counter', str(self.receipt_counter))

        return "\n".join(receipt)


class OrderTicketPrinter:
    """Generates order tickets for kitchen and bar"""

    def __init__(self, width: int = 32):
        """
        Initialize ticket printer

        Args:
            width: Character width for ticket (default 32 for small thermal printers)
        """
        self.width = width

    def generate_ticket(
        self,
        table_name: str,
        orders: List[Dict],
        ticket_type: str = "all",
        waiter_name: str = None,
        title_prefix: str = ""
    ) -> str:
        """
        Generate an order ticket for kitchen or bar

        Args:
            table_name: Name of the table (e.g., "Sto 1")
            orders: List of order dicts with item_name, quantity, notes, item_type
            ticket_type: "kitchen" (food only), "bar" (drinks only), or "all"
            waiter_name: Optional waiter name
            title_prefix: Prepended to the header, e.g. "STORNO" for a
                void ticket correcting a previously sent quantity.

        Returns:
            Formatted ticket text
        """
        # Filter orders by type if specified
        if ticket_type == "kitchen":
            filtered_orders = [o for o in orders if o.get('item_type') == 'food']
            header = "KUHINJA"
        elif ticket_type == "bar":
            filtered_orders = [o for o in orders if o.get('item_type') == 'drink']
            header = "ŠANK"
        else:
            filtered_orders = orders
            header = "PORUDŽBINA"

        if title_prefix:
            header = f"{title_prefix} - {header}"

        if not filtered_orders:
            return ""

        ticket = []
        ticket.append("=" * self.width)
        ticket.append(header.center(self.width))
        ticket.append("=" * self.width)
        ticket.append("")
        ticket.append(f"Sto: {table_display_number(table_name)}".center(self.width))
        ticket.append(f"{datetime.now().strftime('%d.%m.%Y %H:%M:%S')}".center(self.width))
        if waiter_name:
            ticket.append(f"Konobar: {waiter_name}".center(self.width))
        ticket.append("")
        ticket.append("-" * self.width)

        # List items
        for order in filtered_orders:
            qty = order.get('quantity', 1)
            qty_str = f"{int(qty)}x" if qty == int(qty) else f"{qty:.1f}x"
            item_name = order.get('item_name', 'Unknown')

            # Truncate long names
            max_item_len = self.width - len(qty_str) - 1
            if len(item_name) > max_item_len:
                item_name = item_name[:max_item_len - 3] + "..."

            ticket.append(f"{qty_str} {item_name}")

            # Add notes if present
            notes = order.get('notes', '')
            if notes:
                # Indent notes and wrap if needed
                notes_prefix = "   >> "
                max_notes_len = self.width - len(notes_prefix)
                if len(notes) > max_notes_len:
                    notes = notes[:max_notes_len - 3] + "..."
                ticket.append(f"{notes_prefix}{notes}")

        ticket.append("-" * self.width)
        ticket.append(f"Ukupno stavki: {len(filtered_orders)}".center(self.width))
        ticket.append("=" * self.width)

        return "\n".join(ticket)

    def _lr(self, left: str, right: str) -> str:
        """A line with `left` flush-left and `right` flush-right, padded to
        self.width (truncates `left` if there isn't room for both)."""
        space = self.width - len(right)
        if space < 0:
            return (left + right)[:self.width]
        if len(left) > space:
            left = left[:max(space - 1, 0)]
        return left.ljust(space) + right

    def generate_bill_ticket(
        self,
        table_name: str,
        orders: List[Dict],
        waiter_name: str = None,
        title: str = "PREDRAČUN"
    ) -> str:
        """Generate a full-order ticket with prices (all items, food+drink),
        for the cashier/customer to see the current bill - not sent to the
        kitchen/bar, and never marks any order as printed."""
        ticket = []
        ticket.append("=" * self.width)
        ticket.append(title.center(self.width))
        ticket.append("=" * self.width)
        ticket.append("")
        ticket.append(f"Sto: {table_display_number(table_name)}".center(self.width))
        ticket.append(f"{datetime.now().strftime('%d.%m.%Y %H:%M:%S')}".center(self.width))
        if waiter_name:
            ticket.append(f"Konobar: {waiter_name}".center(self.width))
        ticket.append("")
        ticket.append("-" * self.width)

        total = 0.0
        for order in orders:
            qty = order.get('quantity', 1)
            price = order.get('unit_price', 0)
            line_total = order.get('total_price', qty * price)
            total += line_total

            qty_str = f"{int(qty)}" if qty == int(qty) else f"{qty:.1f}"
            item_name = order.get('item_name', 'Unknown')
            if len(item_name) > self.width:
                item_name = item_name[:self.width - 3] + "..."
            ticket.append(item_name)
            ticket.append(self._lr(f"  {qty_str} x {price:.2f}", f"{line_total:.2f}"))

        ticket.append("-" * self.width)
        ticket.append(self._lr("UKUPNO:", f"{total:.2f}"))
        ticket.append("=" * self.width)

        return "\n".join(ticket)

    def generate_kitchen_ticket(
        self,
        table_name: str,
        orders: List[Dict],
        waiter_name: str = None,
        title_prefix: str = ""
    ) -> str:
        """Generate ticket for kitchen (food items only)"""
        return self.generate_ticket(table_name, orders, "kitchen", waiter_name, title_prefix)

    def generate_bar_ticket(
        self,
        table_name: str,
        orders: List[Dict],
        waiter_name: str = None,
        title_prefix: str = ""
    ) -> str:
        """Generate ticket for bar (drink items only)"""
        return self.generate_ticket(table_name, orders, "bar", waiter_name, title_prefix)

    def generate_combined_ticket(
        self,
        table_name: str,
        orders: List[Dict],
        waiter_name: str = None
    ) -> str:
        """
        Generate separate tickets for kitchen and bar combined

        Returns both tickets concatenated with a separator
        """
        kitchen_ticket = self.generate_kitchen_ticket(table_name, orders, waiter_name)
        bar_ticket = self.generate_bar_ticket(table_name, orders, waiter_name)

        # Handle "other" type items - include in a general ticket
        other_orders = [o for o in orders if o.get('item_type') not in ('food', 'drink')]
        other_ticket = ""
        if other_orders:
            other_ticket = self.generate_ticket(table_name, other_orders, "all", waiter_name)

        tickets = []
        if kitchen_ticket:
            tickets.append(kitchen_ticket)
        if bar_ticket:
            tickets.append(bar_ticket)
        if other_ticket and not kitchen_ticket and not bar_ticket:
            # Only include "other" ticket if no kitchen or bar tickets
            tickets.append(other_ticket)

        if not tickets:
            # Fallback: all items together
            return self.generate_ticket(table_name, orders, "all", waiter_name)

        return "\n\n".join(tickets)


class ReportTicketPrinter:
    """Renders a sales-tax summary (generate_daily_report /
    generate_weekly_report / generate_monthly_report / generate_custom_report)
    or a top-sellers list as a fixed-width, printable ticket - the
    ESIR-style "dnevni/periodični pazar" and "artikli prodati u periodu"
    reports, for stores with no PDF/email path, just a till printer."""

    def __init__(self, store_config: dict, width: int = 40):
        self.config = store_config
        self.width = width

    def _lr(self, left: str, right: str) -> str:
        """A line with `left` flush-left and `right` flush-right, padded to
        self.width (truncates `left` if there isn't room for both)."""
        space = self.width - len(right)
        if space < 0:
            return (left + right)[:self.width]
        if len(left) > space:
            left = left[:max(space - 1, 0)]
        return left.ljust(space) + right

    def _wrapped_center(self, text: str) -> List[str]:
        """Word-wraps `text` to self.width and centers each resulting line -
        for free-form messages (e.g. "no sales today"), unlike the labels
        elsewhere in this class that are simply truncated."""
        return [line.center(self.width) for line in textwrap.wrap(text, self.width)]

    def _header(self, title: str) -> List[str]:
        lines = ["=" * self.width, self.config.get('name', '').center(self.width)]
        address = self.config.get('address')
        if address:
            lines.append(address.center(self.width))
        lines.append("=" * self.width)
        lines.append(title.center(self.width))
        lines.append(datetime.now().strftime('%d.%m.%Y %H:%M:%S').center(self.width))
        return lines

    def _internal_section_lines(self, internal: Dict[str, Any]) -> List[str]:
        """Lines for the hidden non-fiscal/loyalty totals (Ctrl+F12 reveal
        on the Reports page) - deliberately never mixed into the fiscal
        summary above, only appended after it, and only when the caller has
        already verified the admin/reveal-permission check (see
        pos_api.py's /api/reports/internal and the print endpoints)."""
        non_fiscal = internal.get('non_fiscal') or {}
        sponsors = internal.get('sponsors') or []
        if not non_fiscal.get('count') and not sponsors:
            return []

        lines = ["-" * self.width, "INTERNO (VAN FISKALNOG IZVEŠTAJA):".center(self.width)]

        if non_fiscal.get('count'):
            lines.append(self._lr("Zatvoreno interno:", f"{non_fiscal.get('total_amount', 0):.2f} RSD"))
            lines.append(f"({non_fiscal['count']} zatvaranja stola bez računa)".center(self.width))
            for it in non_fiscal.get('items', []):
                label = f"  {it['item']} x {it['quantity']:.0f}"
                if len(label) > self.width:
                    label = label[:self.width - 3] + "..."
                lines.append(self._lr(label, f"{it['total']:.2f} RSD"))

        if sponsors:
            if non_fiscal.get('count'):
                lines.append("")
            lines.append("Potrošnja lojaliti kupaca:".center(self.width))
            for s in sponsors:
                lines.append(self._lr(f"  {s['name']}", f"{s['total_value']:.2f} RSD"))
                for it in s.get('items', []):
                    label = f"    {it['item']} x {it['quantity']:.0f}"
                    if len(label) > self.width:
                        label = label[:self.width - 3] + "..."
                    lines.append(self._lr(label, f"{it['total']:.2f} RSD"))

        lines.append(self._lr("UKUPNO INTERNO:", f"{internal.get('grand_total_value', 0):.2f} RSD"))
        return lines

    def generate_sales_report(self, report: dict, title: str, internal: Optional[Dict[str, Any]] = None) -> str:
        """`report` is whatever generate_daily_report/generate_weekly_report/
        generate_monthly_report/generate_custom_report returned. `internal`,
        when given, is generate_internal_report()'s result and gets appended
        as its own clearly-marked section - only pass it once the caller has
        verified the reveal permission (see pos_api.py)."""
        lines = self._header(title)
        period = report.get('period') or report.get('date', '')
        if period:
            lines.append(str(period).center(self.width))
        lines.append("-" * self.width)

        if not report.get('has_sales'):
            lines.append("")
            lines.extend(self._wrapped_center(report.get('message') or 'Nema prodaje za ovaj period'))
            if internal:
                lines.extend(self._internal_section_lines(internal))
            lines.append("=" * self.width)
            return "\n".join(lines)

        summary = report.get('summary', {})
        lines.append(self._lr("Promet:", f"{summary.get('total_revenue', 0):.2f} RSD"))
        lines.append(self._lr("Broj transakcija:", str(summary.get('total_transactions', 0))))
        lines.append(self._lr("Prodato artikala:", str(summary.get('total_items_sold', 0))))
        lines.append(self._lr("Prosečan račun:", f"{summary.get('avg_transaction', 0):.2f} RSD"))
        if 'avg_daily_revenue' in summary:
            lines.append(self._lr("Dana sa prometom:", str(summary.get('days_with_sales', 0))))
            lines.append(self._lr("Prosek po danu:", f"{summary.get('avg_daily_revenue', 0):.2f} RSD"))
        if summary.get('total_refunds'):
            lines.append(self._lr("Povraćaji:", f"-{summary['total_refunds']:.2f} RSD"))
            lines.append(self._lr("Broj povraćaja:", str(summary.get('refund_count', 0))))

        payments = report.get('payments') or {}
        if payments.get('cash') or payments.get('card'):
            lines.append("-" * self.width)
            lines.append("NAČIN PLAĆANJA:".center(self.width))
            if payments.get('cash'):
                lines.append(self._lr("Gotovina:", f"{payments['cash']:.2f} RSD"))
            if payments.get('card'):
                lines.append(self._lr("Kartica:", f"{payments['card']:.2f} RSD"))

        vat_breakdown = report.get('vat_breakdown') or {}
        if vat_breakdown:
            lines.append("-" * self.width)
            lines.append("REKAPITULACIJA PDV:".center(self.width))
            for vat_rate in sorted(vat_breakdown.keys()):
                data = vat_breakdown[vat_rate]
                pct = int(round(vat_rate * 100))
                lines.append(f"{pct}%  osnovica/PDV/ukupno")
                lines.append(self._lr(f"  {data['base']:.2f} / {data['vat']:.2f}", f"{data['total']:.2f}"))

        top_items = report.get('top_items') or []
        if top_items:
            lines.append("-" * self.width)
            lines.append("NAJPRODAVANIJI ARTIKLI:".center(self.width))
            for rank, (name, data) in enumerate(top_items, start=1):
                label = f"{rank}. {name}"
                if len(label) > self.width:
                    label = label[:self.width - 3] + "..."
                lines.append(label)
                lines.append(self._lr(f"   {data['quantity']:.0f} kom", f"{data['revenue']:.2f} RSD"))

        if internal:
            lines.extend(self._internal_section_lines(internal))

        lines.append("=" * self.width)
        return "\n".join(lines)

    def generate_top_sellers_report(self, items: List[dict], days: int) -> str:
        """`items` is whatever ReportService.top_sellers_report() returned:
        a list of {'item', 'quantity_sold', 'revenue', 'transactions'}."""
        lines = self._header("ARTIKLI PRODATI U PERIODU")
        lines.append(f"Poslednjih {days} dana".center(self.width))
        lines.append("-" * self.width)

        if not items:
            lines.append("")
            lines.extend(self._wrapped_center("Nema prodatih artikala za ovaj period"))
            lines.append("=" * self.width)
            return "\n".join(lines)

        for rank, entry in enumerate(items, start=1):
            label = f"{rank}. {entry['item']}"
            if len(label) > self.width:
                label = label[:self.width - 3] + "..."
            lines.append(label)
            lines.append(self._lr(f"   {entry['quantity_sold']:.0f} kom", f"{entry['revenue']:.2f} RSD"))

        lines.append("=" * self.width)
        return "\n".join(lines)