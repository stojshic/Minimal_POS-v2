"""
PDF "Kalkulacija cena" generator for Prijem robe (goods receiving).

Reproduces the A4 paper document the business already uses: store header,
"KALKULACIJA CENA Br. X" title, a Po dokumentu/Datum/Dobavljac line, the
per-article breakdown table, and the VAT-rate-bucketed totals block with
signature lines.

Formulas, given a row's quantity K, purchase_price (Nabavna cena), price
(Prodajna cena) and vat_rate r:
    Nabavna vrednost (NV)   = purchase_price * K
    Prodajna vrednost (PV)  = price * K
    Fakturna vrednost       = NV * (1 + r)          (gross invoice amount, incl. input VAT)
    Predhodni PDV           = Fakturna - NV          (deductible input VAT)
    Neto prodajna           = PV / (1 + r)           (selling value excl. output VAT)
    Ukalkulisan PDV         = PV - Neto prodajna      (output VAT embedded in selling price)
    Razlika u ceni          = Neto prodajna - NV      (trade margin, both sides excl. VAT)

Only rounded at display time (not at each intermediate step), so totals are a
few cents cleaner than an old cash-register program that rounds per unit -
that's expected and fine.
"""
import os
from io import BytesIO
from typing import Dict, List, Optional

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Paragraph, Spacer
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont

from config import STORE_CONFIG

VAT_RATE_ORDER = (0.20, 0.10, 0.0)


def _register_font() -> str:
    """Same DejaVu-or-Helvetica lookup pdf_invoice.py already uses."""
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


def _row_calc(item: Dict) -> Dict:
    qty = item.get("quantity") or 0.0
    rate = item.get("vat_rate")
    if rate is None:
        rate = 0.20
    purchase_price = item.get("purchase_price") or 0.0
    price = item.get("price") or 0.0

    nv = purchase_price * qty
    pv = item.get("total")
    if pv is None:
        pv = price * qty
    nc = (nv / qty) if qty else 0.0
    pc = (pv / qty) if qty else 0.0
    fakturna = nv * (1 + rate)
    predhodni_pdv = fakturna - nv
    neto_prodajna = pv / (1 + rate) if (1 + rate) else pv
    ukalkulisan_pdv = pv - neto_prodajna
    razlika = neto_prodajna - nv

    return {
        "rb": item.get("_rb", 1),
        "name": item.get("item", ""),
        "oznaka": f"{item['item_id']:05d}" if item.get("item_id") else "",
        "qty": qty,
        "rate": rate,
        "nc": nc,
        "nv": nv,
        "razlika": razlika,
        "iznos_pdv": ukalkulisan_pdv,
        "pv": pv,
        "pc": pc,
        "fakturna": fakturna,
        "predhodni_pdv": predhodni_pdv,
    }


def _fmt_plain(n: float) -> str:
    return f"{n:.2f}"


