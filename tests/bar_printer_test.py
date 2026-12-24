"""Kitchen and bar tickets on two separate printers, each with its own paper
width."""
import pytest

import api_server
import store_settings
from pos_business_logic import POSService, ReportPrintService, TablePrintService, TableService
from pos_db_layer import (
    Database, InventoryRepository, KitchenLogRepository, SettingsRepository, TableOrderRepository,
    TableRepository, TableSessionRepository, UnifiedSalesRepository,
)

ALL = ("2000-01-01", "2100-01-01")


class Printers:
    def __init__(self, enabled=("kitchen", "bar"), offline=()):
        self.enabled, self.offline, self.sent = enabled, offline, []

    def is_enabled(self, name):
        return name in self.enabled

    def get_width(self, name):
        return {"kitchen": 48, "bar": 32}[name]

    def print_text(self, name, text, large=True):
        if name in self.offline:
            return False, "offline"
        self.sent.append((name, text))
        return True, "OK"


@pytest.fixture
def table(tmp_path):
    db = Database(str(tmp_path / "test.db"))
    with db.get_connection() as conn:
        conn.execute("DELETE FROM restaurant_tables")
        for name, kind in (("Burger", "food"), ("Sok", "drink")):
            conn.execute("INSERT INTO inventory (item, price, quantity, vat_rate, item_type) VALUES (?, 100, 100, 0.2, ?)",
                         (name, kind))
    inventory, settings = InventoryRepository(db), SettingsRepository(db)
    tables, sessions, orders = TableRepository(db), TableSessionRepository(db), TableOrderRepository(db)
    service = TableService(tables, sessions, orders, inventory, settings)
    _, _, table_id = service.create_table("Sto 1", 0, 0, 4)
    session_id = sessions.open_session(table_id)
    for name in ("Burger", "Sok"):
        assert service.add_order(session_id, inventory.search(name)[0]["id"], quantity=2)[0]
    settings.set("restaurant_order_edit_permission", "allowed")

    def build(printers, mode="dual", fiscal=None, bar_orders=True):
        settings.set("store_printer_mode", mode)
        settings.set("store_print_bar_orders", "1" if bar_orders else "0")
        printing = TablePrintService(
            tables, sessions, orders, service, printer=printers, settings_repo=settings, fiscal_device=fiscal,
            pos_service=POSService(inventory_repo=inventory, sales_repo=None, invoice_repo=None,
                                   unified_sales_repo=UnifiedSalesRepository(db)),
            kitchen_log_repo=KitchenLogRepository(db),
        )
        return printing, table_id, session_id
    return build


def add(printing, session_id, name, quantity):
    item = printing.table_service.inventory.search(name)[0]
    assert printing.table_service.add_order(session_id, item["id"], quantity=quantity)[0]


def test_each_button_prints_only_its_items_at_its_printers_width(table):
    printers = Printers()
    printing, table_id, _ = table(printers)
    result = printing.print_new_orders(table_id, "food", "kasir1")
    assert result["printed"] and result["count"] == 1
    assert [name for name, _ in printers.sent] == ["kitchen"]  # the bar waits for its own button
    assert printing.print_new_orders(table_id, "drink", "kasir1")["printed"]
    (kitchen, food), (bar, drinks) = printers.sent
    assert (kitchen, bar) == ("kitchen", "bar")
    assert "KUHINJA" in food and "Burger" in food and "Sok" not in food and max(map(len, food.splitlines())) == 48
    assert "ŠANK" in drinks and "Sok" in drinks and "Burger" not in drinks and max(map(len, drinks.splitlines())) == 32
    for item_type in ("food", "drink"):
        assert printing.print_new_orders(table_id, item_type)["count"] == 0  # nothing twice
    assert [r["item"] for r in printing.kitchen_log.get_between(*ALL)] == ["Burger"]


def test_bar_orders_can_be_turned_off(table):
    printers = Printers()
    printing, table_id, session_id = table(printers, bar_orders=False)
    result = printing.print_new_orders(table_id, "drink")
    assert not result["printed"] and "isključena" in result["message"] and printers.sent == []
    assert len(printing.table_service.get_unsent_orders(session_id, ("drink",))) == 1


def test_failed_order_can_be_sent_again(table):
    printers = Printers(offline=("bar",))
    printing, table_id, _ = table(printers)
    result = printing.print_new_orders(table_id, "drink")
    assert not result["printed"] and "Šank: offline" in result["message"] and "Sok" in result["ticket_text"]
    printers.offline = ()
    assert printing.print_new_orders(table_id, "drink")["count"] == 1


def test_bill_prints_what_no_bill_has_and_ignores_the_kitchen(table):
    printers = Printers()
    printing, table_id, session_id = table(printers)  # 2 food + 2 drinks
    add(printing, session_id, "Sok", 1)
    printing.print_new_orders(table_id, "food")
    add(printing, session_id, "Burger", 2)
    first = printing.print_new_bill(table_id)["ticket_text"]
    assert "4 x 100.00" in first and "3 x 100.00" in first and "700.00" in first
    assert printing.print_new_bill(table_id)["count"] == 0

    add(printing, session_id, "Sok", 2)
    second = printing.print_new_bill(table_id)["ticket_text"]
    assert "2 x 100.00" in second and "Burger" not in second and "200.00" in second
    # The bill took nothing away from the kitchen and the bar.
    assert "2x Burger" in printing.print_new_orders(table_id, "food")["ticket_text"]
    assert "5x Sok" in printing.print_new_orders(table_id, "drink")["ticket_text"]


