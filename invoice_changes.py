"""Changing and deleting a saved incoming invoice (Prijem robe).

Each operation is one transaction. Stock moves by the difference between the
old and the new lines. A selling price is only touched while it is still the
one this invoice set, so correcting an old invoice can't undo a newer price.
The supplier's balance needs nothing: it is summed from the invoices."""
import sqlite3
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple

from pos_db_layer import Database, InventoryRepository

UNDO_SOURCE = "invoice_undo"  # price_history.source of a price put back


class InvoiceNotFoundError(Exception):
    pass


class InvoiceConflictError(Exception):
    """The change can't be saved; the message is meant for the user."""


@dataclass(frozen=True)
class InvoiceLine:
    item_name: str
    price: float
    quantity: float
    barcode: Optional[str] = None
    vat_rate: float = 0.20
    purchase_price: float = 0
    line_id: Optional[int] = None  # invoice_data.id of an already saved line


@dataclass(frozen=True)
class InvoiceHeader:
    number: str
    supplier: str
    date: str
    due_date: str = ""


def _same(a: float, b: float) -> bool:
    return abs(a - b) < 1e-9


class InvoiceChangeService:
    def __init__(self, db: Database):
        self.db = db

    def preview_delete(self, invoice_id: int) -> List[Dict[str, Any]]:
        """What delete() would do to each item; saves nothing."""
        with self.db.get_connection() as conn:
            effects = _Change(conn.cursor(), invoice_id, None).delete()
            conn.rollback()
            return effects

    def delete(self, invoice_id: int, user_id: Optional[int]) -> List[Dict[str, Any]]:
        with self.db.get_connection() as conn:
            return _Change(conn.cursor(), invoice_id, user_id).delete()

    def update(self, invoice_id: int, header: InvoiceHeader, lines: List[InvoiceLine],
               user_id: Optional[int]) -> List[str]:
        """Returns the items whose price was changed on the invoice but not
        in Zalihe, because it has been changed there since."""
        with self.db.get_connection() as conn:
            return _Change(conn.cursor(), invoice_id, user_id).update(header, lines)