def generate_kalkulacija(header: Dict, items: List[Dict]) -> bytes:
    """
    header: an `invoice` table row - needs id, invoice (doc number), date, supplier.
    items: `invoice_data` rows for that invoice - item, price, quantity, total,
           item_id, purchase_price, vat_rate.

    Returns the rendered PDF as bytes.
    """
    font_name = _register_font()
    styles = getSampleStyleSheet()
    styles.add(ParagraphStyle(name="KHeader", fontName=font_name, fontSize=9, leading=12))
    styles.add(ParagraphStyle(name="KHeaderRight", fontName=font_name, fontSize=9, leading=12, alignment=2))
    styles.add(ParagraphStyle(name="KTitle", fontName=font_name, fontSize=16, leading=20, spaceBefore=4, spaceAfter=2))
    styles.add(ParagraphStyle(name="KSmall", fontName=font_name, fontSize=9, leading=12, spaceAfter=8))

    rows = []
    for idx, raw in enumerate(items, 1):
        raw = {**raw, "_rb": idx}
        rows.append(_row_calc(raw))

    buf = BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=15 * mm,
        rightMargin=15 * mm,
        topMargin=15 * mm,
        bottomMargin=15 * mm,
        title=f"Kalkulacija cena br. {header.get('id', '')}",
    )

    elements = []

    store_lines = f"<b>{STORE_CONFIG.get('name', '')}</b><br/>{STORE_CONFIG.get('address', '')}"
    header_table = Table(
        [[Paragraph(store_lines, styles["KHeader"]), Paragraph("Strana: 1", styles["KHeaderRight"])]],
        colWidths=[130 * mm, 40 * mm],
    )
    header_table.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP")]))
    elements.append(header_table)
    elements.append(Spacer(1, 6 * mm))

    elements.append(Paragraph(f"KALKULACIJA CENA Br. {header.get('id', '')}", styles["KTitle"]))
    elements.append(
        Paragraph(
            f"Po dokumentu: {header.get('invoice', '')}&nbsp;&nbsp;&nbsp;"
            f"Datum: {header.get('date', '')}&nbsp;&nbsp;&nbsp;"
            f"Dobavljac: {header.get('supplier', '') or '-'}",
            styles["KSmall"],
        )
    )

    items_header = [
        "Rb", "Artikal", "Oznaka", "Kolicina", "Nabavna\ncena", "Nabavna\nvrednost",
        "Razlika\nu ceni", "Stopa\nPDV", "Iznos\nPDV", "Prodajna\nVrednost", "Prodajna\ncena",
    ]
    items_data = [items_header]
    for r in rows:
        items_data.append([
            str(r["rb"]),
            r["name"],
            r["oznaka"],
            f"{r['qty']:.3f} Kom",
            _fmt_plain(r["nc"]),
            _fmt_plain(r["nv"]),
            _fmt_plain(r["razlika"]),
            f"{int(round(r['rate'] * 100))}",
            _fmt_plain(r["iznos_pdv"]),
            _fmt_plain(r["pv"]),
            _fmt_plain(r["pc"]),
        ])

    col_widths = [8, 24, 14, 22, 14, 16, 16, 10, 14, 16, 14]
    items_table = Table(items_data, colWidths=[w * mm for w in col_widths], repeatRows=1)
    items_table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.lightgrey),
        ("FONTNAME", (0, 0), (-1, -1), font_name),
        ("FONTSIZE", (0, 0), (-1, -1), 7),
        ("ALIGN", (0, 0), (0, -1), "CENTER"),
        ("ALIGN", (3, 0), (-1, -1), "RIGHT"),
        ("GRID", (0, 0), (-1, -1), 0.4, colors.black),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 2),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
    ]))
    elements.append(items_table)
    elements.append(Spacer(1, 8 * mm))

    # Totals, bucketed by VAT rate.
    buckets = {r: {"predhodni": 0.0, "ukalkulisan": 0.0, "pv": 0.0} for r in VAT_RATE_ORDER}
    fakturna_total = 0.0
    nv_total = 0.0
    razlika_total = 0.0
    pv_total = 0.0
    for r in rows:
        rate = r["rate"] if r["rate"] in buckets else 0.0
        buckets[rate]["predhodni"] += r["predhodni_pdv"]
        buckets[rate]["ukalkulisan"] += r["iznos_pdv"]
        buckets[rate]["pv"] += r["pv"]
        fakturna_total += r["fakturna"]
        nv_total += r["nv"]
        razlika_total += r["razlika"]
        pv_total += r["pv"]
    svega_predhodni = buckets[0.20]["predhodni"] + buckets[0.10]["predhodni"]

    def mini_table(rows_data):
        t = Table(rows_data, colWidths=[32 * mm, 22 * mm])
        t.setStyle(TableStyle([
            ("FONTNAME", (0, 0), (-1, -1), font_name),
            ("FONTSIZE", (0, 0), (-1, -1), 8),
            ("ALIGN", (1, 0), (1, -1), "RIGHT"),
            ("TOPPADDING", (0, 0), (-1, -1), 1),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 1),
        ]))
        return t

    left = mini_table([
        ["Fakturna vrednost", _fmt_plain(fakturna_total)],
        ["Predhodni pdv 20%", _fmt_plain(buckets[0.20]["predhodni"])],
        ["Predhodni pdv 10%", _fmt_plain(buckets[0.10]["predhodni"])],
        ["Svega predhodni pdv", _fmt_plain(svega_predhodni)],
        ["Neto fakturna vrednost", _fmt_plain(nv_total)],
    ])
    middle = mini_table([
        ["Razlika u ceni", _fmt_plain(razlika_total)],
        ["Ukalkulisan pdv 20%", _fmt_plain(buckets[0.20]["ukalkulisan"])],
        ["Ukalkulisan pdv 10%", _fmt_plain(buckets[0.10]["ukalkulisan"])],
        ["Prodajna vrednost", _fmt_plain(pv_total)],
    ])
    right = mini_table([
        ["Prodajna vrednost 10%", _fmt_plain(buckets[0.10]["pv"])],
        ["Prodajna vrednost 20%", _fmt_plain(buckets[0.20]["pv"])],
    ])

    totals_row = Table(
        [[left, middle, right]],
        colWidths=[60 * mm, 55 * mm, 55 * mm],
    )
    totals_row.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP")]))
    elements.append(totals_row)
    elements.append(Spacer(1, 14 * mm))

    sign_row = Table(
        [["", Paragraph("Sastavio<br/>_______________________", styles["KHeader"]),
          Paragraph("Overava<br/>_______________________", styles["KHeader"])]],
        colWidths=[60 * mm, 55 * mm, 55 * mm],
    )
    elements.append(sign_row)

    doc.build(elements)
    return buf.getvalue()
