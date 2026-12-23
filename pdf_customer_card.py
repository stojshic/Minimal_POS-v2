"""
PDF "Kartica kupca" generator - a running Duguje/Potrazuje/Saldo ledger over
the (optionally filtered) period, matching the paper statement format the
business already uses. See pos_api.py's _build_customer_ledger for how the
ledger rows are assembled - this module only renders what it's given.
"""
import os
from io import BytesIO
from typing import Dict, Optional
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Paragraph, Spacer
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont


def _register_font() -> str:
    """Same DejaVu-or-Helvetica lookup pdf_invoice.py/pdf_kalkulacija.py use."""
    font_paths = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/TTF/DejaVuSans.ttf",
        "/usr/share/fonts/dejavu/DejaVuSans.ttf",
        "C:/Windows/Fonts/arial.ttf",
    ]
    for font_path in font_paths:
        if os.path.exists(font_path):
            try:
                pdfmetrics.registerFont(TTFont("Serbian", font_path))
                return "Serbian"
            except Exception:
                continue
    return "Helvetica"


def _fmt(n: float) -> str:
    return f"{n:.2f}"


def _fmt_date(ts: str) -> str:
    """'YYYY-MM-DD' or 'YYYY-MM-DD HH:MM:SS' -> 'DD.MM.YYYY.' (Serbian date
    format, never the raw ISO-ish string the DB stores it as)."""
    if not ts:
        return "-"
    date_part = ts[:10]
    parts = date_part.split("-")
    if len(parts) != 3:
        return ts
    year, month, day = parts
    return f"{day}.{month}.{year}."


def _customer_display_name(customer: Dict) -> str:
    return customer.get("company_name") or customer.get("name") or ""


def _customer_tax_line(customer: Dict) -> str:
    if customer.get("is_company"):
        parts = [f"PIB: {customer['pib']}" if customer.get("pib") else "", f"MB: {customer['mb']}" if customer.get("mb") else ""]
        return "  ".join(p for p in parts if p)
    return f"JMBG: {customer['jmbg']}" if customer.get("jmbg") else ""


def _entry_opis(e: Dict) -> str:
    """Handles both customer-sourced kinds (sale, settled, payment) and, for
    a partner that's also a supplier, the merged-in supplier kinds (invoice,
    supplier_payment) - see pos_api.py's _build_partner_ledger."""
    if e["kind"] in ("sale", "invoice"):
        return ", ".join(f"{it['item']} x{it['quantity']:g}" for it in e.get("items", [])) or "-"
    if e["kind"] == "settled":
        return "Rucno oznaceno placeno"
    return e.get("notes") or "Uplata"


def generate_customer_card(
    customer: Dict,
    ledger: Dict,
    start: Optional[str] = None,
    end: Optional[str] = None,
    store: Optional[Dict] = None,
) -> bytes:
    font_name = _register_font()
    styles = getSampleStyleSheet()
    styles.add(ParagraphStyle(name="CHeader", fontName=font_name, fontSize=9, leading=12))
    styles.add(ParagraphStyle(name="CHeaderRight", fontName=font_name, fontSize=9, leading=12, alignment=2))
    styles.add(ParagraphStyle(name="CTitle", fontName=font_name, fontSize=16, leading=20, spaceBefore=4, spaceAfter=2))
    styles.add(ParagraphStyle(name="CSmall", fontName=font_name, fontSize=9, leading=12, spaceAfter=4))
    styles.add(ParagraphStyle(name="CCell", fontName=font_name, fontSize=7.5, leading=10))
    styles.add(ParagraphStyle(name="CSectionTitle", fontName=font_name, fontSize=11, leading=14, spaceBefore=6, spaceAfter=4))

    buf = BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=15 * mm,
        rightMargin=15 * mm,
        topMargin=15 * mm,
        bottomMargin=15 * mm,
        title=f"Kartica kupca - {_customer_display_name(customer)}",
    )

    elements = []

    store = store or {}
    store_lines = f"<b>{escape(store.get('name') or '')}</b><br/>{escape(store.get('address') or '')}"
    header_table = Table(
        [[Paragraph(store_lines, styles["CHeader"]), Paragraph("Strana: 1", styles["CHeaderRight"])]],
        colWidths=[130 * mm, 40 * mm],
    )
    header_table.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP")]))
    elements.append(header_table)
    elements.append(Spacer(1, 6 * mm))

    elements.append(Paragraph(f"KARTICA KUPCA - {_customer_display_name(customer)}", styles["CTitle"]))
    tax_line = _customer_tax_line(customer)
    if tax_line:
        elements.append(Paragraph(tax_line, styles["CSmall"]))
    period_text = (
        f"Period: {_fmt_date(start) if start else '...'} - {_fmt_date(end) if end else '...'}"
        if (start or end) else "Period: svi podaci"
    )
    elements.append(Paragraph(period_text, styles["CSmall"]))
    elements.append(Spacer(1, 4 * mm))

    summary_rows = [
        ["Duguje", _fmt(ledger["total_duguje"]) + " RSD"],
        ["Potrazuje", _fmt(ledger["total_potrazuje"]) + " RSD"],
        ["Saldo", _fmt(ledger["closing_balance"]) + " RSD"],
    ]
    summary_table = Table(summary_rows, colWidths=[45 * mm, 35 * mm])
    summary_table.setStyle(TableStyle([
        ("FONTNAME", (0, 0), (-1, -1), font_name),
        ("FONTSIZE", (0, 0), (-1, -1), 9),
        ("ALIGN", (1, 0), (1, -1), "RIGHT"),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
    ]))
    elements.append(summary_table)
    elements.append(Spacer(1, 8 * mm))

    ledger_header = ["Datum", "Br.dok.", "Opis", "Duguje", "Potrazuje", "Saldo"]
    ledger_data = [ledger_header]
    ledger_data.append([
        _fmt_date(start) if start else "-", "0", "Pocetno stanje", "", "", _fmt(ledger["opening_balance"]),
    ])
    for e in ledger["rows"]:
        ledger_data.append([
            _fmt_date(e["date"]),
            e["ref"],
            Paragraph(_entry_opis(e), styles["CCell"]),
            _fmt(e["duguje"]) if e["duguje"] else "",
            _fmt(e["potrazuje"]) if e["potrazuje"] else "",
            _fmt(e["saldo"]),
        ])
    if not ledger["rows"]:
        ledger_data.append(["-", "", "Nema prometa u ovom periodu", "", "", ""])

    totals_row_index = len(ledger_data)
    ledger_data.append([
        "", "", "Ukupno", _fmt(ledger["total_duguje"]), _fmt(ledger["total_potrazuje"]), _fmt(ledger["closing_balance"]),
    ])

    ledger_table = Table(ledger_data, colWidths=[20 * mm, 22 * mm, 68 * mm, 20 * mm, 20 * mm, 20 * mm], repeatRows=1)
    ledger_table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.lightgrey),
        ("FONTNAME", (0, 0), (-1, -1), font_name),
        ("FONTSIZE", (0, 0), (-1, -1), 8),
        ("ALIGN", (3, 0), (5, -1), "RIGHT"),
        ("GRID", (0, 0), (-1, -1), 0.4, colors.black),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 2),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
        ("LINEABOVE", (0, totals_row_index), (-1, totals_row_index), 1, colors.black),
        ("BACKGROUND", (0, totals_row_index), (-1, totals_row_index), colors.whitesmoke),
    ]))
    elements.append(ledger_table)

    doc.build(elements)
    return buf.getvalue()
