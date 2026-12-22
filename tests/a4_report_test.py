from datetime import datetime, timedelta, timezone

import pytest

from pos_business_logic import DailyReportService, PaymentInfo, POSService, RefundService
from pos_db_layer import (
    CustomerRepository, Database, InventoryRepository, RefundRepository, UnifiedSalesRepository,
)

START, END = "2000-01-01", "2100-01-01"


@pytest.fixture
def store(tmp_path):
    db = Database(str(tmp_path / "test.db"))
    with db.get_connection() as conn:
        conn.execute("INSERT INTO inventory (item, price, quantity, vat_rate) VALUES ('Pivo', 120, 100, 0.20)")
        conn.execute("INSERT INTO inventory (item, price, quantity, vat_rate) VALUES ('Hleb', 110, 100, 0.10)")
    inventory, sales = InventoryRepository(db), UnifiedSalesRepository(db)
    customers = CustomerRepository(db)
    pos = POSService(inventory_repo=inventory, sales_repo=None, invoice_repo=None,
                     customer_repo=customers, unified_sales_repo=sales)
    refunds = RefundService(sales_repo=None, inventory_repo=inventory,
                            refund_repo=RefundRepository(db), unified_sales_repo=sales)
    report = DailyReportService(None, None, inventory, unified_sales_repo=sales)
    ids = {name: inventory.search(name)[0]["id"] for name in ("Pivo", "Hleb")}

    def sell(item, quantity, cashier_id, fiscal=True, **payment):
        result = pos.sell_items([{"id": ids[item], "quantity": quantity}],
                                PaymentInfo(cashier_id=cashier_id, **payment), fiscal=fiscal)
        assert result.success, result.message
        return result.sale_id

    return sell, refunds, report, customers


def test_splits_payments_and_subtracts_only_real_returns(store):
    sell, refunds, report, _ = store
    cash_sale = sell("Pivo", 2, 1, payment_type="cash", cash_amount=240, amount_tendered=500, change_given=260)
    sell("Hleb", 1, 1, payment_type="card", card_amount=110)
    wire_sale = sell("Pivo", 5, 1, payment_type="wire_transfer", buyer_pib="100000001")
    assert refunds.process_refund(cash_sale, "Pivo", 1, "cash", user_id=1)[0]
    assert refunds.process_refund(wire_sale, None, 0, "wire_transfer", reason_code="budget_user",
                                  user_id=1, whole_receipt=True)[0]

    result = report.generate_a4_report(START, END)

    assert result["totals"] == {"cash": 120, "card": 110, "other": 600, "total": 830}
    assert [(r["rate"], r["base"], r["vat"], r["total"]) for r in result["vat"]] == [
        (0.20, 600, 120, 720), (0.10, 100, 10, 110),
    ]
    assert result["refunds_bk"][0]["total"] == 600
    assert result["refunds_gs"][0] == {"rate": 0.20, "base": -100, "vat": -20, "total": -120}


def test_leaves_out_non_fiscal_sales_and_loyalty_returns(store):
    sell, refunds, report, customers = store
    buyer = customers.create(name="Pera", is_loyalty_buyer=True)
    sell("Pivo", 1, 1, payment_type="cash", cash_amount=120)
    sell("Pivo", 1, 1, fiscal=False, payment_type="cash", cash_amount=120)
    loyalty_sale = sell("Pivo", 2, 1, fiscal=False, payment_type="sponsor", sponsor_buyer_id=buyer)
    assert refunds.process_sponsor_adjustment(loyalty_sale, "Pivo", 1, "return", user_id=1)[0]

    result = report.generate_a4_report(START, END)

    assert result["totals"]["total"] == 120
    assert result["refunds_gs"][0]["total"] == 0


def test_empty_period_still_lists_both_vat_rates(store):
    result = store[2].generate_a4_report("1999-01-01", "1999-01-31")

    assert result["cashiers"] == []
    assert [r["rate"] for r in result["vat"]] == [0.20, 0.10]


def _business_day(offset_days=0):
    return (datetime.now(timezone.utc) - timedelta(hours=5) + timedelta(days=offset_days)).strftime("%Y-%m-%d")


def test_on_screen_period_report_matches_a4(store):
    sell, refunds, report, customers = store
    buyer = customers.create(name="Pera", is_loyalty_buyer=True)
    sale = sell("Pivo", 3, 1, payment_type="cash", cash_amount=360)
    assert refunds.process_refund(sale, "Pivo", 1, "cash", user_id=1)[0]
    loyalty_sale = sell("Pivo", 5, 1, fiscal=False, payment_type="sponsor", sponsor_buyer_id=buyer)
    assert refunds.process_sponsor_adjustment(loyalty_sale, "Pivo", 5, "return", user_id=1)[0]

    # A few days around now: sales and refunds are stamped in different time zones.
    start, end = _business_day(-1), _business_day(1)
    screen, a4 = report.generate_custom_report(start, end), report.generate_a4_report(start, end)

    assert screen["summary"]["total_revenue"] == a4["totals"]["total"] == 240
    assert screen["summary"]["refund_count"] == 1
    assert screen["payments"]["total"] == 240
    assert screen["payments"]["cash"] == a4["totals"]["cash"] == 240
    vat = screen["vat_breakdown"][0.20]
    assert (round(vat["base"], 2), round(vat["vat"], 2), round(vat["total"], 2)) == (200, 40, 240)


def test_daily_report_nets_refunds_and_ignores_loyalty_returns(store):
    sell, refunds, report, customers = store
    buyer = customers.create(name="Pera", is_loyalty_buyer=True)
    sale = sell("Pivo", 3, 1, payment_type="cash", cash_amount=360)
    loyalty_sale = sell("Pivo", 5, 1, fiscal=False, payment_type="sponsor", sponsor_buyer_id=buyer)
    assert refunds.process_refund(sale, "Pivo", 1, "cash", user_id=1)[0]
    assert refunds.process_sponsor_adjustment(loyalty_sale, "Pivo", 5, "return", user_id=1)[0]
    with report.unified_sales.db.get_connection() as conn:
        conn.execute("UPDATE sales SET created_at = '2026-01-15 12:00:00'")
        conn.execute("UPDATE refunds SET created_at = '2026-01-15 13:00:00'")

    result = report.generate_daily_report("2026-01-15")

    assert result["summary"]["total_revenue"] == 240
    assert result["summary"]["total_refunds"] == 120
    assert result["payments"]["total"] == 240
    assert round(result["vat_breakdown"][0.20]["total"], 2) == 240
