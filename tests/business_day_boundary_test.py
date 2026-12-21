"""The store's business day runs 05:00->05:00, not midnight->midnight - a
sale rung up at 2am still belongs to the previous calendar day's report.
Covers the shared DATE(created_at, '-5 hours') boundary added across
pos_db_layer.py's sales/refunds report queries."""
import pytest

from pos_db_layer import Database, UnifiedSalesRepository


@pytest.fixture
def repo(tmp_path):
    database = Database(str(tmp_path / "test.db"))
    return UnifiedSalesRepository(database)


def _make_sale(repo, created_at: str) -> int:
    sale_id = repo.create_sale_with_items(
        receipt_number=1,
        payment_type="cash",
        total_amount=100.0,
        vat_amount=20.0,
        items=[{"item_name": "Kafa", "unit_price": 100.0, "quantity": 1, "vat_rate": 0.20}],
        cash_amount=100.0,
    )
    with repo.db.get_connection() as conn:
        conn.execute("UPDATE sales SET created_at = ? WHERE id = ?", (created_at, sale_id))
    return sale_id


def test_sale_before_5am_belongs_to_previous_business_day(repo):
    _make_sale(repo, "2026-01-05 02:30:00")

    assert len(repo.get_sales_by_date("2026-01-04")) == 1
    assert len(repo.get_sales_by_date("2026-01-05")) == 0


def test_sale_at_or_after_5am_belongs_to_same_calendar_day(repo):
    _make_sale(repo, "2026-01-05 05:00:00")

    assert len(repo.get_sales_by_date("2026-01-05")) == 1
    assert len(repo.get_sales_by_date("2026-01-04")) == 0


def test_sale_just_before_5am_cutoff_excluded_from_same_calendar_day(repo):
    _make_sale(repo, "2026-01-05 04:59:59")

    assert len(repo.get_sales_by_date("2026-01-04")) == 1
    assert len(repo.get_sales_by_date("2026-01-05")) == 0


def test_payment_summary_between_dates_respects_business_day(repo):
    _make_sale(repo, "2026-01-05 02:30:00")

    summary_prev_day = repo.get_payment_summary_between_dates("2026-01-04", "2026-01-04")
    assert summary_prev_day["total"] == 100.0

    summary_same_calendar_day = repo.get_payment_summary_between_dates("2026-01-05", "2026-01-05")
    assert summary_same_calendar_day["total"] == 0.0
