"""Changing and deleting a received invoice: stock, prices and the document."""
import pytest
from fastapi import HTTPException

import pos_api
from invoice_changes import (
    InvoiceChangeService, InvoiceConflictError, InvoiceHeader, InvoiceLine, InvoiceNotFoundError,
)
from pos_business_logic import InvoiceItem, POSService
from pos_db_layer import Database, InventoryRepository, InvoiceRepository, StockAdjustmentRepository


class Shop:
    def __init__(self, path):
        self.db = Database(path)
        self.inventory = InventoryRepository(self.db)
        self.invoices = InvoiceRepository(self.db)
        self.pos = POSService(self.inventory, None, self.invoices)
        self.changes = InvoiceChangeService(self.db)

    def receive(self, number, *items):
        ok, message, invoice_id = self.pos.create_invoice_from_items(
            number, [InvoiceItem(name, price, qty, purchase_price=50) for name, price, qty in items],
            "Dobavljač", "01.12.2026", user_id=1)
        assert ok, message
        return invoice_id

    def lines(self, invoice_id):
        return self.invoices.get_invoice_details(invoice_id)["items"]

    def edit(self, invoice_id, lines, number="F-1"):
        return self.changes.update(invoice_id, InvoiceHeader(number, "Drugi", "02.12.2026", ""), lines, 1)

    def item(self, name):
        return next(i for i in self.inventory.get_all() if i["item"] == name)

    def state(self, name):
        item = self.item(name)
        return item["quantity"], item["price"]


def saved(line, **changes):
    fields = {"item_name": line["item"], "price": line["price"], "quantity": line["quantity"],
              "vat_rate": line["vat_rate"], "purchase_price": line["purchase_price"], "line_id": line["id"]}
    return InvoiceLine(**{**fields, **changes})


@pytest.fixture
def shop(tmp_path):
    shop = Shop(str(tmp_path / "i.db"))
    shop.inventory.add("Kafa", 250, 5)
    shop.inventory.add("Pivo", 100, 0)
    return shop


def test_delete_undoes_stock_and_price_as_previewed(shop):
    invoice = shop.receive("F-1", ("Kafa", 130, 24), ("Pivo", 100, 10), ("Novo", 80, 3))
    shop.inventory.update_quantity(shop.item("Pivo")["id"], -4)
    preview = shop.changes.preview_delete(invoice)
    assert shop.state("Kafa") == (29, 130) and shop.invoices.get_invoice_details(invoice)
    assert shop.changes.delete(invoice, 1) == preview
    assert [shop.state(n) for n in ("Kafa", "Pivo", "Novo")] == [(5, 250), (-4, 100), (0, 80)]
    assert shop.invoices.get_invoice_details(invoice) is None
    assert shop.invoices.get_invoices_for_supplier("Dobavljač") == []
    history = shop.inventory.get_price_history(shop.item("Kafa")["id"])
    assert (history[0]["source"], history[0]["new_price"], history[0]["changed_by"]) == ("invoice_undo", 250, 1)
    [audit] = StockAdjustmentRepository(shop.db).get_adjustments_by_item(shop.item("Kafa")["id"])
    assert (audit["quantity_change"], audit["notes"]) == (-24, "Obrisana faktura F-1")


def test_delete_leaves_a_newer_price(shop):
    invoice = shop.receive("F-1", ("Kafa", 130, 1))
    shop.inventory.update_price(shop.item("Kafa")["id"], 270)
    shop.changes.delete(invoice, 1)
    assert shop.state("Kafa") == (5, 270)


def test_number_can_be_reused_after_delete(shop):
    shop.changes.delete(shop.receive("F-1", ("Kafa", 130, 1)), 1)
    shop.changes.delete(shop.receive("F-1", ("Kafa", 250, 1)), 1)
    assert shop.state("Kafa") == (5, 250)


def test_edit_moves_stock_by_the_difference(shop):
    invoice = shop.receive("F-1", ("Kafa", 250, 24), ("Pivo", 100, 10))
    shop.inventory.update_quantity(shop.item("Kafa")["id"], -2)
    kafa, _pivo = shop.lines(invoice)
    kept = shop.edit(invoice, [saved(kafa, quantity=20, purchase_price=60), InvoiceLine("Novo", 90, 7)], number="F-2")
    assert kept == []
    assert [shop.state(n) for n in ("Kafa", "Pivo", "Novo")] == [(23, 250), (0, 100), (7, 90)]
    details = shop.invoices.get_invoice_details(invoice)
    assert [details["header"][k] for k in ("invoice", "supplier", "date")] == ["F-2", "Drugi", "02.12.2026"]
    assert [(i["item"], i["quantity"], i["total"], i["purchase_price"]) for i in details["items"]] == [
        ("Kafa", 20, 5000, 60), ("Novo", 7, 630, 0)]


