"""The printed Kalkulacija against a real paper one (Br. 108, 02.12.2026)."""
import pytest

import pdf_kalkulacija as kalk

# name, oznaka, quantity, nabavna vrednost, prodajna cena -> as printed on
# paper: nabavna cena, razlika u ceni, iznos PDV, prodajna vrednost
PAPER = [
    ("VAGO KLEMA 2P/2P CMK-422", 4371, 30, 663.39, 50, "22.11 586.61 250.00 1500.00"),
    ("FENJER LED DEKOR.4851-6093", 4326, 12, 1469.58, 250, "122.47 1030.42 500.00 3000.00"),
    ("VAGO KLEMA 5P CMK-635", 3944, 40, 931.58, 50, "23.29 735.09 333.33 2000.00"),
    ("VAGO LUSTER KLEMA 3P 1.5CMK823", 4332, 40, 271.18, 15, "6.78 228.82 100.00 600.00"),
    ("KONVEK.GREJALICA FK-Y111W/20", 4399, 3, 8004.55, 4700, "2668.18 3745.45 2350.00 14100.00"),
    ("REŠO ELEKTR.1 HOME HG-R03SS", 28, 2, 2794.16, 2520, "1397.08 1405.84 840.00 5040.00"),
    ("KABAL ZA ZVUČNIKE KLS-1.5T", 2781, 100, 3507.00, 65, "35.07 1909.67 1083.33 6500.00"),
    ("LED MINI E-14 2.5W 6500K LMS02", 2682, 10, 756.21, 140, "75.62 410.46 233.33 1400.00"),
    ("LED MINI E-14 2.5W 3000 LMS02", 3888, 6, 453.73, 140, "75.62 246.27 140.00 840.00"),
    ("RADIO", 724, 1, 1272.14, 1680, "1272.14 127.86 280.00 1680.00"),
    ("PRODUŽNI 3X1.5 10M ORANŽ NV2", 2558, 6, 6398.03, 1890, "1066.34 3051.97 1890.00 11340.00"),
    ("RAZVODNIK 2XŠUKO NV22/WH-P", 4272, 5, 740.88, 270, "148.18 384.12 225.00 1350.00"),
    ("GREJALICA PTC2000W", 4472, 3, 5979.05, 3450, "1993.02 2645.95 1725.00 10350.00"),
    ("GREJALICA PTC2006T", 4402, 3, 4801.72, 2850, "1600.57 2323.28 1425.00 8550.00"),
    ("GREJALICA PTC-IF30R PROSTO", 2354, 5, 16448.76, 5950, "3289.75 8342.91 4958.33 29750.00"),
    ("DIGITALNI MULTIMETAR SMA92", 3673, 2, 3453.16, 3110, "1726.58 1730.17 1036.67 6220.00"),
    ("KABAL TELEFONSKI 10M T5-10", 2091, 5, 643.23, 240, "128.65 356.77 200.00 1200.00"),
    ("PRESA+FIGARO SC5702G VOX", 4314, 2, 2572.44, 2390, "1286.22 1410.89 796.67 4780.00"),
    ("PASTA ZA LEMLJENJE 10GR", 3827, 10, 1096.69, 200, "109.67 569.98 333.33 2000.00"),
    ("LEMILICA ŠTAPNA 40W ZD-33", 2855, 2, 839.37, 750, "419.69 410.63 250.00 1500.00"),
    ("MOTALICA 10M ZP-4S-10M", 3435, 2, 3416.65, 2990, "1708.33 1566.68 996.67 5980.00"),
]
HEADER = {"id": 108, "invoice": "F25982/2026-31", "date": "2026-12-02", "supplier": "ELEMENTA DOO SUBOTICA"}


def _items():
    return [
        {"item": name, "item_id": code, "quantity": qty, "purchase_price": nv / qty, "price": price, "vat_rate": 0.2}
        for name, code, qty, nv, price, _ in PAPER
    ]


@pytest.mark.parametrize("item,paper", list(zip(_items(), PAPER)), ids=[p[0] for p in PAPER])
def test_every_row_matches_paper(item, paper):
    row = kalk._row_calc(item)
    printed = [float(kalk._fmt_plain(row[k])) for k in ("nc", "razlika", "iznos_pdv", "pv")]
    assert printed == [float(x) for x in paper[5].split()]


def test_totals_match_paper():
    rows = [kalk._row_calc(i) for i in _items()]
    total = {k: sum(r[k] for r in rows) for k in ("fakturna", "predhodni_pdv", "nv", "razlika", "iznos_pdv", "pv")}
    paper = {"fakturna": 79816.20, "predhodni_pdv": 13302.72, "nv": 66513.50,
             "razlika": 33219.84, "iznos_pdv": 19946.66, "pv": 119680.00}
    # paper adds up per-row rounded amounts, hence up to 2 para of difference
    assert total == pytest.approx(paper, abs=0.021)


def test_paper_fits_one_page_and_hard_cases_render():
    assert kalk.generate_kalkulacija(HEADER, _items()).count(b"/Type /Page\n") == 1
    nasty = {**_items()[0], "item": "A & B <x> " + "PREDUGACAK" * 12, "quantity": 12345, "price": 98765.43}
    assert kalk.generate_kalkulacija({"id": 1, "supplier": "X & Y <doo>"}, [nasty] * 90).startswith(b"%PDF")
    assert kalk.generate_kalkulacija({"id": 1}, []).startswith(b"%PDF")