class _Change:
    """One change of one invoice, on the caller's transaction."""

    def __init__(self, cursor: sqlite3.Cursor, invoice_id: int, user_id: Optional[int]):
        self.cursor = cursor
        self.invoice_id = invoice_id
        self.user_id = user_id
        cursor.execute("BEGIN IMMEDIATE")  # nobody may sell or edit in between
        header = cursor.execute("SELECT * FROM invoice WHERE id = ?", (invoice_id,)).fetchone()
        if header is None:
            raise InvoiceNotFoundError()
        self.number: str = header["invoice"]
        rows = cursor.execute("SELECT * FROM invoice_data WHERE invoice_id = ? ORDER BY id", (invoice_id,))
        self.old_lines = {row["id"]: dict(row) for row in rows.fetchall()}

    def delete(self) -> List[Dict[str, Any]]:
        received = [(self._item_of(line), line["quantity"]) for line in self.old_lines.values()]
        items = [item for item, _ in received if item]
        before = {item["id"]: item for item in items}
        self._move_stock([(item["id"], -quantity) for item, quantity in received if item],
                         f"Obrisana faktura {self.number}")
        for item_id in before:
            self._restore_price(item_id)
        self.cursor.execute("DELETE FROM invoice_data WHERE invoice_id = ?", (self.invoice_id,))
        self.cursor.execute("DELETE FROM invoice WHERE id = ?", (self.invoice_id,))
        return [self._effect(item) for item in before.values()]

    def update(self, header: InvoiceHeader, lines: List[InvoiceLine]) -> List[str]:
        kept_ids = [line.line_id for line in lines if line.line_id is not None]
        if len(set(kept_ids)) != len(kept_ids) or not set(kept_ids) <= self.old_lines.keys():
            # Saving replaces every line id, so an old open form ends up here.
            raise InvoiceConflictError("Faktura je u međuvremenu izmenjena. Otvorite je ponovo.")
        self._save_header(header)

        moves: List[Tuple[int, float]] = []
        saved: List[Tuple[InvoiceLine, Optional[int]]] = []
        removed = [line for line_id, line in self.old_lines.items() if line_id not in kept_ids]
        removed_items = [(self._item_of(line), line["quantity"]) for line in removed]
        kept_items = {line_id: self._item_of(self.old_lines[line_id]) for line_id in kept_ids}
        still_here = {item["id"] for item in kept_items.values() if item}
        for item, quantity in removed_items:
            if item:
                moves.append((item["id"], -quantity))
                if item["id"] not in still_here:
                    self._restore_price(item["id"])

        price_not_applied: List[str] = []
        for line in lines:
            if line.line_id is None:
                item_id = self._receive_item(line)
                moves.append((item_id, line.quantity))
            else:
                old = self.old_lines[line.line_id]
                item = kept_items[line.line_id]
                # The item was deleted from Zalihe: only the document changes.
                item_id = item["id"] if item else old["item_id"]
                if item:
                    moves.append((item_id, line.quantity - old["quantity"]))
                    if not self._apply_line_edit(item_id, old, line):
                        price_not_applied.append(item["item"])
            saved.append((line, item_id))

        self._move_stock(moves, f"Izmena fakture {self.number}")
        self._replace_lines(saved)
        self.cursor.execute(
            "UPDATE price_history SET reference = ? WHERE source = 'invoice' AND reference = ?",
            (header.number, self.number),
        )
        return price_not_applied

    def _item(self, item_id: int) -> Optional[Dict[str, Any]]:
        row = self.cursor.execute("SELECT * FROM inventory WHERE id = ?", (item_id,)).fetchone()
        return dict(row) if row else None

    def _item_of(self, line: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        """The Zalihe item a saved line was received into, if it still exists."""
        if line["item_id"] is not None:
            return self._item(line["item_id"])
        # Lines from before item_id was stored.
        return self._item_named(line["item"])

    def _item_named(self, name: str) -> Optional[Dict[str, Any]]:
        wanted = name.strip().lower()
        for row in self.cursor.execute("SELECT id, item FROM inventory").fetchall():
            if row["item"].strip().lower() == wanted:
                return self._item(row["id"])
        return None

    def _effect(self, before: Dict[str, Any]) -> Dict[str, Any]:
        after = self._item(before["id"]) or before
        return {
            "item": before["item"],
            "quantity_before": before["quantity"], "quantity_after": after["quantity"],
            "price_before": before["price"], "price_after": after["price"],
        }

    def _save_header(self, header: InvoiceHeader) -> None:
        try:
            self.cursor.execute(
                "UPDATE invoice SET invoice = ?, supplier = ?, date = ?, due_date = ? WHERE id = ?",
                (header.number, header.supplier, header.date, header.due_date, self.invoice_id),
            )
        except sqlite3.IntegrityError as error:
            raise InvoiceConflictError(f"Faktura {header.number} već postoji") from error

    def _replace_lines(self, saved: List[Tuple[InvoiceLine, Optional[int]]]) -> None:
        self.cursor.execute("DELETE FROM invoice_data WHERE invoice_id = ?", (self.invoice_id,))
        self.cursor.executemany(
            """INSERT INTO invoice_data
               (invoice_id, item, price, quantity, total, item_id, purchase_price, vat_rate)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            [(self.invoice_id, line.item_name, line.price, line.quantity, line.price * line.quantity,
              item_id, line.purchase_price, line.vat_rate) for line, item_id in saved],
        )

    def _receive_item(self, line: InvoiceLine) -> int:
        """Item for a line added to the invoice, created if it is new. The
        caller moves the stock."""
        item = self._item_named(line.item_name)
        if item:
            self._set_price(item["id"], line.price, "invoice")
            self.cursor.execute("UPDATE inventory SET vat_rate = ? WHERE id = ?", (line.vat_rate, item["id"]))
            return item["id"]
        try:
            self.cursor.execute(
                "INSERT INTO inventory (item, barcode, price, quantity, vat_rate, category_id) VALUES (?, ?, ?, 0, ?, 1)",
                (line.item_name, line.barcode or None, line.price, line.vat_rate),
            )
        except sqlite3.IntegrityError as error:
            raise InvoiceConflictError(f"Barkod {line.barcode} već ima drugi artikal") from error
        return self.cursor.lastrowid

    def _apply_line_edit(self, item_id: int, old: Dict[str, Any], line: InvoiceLine) -> bool:
        """Carries a price or VAT correction over to Zalihe. False if the
        price there is no longer the one from this line, so it was left."""
        item = self._item(item_id)
        if not _same(line.vat_rate, old["vat_rate"]) and _same(item["vat_rate"], old["vat_rate"]):
            self.cursor.execute("UPDATE inventory SET vat_rate = ? WHERE id = ?", (line.vat_rate, item_id))
        if _same(line.price, old["price"]) or _same(line.price, item["price"]):
            return True
        if not _same(item["price"], old["price"]):
            return False
        self._set_price(item_id, line.price, "invoice")
        return True

    def _set_price(self, item_id: int, price: float, source: str) -> None:
        InventoryRepository._begin_price_change(self.cursor, item_id, price, source, self.user_id, self.number)
        self.cursor.execute(
            "UPDATE inventory SET price = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?", (price, item_id)
        )

    def _restore_price(self, item_id: int) -> None:
        """Puts back the price from before this invoice, if this invoice was
        the last to change it. Changes from before price_history existed
        aren't known, so those prices stay."""
        history = self.cursor.execute(
            "SELECT * FROM price_history WHERE item_id = ? ORDER BY id DESC", (item_id,)
        ).fetchall()
        if not history or not _same(history[0]["new_price"], self._item(item_id)["price"]):
            return
        original = None
        for change in history:
            if change["source"] != "invoice" or change["reference"] != self.number:
                break
            original = change["old_price"]
        if original is not None:
            self._set_price(item_id, original, UNDO_SOURCE)

    def _move_stock(self, moves: List[Tuple[int, float]], note: str) -> None:
        """Applies the net change per item, with an audit row for each."""
        net: Dict[int, float] = {}
        for item_id, quantity in moves:
            net[item_id] = net.get(item_id, 0) + quantity
        for item_id, change in net.items():
            if _same(change, 0):
                continue
            item = self._item(item_id)
            after = round(item["quantity"] + change, 6)
            self.cursor.execute(
                "UPDATE inventory SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?", (after, item_id)
            )
            self.cursor.execute(
                """INSERT INTO stock_adjustments
                   (item_id, item_name, adjustment_type, quantity_before, quantity_change,
                    quantity_after, reason_code, notes, adjusted_by)
                   VALUES (?, ?, ?, ?, ?, ?, 'correction', ?, ?)""",
                (item_id, item["item"], "increase" if change > 0 else "decrease", item["quantity"],
                 change, after, note, self.user_id),
            )
