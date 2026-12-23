"""A4 PDF of the partner balance overview - see partner_balances.py."""
from datetime import date
from io import BytesIO
from typing import Dict, Optional
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from pdf_supplier_card import _fmt, _fmt_date, _register_font

TITLES = {
    "customers": "KARTICA KUPACA",
    "suppliers": "KARTICA DOBAVLJACA",
    "all": "KARTICA KUPACA / DOBAVLJACA",
}


def partner_type_label(row: Dict) -> str:
    if row["customer_id"] and row["supplier_id"]:
        return "Kupac/Dobavljac"
    return "Kupac" if row["customer_id"] else "Dobavljac"


def generate_partner_balances(kind: str, overview: Dict, store: Optional[Dict] = None) -> bytes:
    font = _register_font()
    text = ParagraphStyle(name="PText", fontName=font, fontSize=9, leading=12)
    title = ParagraphStyle(name="PTitle", fontName=font, fontSize=16, leading=20, spaceAfter=2)
    cell = ParagraphStyle(name="PCell", fontName=font, fontSize=8, leading=10)

    def draw_page_number(canvas, doc) -> None:
        canvas.saveState()
        canvas.setFont(font, 8)
        canvas.drawRightString(A4[0] - 15 * mm, 8 * mm, f"Strana: {doc.page}")
        canvas.restoreState()

    with_type = kind == "all"
    header = ["R.br.", "Naziv", "PIB", *(["Tip"] if with_type else []), "Duguje", "Potrazuje", "Saldo"]
    data = [header]
    for number, row in enumerate(overview["rows"], start=1):
        data.append([
            str(number),
            Paragraph(escape(row["name"]), cell),
            row["pib"],
            *([partner_type_label(row)] if with_type else []),
            _fmt(row["duguje"]), _fmt(row["potrazuje"]), _fmt(row["saldo"]),
        ])
    data.append([
        "", "Ukupno", "", *([""] if with_type else []),
        _fmt(overview["total_duguje"]), _fmt(overview["total_potrazuje"]), _fmt(overview["total_saldo"]),
    ])

    widths = [11, 48, 21, 27, 24, 24, 25] if with_type else [11, 72, 22, 25, 25, 25]
    table = Table(data, colWidths=[w * mm for w in widths], repeatRows=1)
    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.lightgrey),
        ("FONTNAME", (0, 0), (-1, -1), font),
        ("FONTSIZE", (0, 0), (-1, -1), 8),
        ("ALIGN", (-3, 0), (-1, -1), "RIGHT"),
        ("GRID", (0, 0), (-1, -1), 0.4, colors.black),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 2),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
        ("LINEABOVE", (0, -1), (-1, -1), 1, colors.black),
        ("BACKGROUND", (0, -1), (-1, -1), colors.whitesmoke),
    ]))

    store = store or {}
    buf = BytesIO()
    doc = SimpleDocTemplate(
        buf, pagesize=A4, leftMargin=15 * mm, rightMargin=15 * mm,
        topMargin=15 * mm, bottomMargin=15 * mm, title=TITLES[kind],
    )
    doc.build([
        Paragraph(f"<b>{escape(store.get('name') or '')}</b><br/>{escape(store.get('address') or '')}", text),
        Spacer(1, 6 * mm),
        Paragraph(TITLES[kind], title),
        Paragraph(f"Stanje na dan: {_fmt_date(date.today().isoformat())}", text),
        Spacer(1, 4 * mm),
        table,
    ], onFirstPage=draw_page_number, onLaterPages=draw_page_number)
    return buf.getvalue()
