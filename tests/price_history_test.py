"""Price history, and an old open edit form not undoing a newer price."""
import pytest
from fastapi import HTTPException

import pos_api
from pos_business_logic import InvoiceItem, POSService
from pos_db_layer import Database, InventoryRepository, InvoiceRepository, PriceConflictError


@pytest.fixture
def db(tmp_path):
    return Database(str(tmp_path / "p.db"))


@pytest.fixture
def inventory(db):
    return InventoryRepository(db)


def edit(inventory, item_id, price, expected, name="Kafa"):
    return inventory.update_item(item_id, name, None, price, 5, 0.2, expected_price=expected, changed_by=1)


def changes(inventory, item_id):
    return [(c["old_price"], c["new_price"], c["source"]) for c in inventory.get_price_history(item_id)]


def test_each_change_is_recorded_with_its_user(inventory):
    item_id = inventory.add("Kafa", 100, 5)
    edit(inventory, item_id, 120, 100)
    inventory.update_price(item_id, 130, changed_by=1)
    assert changes(inventory, item_id) == [(120, 130, "edit"), (100, 120, "edit")]
    assert inventory.get_price_history(item_id)[0]["changed_by_name"]


def test_unchanged_price_is_not_recorded(inventory):
    item_id = inventory.add("Kafa", 100, 5)
    edit(inventory, item_id, 100, 100, name="Kafa velika")
    inventory.update(item_id, 100, 10)
    inventory.update_quantity(item_id, -1)
    assert changes(inventory, item_id) == []


def test_old_form_keeps_the_newer_price_when_only_the_name_changed(inventory):
    item_id = inventory.add("Kafa", 100, 5)
    inventory.update_price(item_id, 150)
    edit(inventory, item_id, 100, 100, name="Kafa velika")
    item = inventory.get_by_id(item_id)
    assert (item["item"], item["price"]) == ("Kafa velika", 150)


def test_two_different_new_prices_conflict_and_save_nothing(inventory):
    item_id = inventory.add("Kafa", 100, 5)
    inventory.update_price(item_id, 150)
    with pytest.raises(PriceConflictError):
        edit(inventory, item_id, 120, 100, name="Kafa velika")
    item = inventory.get_by_id(item_id)
    assert (item["item"], item["price"]) == ("Kafa", 150)
    assert len(changes(inventory, item_id)) == 1


def test_invoice_change_names_the_invoice(db, inventory):
    item_id = inventory.add("Kafa", 100, 5)
    pos = POSService(inventory, None, InvoiceRepository(db))
    ok, message, _ = pos.create_invoice_from_items("F-1", [InvoiceItem("Kafa", 140, 2)], user_id=1)
    assert ok, message
    [change] = inventory.get_price_history(item_id)
    assert (change["source"], change["reference"], change["changed_by"]) == ("invoice", "F-1", 1)


def test_api_conflict_and_client_without_expected_price(inventory, monkeypatch):
    class Licence:
        def has_feature(self, _name):
            return True

    monkeypatch.setattr(pos_api, "get_services", lambda: {"inventory": inventory, "license": Licence()})
    admin = {"role": "admin", "user_id": 1}

    def put(**fields):
        return pos_api.update_inventory_item(item_id, pos_api.UpdateInventoryItem(**fields), admin)

    item_id = inventory.add("Kafa", 100, 5)
    assert put(price=150, expected_price=100)["price"] == 150
    with pytest.raises(HTTPException) as error:
        put(price=120, expected_price=100)
    assert error.value.status_code == 409 and "150.00" in error.value.detail
    assert put(name="Kafa velika")["price"] == 150
    assert put(price=160)["price"] == 160
