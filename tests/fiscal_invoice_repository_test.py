from pos_db_layer import Database, FiscalInvoiceRepository


def _response(invoice_number="MOCK0001-MOCK0001-1", **overrides):
    base = {
        "invoiceNumber": invoice_number,
        "invoiceCounter": "1/1NS",
        "sdcDateTime": "2026-01-01T00:00:01+01:00",
        "verificationUrl": "https://sandbox.suf.purs.gov.rs/v/?vl=MOCK1",
        "verificationQRCode": None,
        "journal": "=== MOCK ===",
        "taxItems": [{"label": "A", "taxRate": 20}],
        "totalAmount": 200.0,
        "mrc": "00-0000-MOCK_000001",
    }
    base.update(overrides)
    return base


def _make_sale(db, sale_id=1):
    with db.get_connection() as conn:
        conn.execute(
            "INSERT INTO sales (id, receipt_number, payment_type, total_amount, vat_amount) "
            "VALUES (?, 1, 'cash', 200.0, 33.33)",
            (sale_id,),
        )


def test_create_and_get_for_sale(tmp_path):
    db = Database(str(tmp_path / "test.db"))
    _make_sale(db)
    repo = FiscalInvoiceRepository(db)

    repo.create(1, "sale", _response())

    saved = repo.get_for_sale(1, kind="sale")
    assert saved["invoice_number"] == "MOCK0001-MOCK0001-1"
    assert saved["tax_items"] == [{"label": "A", "taxRate": 20}]
    assert saved["raw_response"]["journal"] == "=== MOCK ==="


def test_get_for_sale_returns_most_recent_of_kind(tmp_path):
    db = Database(str(tmp_path / "test.db"))
    _make_sale(db)
    repo = FiscalInvoiceRepository(db)
    repo.create(1, "copy", _response("MOCK0001-MOCK0001-2"))
    repo.create(1, "copy", _response("MOCK0001-MOCK0001-3"))

    saved = repo.get_for_sale(1, kind="copy")
    assert saved["invoice_number"] == "MOCK0001-MOCK0001-3"


def test_list_for_sale_returns_all_kinds_in_order(tmp_path):
    db = Database(str(tmp_path / "test.db"))
    _make_sale(db)
    repo = FiscalInvoiceRepository(db)
    repo.create(1, "sale", _response("MOCK0001-MOCK0001-1"))
    repo.create(1, "refund", _response("MOCK0001-MOCK0001-2"))

    docs = repo.list_for_sale(1)
    assert [d["kind"] for d in docs] == ["sale", "refund"]


def test_get_for_sale_and_list_empty_when_missing(tmp_path):
    db = Database(str(tmp_path / "test.db"))
    repo = FiscalInvoiceRepository(db)
    assert repo.get_for_sale(999, kind="sale") is None
    assert repo.list_for_sale(999) == []


def test_delete_removes_only_the_given_row(tmp_path):
    db = Database(str(tmp_path / "test.db"))
    _make_sale(db)
    repo = FiscalInvoiceRepository(db)
    demo_id = repo.create(1, "sale", _response("DEMODEMO-DEMODEMO-1"))
    repo.create(1, "sale", _response("MOCK0001-MOCK0001-1"))

    repo.delete(demo_id)

    docs = repo.list_for_sale(1)
    assert len(docs) == 1
    assert docs[0]["invoice_number"] == "MOCK0001-MOCK0001-1"
