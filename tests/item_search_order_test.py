"""Item search: name starts with the text, then a later word, then inside a word."""
import pytest

from pos_db_layer import Database, InventoryRepository


@pytest.fixture
def inventory(tmp_path):
    repo = InventoryRepository(Database(str(tmp_path / "s.db")))
    for name in ("Mococa", "Kafa Mococa", "Aperitiv Coca", "Rum-Coca", "Coca-Cola 1.5l", "Coca-Cola 0.25",
                 "\"Coca\" domaća", "Bela Čokolada", "Чоколада", "Kapućino čokolada", "Eurokokos"):
        repo.add(name, 100, 1)
    repo.add("Sok", 100, 1, barcode="860coca")
    return repo


def names(items):
    return [i["item"] for i in items]


def test_first_word_then_other_words_then_inside_then_barcode(inventory):
    expected = ['"Coca" domaća', "Coca-Cola 0.25", "Coca-Cola 1.5l", "Aperitiv Coca", "Rum-Coca",
                "Kafa Mococa", "Mococa", "Sok"]
    assert names(inventory.search("coca")) == expected
    assert names(inventory.get_by_category(None, "COCA")) == expected
    assert names(inventory.get_by_category(1, "coca")) == expected


def test_either_script_and_no_diacritics(inventory):
    assert names(inventory.search("cok")) == ["Чоколада", "Bela Čokolada", "Kapućino čokolada"]
    assert names(inventory.search("чок")) == names(inventory.search("čok")) == names(inventory.search("cok"))


def test_several_words(inventory):
    assert names(inventory.search("coca 1.5")) == ["Coca-Cola 1.5l"]
    assert names(inventory.search("cola 0")) == ["Coca-Cola 0.25"]


def test_no_search_stays_alphabetical(inventory):
    assert names(inventory.search("")) == [
        '"Coca" domaća', "Aperitiv Coca", "Bela Čokolada", "Coca-Cola 0.25", "Coca-Cola 1.5l", "Чоколада",
        "Eurokokos", "Kafa Mococa", "Kapućino čokolada", "Mococa", "Rum-Coca", "Sok"]


def test_serbian_letters_follow_their_plain_letter(tmp_path):
    repo = InventoryRepository(Database(str(tmp_path / "s.db")))
    ordered = ["Cvekla", "Čaj", "Ćevapi", "Dunja", "Đuveč", "Sok", "šećer", "Шлаг", "Tuborg", "Zova", "Žito"]
    for name in reversed(ordered):
        repo.add(name, 100, 1)
    assert names(repo.search("")) == names(repo.get_by_category(None)) == ordered


def test_list_without_page_size_returns_every_item(tmp_path, monkeypatch):
    import pos_api
    repo = InventoryRepository(Database(str(tmp_path / "s.db")))
    for i in range(245):
        repo.add(f"Artikal {i:03}", 100, 1)
    repo.add("Žito", 100, 1)
    monkeypatch.setattr(pos_api, "get_services", lambda: {"inventory": repo})
    everything = pos_api.list_inventory(q="", category_id=None, page=1, per_page=None, pinned_first=False, token_data={})
    assert len(everything["items"]) == 246 and everything["pages"] == 1
    assert everything["items"][-1]["item"] == "Žito"
    assert len(pos_api.list_inventory(q="", category_id=None, page=5, per_page=50, pinned_first=False, token_data={})["items"]) == 46


def test_customers_and_suppliers_follow_the_same_order(tmp_path):
    from pos_db_layer import CustomerRepository, SupplierRepository
    db = Database(str(tmp_path / "s.db"))
    ordered = ["Cvet", "Čačak", "Dunav", "Đerdap", "šumar", "Tisa", "Žitko"]
    for repo in (CustomerRepository(db), SupplierRepository(db)):
        for name in reversed(ordered):
            repo.create(name=name)
        assert [p["name"] for p in repo.get_all()] == ordered
        assert [p["name"] for p in repo.search("a")] == [n for n in ordered if "a" in n]
