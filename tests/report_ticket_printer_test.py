from receipt_printer import ReportTicketPrinter

STORE_CONFIG = {"name": "Moja Prodavnica", "address": "Dejana Brankova 26, Bela Crkva"}


def test_sales_report_without_sales_shows_message_not_totals():
    printer = ReportTicketPrinter(STORE_CONFIG, width=40)
    report = {"date": "2026-12-19", "has_sales": False, "message": "Nema prodaje niti povraćaja za ovaj datum"}

    ticket = printer.generate_sales_report(report, "DNEVNI IZVEŠTAJ")

    assert "Nema prodaje" in ticket
    assert "Promet:" not in ticket
    assert all(len(line) <= 40 for line in ticket.splitlines())


def test_sales_report_includes_totals_payments_vat_and_top_items():
    printer = ReportTicketPrinter(STORE_CONFIG, width=40)
    report = {
        "date": "2026-12-19",
        "has_sales": True,
        "summary": {
            "total_revenue": 12345.67,
            "total_transactions": 42,
            "total_items_sold": 101,
            "avg_transaction": 293.9,
            "total_refunds": 500.0,
            "refund_count": 2,
        },
        "payments": {"cash": 8000.0, "card": 4345.67, "total": 12345.67},
        "vat_breakdown": {
            0.2: {"base": 9000.0, "vat": 1800.0, "total": 10800.0},
            0.1: {"base": 1405.0, "vat": 140.5, "total": 1545.5},
        },
        "top_items": [("Kafa", {"quantity": 30, "revenue": 3000.0})],
    }

    ticket = printer.generate_sales_report(report, "DNEVNI IZVEŠTAJ")

    assert "12345.67" in ticket
    assert "8000.00" in ticket
    assert "4345.67" in ticket
    assert "20%" in ticket and "10%" in ticket
    assert "Kafa" in ticket
    assert all(len(line) <= 40 for line in ticket.splitlines())


def test_period_report_shows_days_with_sales_instead_of_hourly_fields():
    printer = ReportTicketPrinter(STORE_CONFIG, width=40)
    report = {
        "period": "Decembar 2026",
        "has_sales": True,
        "summary": {
            "total_revenue": 500.0,
            "total_transactions": 2,
            "total_items_sold": 3,
            "avg_transaction": 250.0,
            "avg_daily_revenue": 100.0,
            "days_with_sales": 5,
            "total_refunds": 0,
            "refund_count": 0,
        },
        "payments": {"cash": 500.0, "card": 0.0},
        "vat_breakdown": {},
        "top_items": [],
    }

    ticket = printer.generate_sales_report(report, "MESEČNI IZVEŠTAJ")

    assert "Decembar 2026" in ticket
    assert "Dana sa prometom:" in ticket
    assert "5" in ticket


def test_top_sellers_report_lists_each_item_ranked():
    printer = ReportTicketPrinter(STORE_CONFIG, width=40)
    items = [
        {"item": "Kafa", "quantity_sold": 30, "revenue": 3000.0, "transactions": 25},
        {"item": "Čaj", "quantity_sold": 10, "revenue": 1000.0, "transactions": 8},
    ]

    ticket = printer.generate_top_sellers_report(items, days=30)

    assert "1. Kafa" in ticket
    assert "2. Čaj" in ticket
    assert "Poslednjih 30 dana" in ticket


def test_top_sellers_report_empty_shows_message():
    printer = ReportTicketPrinter(STORE_CONFIG, width=40)

    ticket = printer.generate_top_sellers_report([], days=7)

    assert "Nema prodatih artikala" in ticket
