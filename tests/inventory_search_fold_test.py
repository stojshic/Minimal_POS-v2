from pos_db_layer import Database, InventoryRepository, fold_sr_text


def test_fold_sr_text_unifies_cyrillic_and_latin_diacritics():
    assert fold_sr_text("Кока") == "koka"
    assert fold_sr_text("Шећер") == "secer"
    assert fold_sr_text("Šećer") == "secer"
    assert fold_sr_text("secer") == "secer"
    assert fold_sr_text(None) == ""


def test_latin_search_matches_cyrillic_item_name(tmp_path):
    db = Database(str(tmp_path / "test.db"))
    repo = InventoryRepository(db)
    repo.add("Цоца Цола 1.5л", 250.0, 10)

    results = repo.get_by_category(None, "coca")

    assert len(results) == 1
    assert results[0]["item"] == "Цоца Цола 1.5л"


def test_plain_latin_search_matches_diacritic_item_name(tmp_path):
    db = Database(str(tmp_path / "test.db"))
    repo = InventoryRepository(db)
    repo.add("Šećer 1kg", 180.0, 20)

    results = repo.get_by_category(None, "secer")

    assert len(results) == 1
    assert results[0]["item"] == "Šećer 1kg"
