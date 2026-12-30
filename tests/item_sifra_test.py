"""Šifra: the item code a seller picks, unique and searchable."""
import sqlite3
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

import pos_api
from pos_db_layer import Database, InventoryRepository, SifraTakenError

ADMIN = {"user_id": 1, "role": "admin"}


@pytest.fixture
def repo(tmp_path):
    return InventoryRepository(Database(str(tmp_path / "s.db")))


def test_found_whatever_the_zeros_case_or_script(repo):
    number, word = repo.add("Hleb", 50, 1, sifra=" 00042 "), repo.add("Mleko", 50, 1, sifra="Š1")
    assert repo.get_by_id(number)["sifra"] == "00042"
    assert repo.get_by_sifra("42")["id"] == repo.get_by_sifra("00042")["id"] == number
    assert repo.get_by_sifra("ш1")["id"] == word
    assert repo.get_by_sifra("4") is None and repo.get_by_sifra(" ") is None


def test_two_items_cannot_share_one(repo):
    first, second = repo.add("Hleb", 50, 1, sifra="7"), repo.add("Mleko", 50, 1)
    with pytest.raises(SifraTakenError):
        repo.add("Sir", 50, 1, sifra="007")
    with pytest.raises(SifraTakenError):
        repo.update_item(second, "Mleko", None, 50, 1, 0.2, sifra="7")
    assert len(repo.get_all()) == 2
    repo.update_item(first, "Hleb", None, 50, 1, 0.2, sifra="7")  # its own is fine
    repo.add("Jaja", 50, 1), repo.add("So", 50, 1, sifra="")  # none at all is too


def test_edit_keeps_changes_or_removes_it(repo):
    item = repo.add("Hleb", 50, 1, sifra="7")
    for given, stored in ((None, "7"), ("8", "8"), ("", None)):
        repo.update_item(item, "Hleb", None, 50, 1, 0.2, sifra=given)
        assert repo.get_by_id(item)["sifra"] == stored


def test_search_shows_it_before_barcodes_with_the_same_digits(repo):
    repo.add("Ananas", 50, 1, barcode="8600042000")
    repo.add("Zejtin", 50, 1, sifra="0042")
    assert [i["item"] for i in repo.search("42")] == ["Zejtin", "Ananas"]


def test_old_database_gets_the_column(tmp_path):
    path = str(tmp_path / "old.db")
    InventoryRepository(Database(path)).add("Hleb", 50, 1)
    with sqlite3.connect(path) as conn:
        conn.execute("ALTER TABLE inventory DROP COLUMN sifra")
    repo = InventoryRepository(Database(path))
    assert repo.get_all()[0]["sifra"] is None and repo.get_all()[0]["item"] == "Hleb"


def test_api(repo, monkeypatch):
    licence = SimpleNamespace(has_feature=lambda name: True)
    monkeypatch.setattr(pos_api, "get_services", lambda: {"inventory": repo, "license": licence})
    new = pos_api.AddInventoryItem(name="Hleb", price=50, quantity=1, sifra="7")
    item = pos_api.add_inventory_item(new, ADMIN)
    assert pos_api.get_inventory_by_sifra("7", ADMIN)["id"] == item["id"]
    with pytest.raises(HTTPException) as taken:
        pos_api.add_inventory_item(new, ADMIN)
    assert taken.value.status_code == 409 and "Hleb" in taken.value.detail
    pos_api.update_inventory_item(item["id"], pos_api.UpdateInventoryItem(price=60), ADMIN)
    assert repo.get_by_id(item["id"])["sifra"] == "7"
    with pytest.raises(HTTPException) as missing:
        pos_api.get_inventory_by_sifra("8", ADMIN)
    assert missing.value.status_code == 404