def test_failed_bill_can_be_printed_again(table):
    printers = Printers(offline=("kitchen",))
    printing, table_id, _ = table(printers)
    assert not printing.print_new_bill(table_id)["printed"]
    printers.offline = ()
    assert printing.print_new_bill(table_id)["count"] == 2


def test_same_line_cannot_be_claimed_for_two_bills(table):
    printing, _, session_id = table(Printers())
    lines = printing.table_service.get_orders_for_print(session_id)
    assert len(printing.orders.claim_for_bill(lines)) == 2
    assert printing.orders.claim_for_bill(lines) == []


def test_drink_storno_goes_to_the_bar(table):
    printers = Printers()
    printing, table_id, session_id = table(printers)
    printing.print_new_orders(table_id, "drink")
    printers.sent.clear()
    drink = next(o for o in printing.table_service.get_orders_for_print(session_id) if o["item_name"] == "Sok")
    ok, _, storno = printing.remove_order(drink["id"])
    assert ok and storno["printed"] and storno["destination"] == "bar"
    assert [name for name, _ in printers.sent] == ["bar"] and "STORNO" in printers.sent[0][1]


def test_width_setting_wins_over_config(tmp_path, monkeypatch):
    settings = SettingsRepository(Database(str(tmp_path / "s.db")))
    monkeypatch.setattr(store_settings.config, "PRINTER_CONFIG", {"kitchen": {"width": 42}, "bar": {"width": 32}})
    settings.set("store_printer_bar_width", 48)
    printers = store_settings.printer_config(settings)
    assert (printers["kitchen"]["width"], printers["bar"]["width"]) == (42, 48)
    assert not store_settings.drink_tickets_enabled(settings)
    settings.set("store_printer_bar_ip", "192.168.1.9")
    assert store_settings.drink_tickets_enabled(settings)
    for mode, drinks in (("single", True), ("fiscal", False)):
        settings.set("store_printer_mode", mode)
        assert store_settings.drink_tickets_enabled(settings) is drinks
    for chosen, drinks in (("1", True), ("0", False)):  # the admin's choice wins in every mode
        settings.set("store_print_bar_orders", chosen)
        for mode in ("dual", "single", "fiscal"):
            settings.set("store_printer_mode", mode)
            assert store_settings.drink_tickets_enabled(settings) is drinks


def test_single_printer_gets_separate_tickets(table):
    printers = Printers()  # a leftover bar printer must not be used
    printing, table_id, _ = table(printers, "single")
    for item_type in ("food", "drink"):
        assert printing.print_new_orders(table_id, item_type)["count"] == 1
    (first, food), (second, drinks) = printers.sent
    assert first == second == "kitchen"
    assert "KUHINJA" in food and "Sok" not in food
    assert "ŠANK" in drinks and "Burger" not in drinks


class Fiscal:
    def __init__(self):
        self.sent = []

    def print_free_text(self, text):
        self.sent.append(text)
        return True, "OK"


@pytest.mark.parametrize("mode, chosen, expected", [
    ("dual", None, "kitchen"), ("single", None, "kitchen"), ("fiscal", None, "fiscal"),  # as before
    ("dual", "bar", "bar"), ("dual", "fiscal", "fiscal"), ("single", "fiscal", "fiscal"),
    ("single", "bar", "kitchen"), ("fiscal", "kitchen", "fiscal"),
])
def test_bill_and_reports_print_where_chosen(table, mode, chosen, expected):
    printers, fiscal = Printers(), Fiscal()
    printing, table_id, _ = table(printers, mode, fiscal)
    if chosen:
        printing.settings.set("store_bill_printer", chosen)
    printing.settings.set("store_fiscal_printer_width", 40)
    reports = ReportPrintService(printers, printing.settings, fiscal)
    bill = printing.print_new_bill(table_id)
    assert bill["printed"] and bill["large"] is (expected != "fiscal")
    assert reports.print_top_sellers([], 7)["printed"]
    texts = fiscal.sent if expected == "fiscal" else [t for name, t in printers.sent if name == expected]
    assert len(texts) == 2 == len(fiscal.sent) + len(printers.sent)
    width = {"fiscal": 40, "kitchen": 48, "bar": 32}[expected]
    assert all(max(map(len, t.splitlines())) == width for t in texts)


def test_orders_stay_in_the_kitchen_when_bills_go_to_the_fiscal_device(table):
    printers, fiscal = Printers(), Fiscal()
    printing, table_id, _ = table(printers, "dual", fiscal)
    printing.settings.set("store_bill_printer", "fiscal")
    for item_type in ("food", "drink"):
        printing.print_new_orders(table_id, item_type)
    assert [name for name, _ in printers.sent] == ["kitchen", "bar"] and fiscal.sent == []


def test_waiter_app_uses_the_one_printer_for_both(tmp_path, monkeypatch):
    settings = SettingsRepository(Database(str(tmp_path / "w.db")))
    settings.set("store_printer_kitchen_ip", "10.0.0.1")
    settings.set("store_printer_bar_ip", "10.0.0.2")
    monkeypatch.setattr(api_server, "_services", {"settings": settings})
    assert api_server.get_printer().config["bar"]["ip"] == "10.0.0.2"
    settings.set("store_printer_mode", "single")
    assert api_server.get_printer().config["bar"]["ip"] == "10.0.0.1"
