from receipt_printer import table_display_number


def test_strips_leading_latin_sto():
    assert table_display_number("Sto 1") == "1"
    assert table_display_number("sto 11") == "11"


def test_strips_leading_cyrillic_sto():
    assert table_display_number("Сто 16") == "16"
    assert table_display_number("СТО 16") == "16"


def test_leaves_bare_number_unchanged():
    assert table_display_number("16") == "16"


def test_leaves_unrelated_name_unchanged():
    assert table_display_number("Terasa") == "Terasa"


def test_bare_sto_word_falls_back_to_original():
    assert table_display_number("Sto") == "Sto"
