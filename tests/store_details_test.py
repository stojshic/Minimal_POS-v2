"""Everything printed carries the store data saved in Podesavanja."""
import pdf_customer_card
import pdf_kalkulacija
import pdf_supplier_card
from store_settings import store_details

SAVED = {"store_name": "UR Rajsko & Ostrvo", "store_address": "Vračev Gaj", "store_mb": ""}


EMPTY_LEDGER = {"rows": [], "opening_balance": 0, "closing_balance": 0, "total_duguje": 0, "total_potrazuje": 0}


class Settings:
    def get(self, key, default=None):
        return SAVED.get(key, default)


def test_saved_values_are_used_and_missing_ones_are_blank():
    details = store_details(Settings())
    assert (details["name"], details["address"]) == ("UR Rajsko & Ostrvo", "Vračev Gaj")
    assert (details["mb"], details["pib"]) == ("", "")
    assert store_details(None)["name"] == ""


def test_pdfs_print_the_given_store(monkeypatch):
    for module, call in (
        (pdf_kalkulacija, lambda s: pdf_kalkulacija.generate_kalkulacija({"id": 1}, [], s)),
        (pdf_customer_card, lambda s: pdf_customer_card.generate_customer_card(
            {"name": "K"}, EMPTY_LEDGER, store=s)),
        (pdf_supplier_card, lambda s: pdf_supplier_card.generate_supplier_card(
            {"name": "D"}, EMPTY_LEDGER, store=s)),
    ):
        printed = []
        real = module.Paragraph
        monkeypatch.setattr(module, "Paragraph", lambda text, *a, **k: printed.append(text) or real(text, *a, **k))
        assert call(store_details(Settings())).startswith(b"%PDF")
        assert any("UR Rajsko &amp; Ostrvo" in t and "Vračev Gaj" in t for t in printed), module.__name__