def test_edit_price_reaches_stock_unless_changed_since(shop):
    invoice = shop.receive("F-1", ("Kafa", 130, 1))
    assert shop.edit(invoice, [saved(shop.lines(invoice)[0], price=260)], number="F-9") == []
    assert shop.state("Kafa") == (6, 260)
    shop.inventory.update_price(shop.item("Kafa")["id"], 300)
    assert shop.edit(invoice, [saved(shop.lines(invoice)[0], quantity=2)]) == []
    assert shop.edit(invoice, [saved(shop.lines(invoice)[0], price=200)]) == ["Kafa"]
    assert shop.state("Kafa") == (7, 300)


def test_delete_after_edit_and_new_number_returns_the_first_price(shop):
    invoice = shop.receive("F-1", ("Kafa", 130, 1))
    shop.edit(invoice, [saved(shop.lines(invoice)[0], price=140)], number="F-9")
    shop.changes.delete(invoice, 1)
    assert shop.state("Kafa") == (5, 250)


def test_removing_one_of_two_lines_of_an_item(shop):
    invoice = shop.receive("F-1", ("Kafa", 130, 1), ("Kafa", 130, 2))
    shop.edit(invoice, [saved(shop.lines(invoice)[0])])
    assert shop.state("Kafa") == (6, 130)


def test_item_deleted_meanwhile_is_not_recreated(shop):
    invoice = shop.receive("F-1", ("Kafa", 250, 1), ("Pivo", 100, 1))
    shop.inventory.delete_item(shop.item("Pivo")["id"])
    shop.edit(invoice, [saved(line, quantity=3) for line in shop.lines(invoice)])
    assert [i["item"] for i in shop.inventory.get_all()] == ["Kafa"]
    assert [i["quantity"] for i in shop.lines(invoice)] == [3, 3]
    assert [e["item"] for e in shop.changes.delete(invoice, 1)] == ["Kafa"]


def test_refused_changes_save_nothing(shop):
    invoice = shop.receive("F-1", ("Kafa", 130, 1))
    shop.receive("F-2", ("Pivo", 100, 1))
    old = shop.lines(invoice)[0]
    with pytest.raises(InvoiceConflictError, match="F-2 već postoji"):
        shop.edit(invoice, [saved(old, quantity=9)], number="F-2")
    shop.inventory.add("Sok", 100, 0, barcode="860")
    with pytest.raises(InvoiceConflictError, match="860"):
        shop.edit(invoice, [saved(old, quantity=9), InvoiceLine("Drugi sok", 1, 1, barcode="860")])
    assert shop.state("Kafa") == (6, 130) and shop.lines(invoice) == [old]
    shop.edit(invoice, [saved(old, quantity=2)])
    with pytest.raises(InvoiceConflictError, match="Otvorite je ponovo"):
        shop.edit(invoice, [saved(old, quantity=9)])
    with pytest.raises(InvoiceNotFoundError):
        shop.changes.delete(999, 1)
    assert shop.state("Kafa") == (7, 130)


def test_api(shop, monkeypatch):
    monkeypatch.setattr(pos_api, "get_services", lambda: {"invoice_changes": shop.changes})
    invoice = shop.receive("F-1", ("Kafa", 130, 1))
    line = {"item_name": "Kafa", "price": 130, "quantity": 4, "line_id": shop.lines(invoice)[0]["id"], "purchase_price": 50}
    body = {"invoice_number": " F-1 ", "supplier": "Dobavljač", "date": "01.12.2026", "items": [line]}
    admin = {"role": "admin", "user_id": 1}
    assert pos_api.update_invoice(invoice, pos_api.UpdateInvoice(**body), admin)["price_not_applied"] == []
    assert shop.state("Kafa") == (9, 130)
    for bad, code in ((body, 409), ({**body, "items": []}, 400), ({**body, "supplier": ""}, 400)):
        with pytest.raises(HTTPException) as error:
            pos_api.update_invoice(invoice, pos_api.UpdateInvoice(**bad), admin)
        assert error.value.status_code == code
    assert pos_api.preview_delete_invoice(invoice, admin) == pos_api.delete_invoice(invoice, admin)
    with pytest.raises(HTTPException) as error:
        pos_api.delete_invoice(invoice, admin)
    assert error.value.status_code == 404


def test_receiving_finds_the_exact_name_among_similar_ones(shop):
    shop.inventory.add('"Kafa" domaća', 90, 0)
    shop.receive("F-1", ("Kafa", 250, 2))
    assert len(shop.inventory.get_all()) == 3 and shop.state("Kafa") == (7, 250)
