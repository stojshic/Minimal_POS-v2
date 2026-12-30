"""The till loads items in parts; pinned ones must be in the first part."""
import pytest

import pos_api
from pos_db_layer import Database, InventoryRepository, SettingsRepository

WHO = {"user_id": 1}


@pytest.fixture
def ids(tmp_path, monkeypatch):
    db = Database(str(tmp_path / "p.db"))
    inventory, settings = InventoryRepository(db), SettingsRepository(db)
    monkeypatch.setattr(pos_api, "get_services", lambda: {"inventory": inventory, "settings": settings})
    return [inventory.add(name, 10, 1) for name in ("Ananas", "Banana", "Žito")]


def names(**params):
    query = {"q": "", "category_id": None, "page": 1, "per_page": 2, "pinned_first": True, **params}
    return [i["item"] for i in pos_api.list_inventory(**query, token_data=WHO)["items"]]


def test_pinned_come_first_and_the_rest_stays_in_order(ids):
    assert names() == ["Ananas", "Banana"]
    pos_api.set_top_sellers_pinned(pos_api.PinnedItemsUpdate(item_ids=[ids[2]]), WHO)
    assert names() == ["Žito", "Ananas"]
    assert names(pinned_first=False) == ["Ananas", "Banana"]


def test_damaged_pin_setting_is_ignored(ids):
    pos_api.get_services()["settings"].set("top_sellers_pinned_1", "{oops")
    assert names() == ["Ananas", "Banana"]
