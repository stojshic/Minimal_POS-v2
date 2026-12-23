"""Category changes must survive a restart (= opening the database again),
instead of the default categories coming back."""
import pytest

import pos_db_layer
from pos_business_logic import CategoryService
from pos_db_layer import CategoryRepository, Database, InventoryRepository


@pytest.fixture(params=["restaurant", "shop"])
def store_type(request, monkeypatch):
    monkeypatch.setitem(pos_db_layer.STORE_CONFIG, "store_type", request.param)
    return request.param


@pytest.fixture
def start(tmp_path):
    """Each call is one program start on the same database."""
    def _start():
        db = Database(str(tmp_path / "test.db"))
        return CategoryService(CategoryRepository(db), InventoryRepository(db))
    return _start


def _names(service):
    return {c["name"]: c for c in service.get_all_categories(include_inactive=True)}


def _default(store_type):
    return "Voda" if store_type == "restaurant" else "Hemija"


def test_fresh_database_gets_defaults_once(store_type, start):
    first = _names(start())
    assert _default(store_type) in first
    assert first["Bez kategorije"]["id"] == 1
    assert _names(start()) == first


def test_deleted_default_stays_deleted(store_type, start):
    name = _default(store_type)
    service = start()
    assert service.delete_category(_names(service)[name]["id"])[0]
    assert name not in _names(start())
    assert name not in _names(start())


def test_deleting_everything_stays_deleted(store_type, start):
    service = start()
    for cat in _names(service).values():
        if cat["id"] != 1:
            assert service.delete_category(cat["id"])[0]
    assert list(_names(start())) == ["Bez kategorije"]


def test_renamed_default_does_not_come_back(store_type, start):
    name = _default(store_type)
    service = start()
    cat = _names(service)[name]
    assert service.update_category(cat["id"], "Moja", 5, "X", "drink")[0]
    after = _names(start())
    assert name not in after
    assert (after["Moja"]["id"], after["Moja"]["display_order"], after["Moja"]["icon"]) == (cat["id"], 5, "X")


def test_cleared_menu_group_stays_cleared(monkeypatch, start):
    monkeypatch.setitem(pos_db_layer.STORE_CONFIG, "store_type", "restaurant")
    service = start()
    cat = _names(service)["Voda"]
    assert service.update_category(cat["id"], "Voda", 23, "", None)[0]
    assert _names(start())["Voda"]["menu_group"] is None


def test_renamed_uncategorized_is_not_duplicated(store_type, start):
    CategoryRepository(start().categories.db).update(1, "Razno", 0, "")
    after = _names(start())
    assert after["Razno"]["id"] == 1 and "Bez kategorije" not in after


def test_added_category_and_items_survive(store_type, start):
    service = start()
    ok, _, cat_id = service.create_category("Dezerti", 30, "X", None)
    assert ok
    inventory = InventoryRepository(service.categories.db)
    item_id = inventory.add(item="Torta", price=300, quantity=5, vat_rate=0.2, category_id=cat_id)
    service = start()
    assert _names(service)["Dezerti"]["id"] == cat_id
    assert _names(service)["Dezerti"]["item_count"] == 1
    assert _names(service)["Bez kategorije"]["item_count"] == 0
    service.delete_category(cat_id)
    service = start()
    assert "Dezerti" not in _names(service)
    assert inventory.get_by_id(item_id)["category_id"] == 1


def test_existing_install_without_marker_is_not_reseeded(store_type, start):
    """First start after updating from a version that reseeded every time."""
    service = start()
    name = _default(store_type)
    with service.categories.db.get_connection() as conn:
        conn.execute("DELETE FROM settings WHERE key LIKE 'categories_seeded%'")
        conn.execute("DELETE FROM categories WHERE name = ?", (name,))
    assert name not in _names(start())


def test_shop_that_becomes_a_restaurant_gets_menu_categories(monkeypatch, start):
    monkeypatch.setitem(pos_db_layer.STORE_CONFIG, "store_type", "shop")
    start()
    monkeypatch.setitem(pos_db_layer.STORE_CONFIG, "store_type", "restaurant")
    names = _names(start())
    assert names["Voda"]["menu_group"] == "drink" and "Hemija" in names
