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
import logging
import os
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal
from io import BytesIO
from typing import Dict, List, Optional, Tuple
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import KeepTogether, SimpleDocTemplate, Table, TableStyle, Paragraph, Spacer
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont


logger = logging.getLogger(__name__)


# Laid out like the paper form: portrait A4, 190 mm of usable width.
PAGE_MARGIN = 10 * mm
FRAME_PADDING = 6  # reportlab adds this inside the page margins
ITEM_FONT_SIZE = 8.5
MIN_NAME_FONT_SIZE = 7.5
TOTAL_FONT_SIZE = 11
CELL_PADDING = 0.7 * mm
ITEMS_HEADER = [
    "Rb", "Artikal", "Oznaka", "Kolicina", "Nabavna\ncena", "Nabavna\nvrednost",
    "Razlika\nu ceni", "Stopa\nPDV", "Iznos\nPDV", "Prodajna\nVrednost", "Prodajna\ncena",
]
COL_WIDTHS_MM = [7, 50, 11, 19, 15, 16.5, 16, 9, 15, 16.5, 15]
NAME_COL = 1

# Times/Arial on a customer's Windows PC, look-alikes elsewhere. The built-in
# fonts at the end always work, but have no š/č/ć/ž/đ or Cyrillic.
_FONT_CANDIDATES = {
    "KalkSerif": (
        "C:/Windows/Fonts/times.ttf",
        "/usr/share/fonts/liberation/LiberationSerif-Regular.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf",
        "/usr/share/fonts/TTF/DejaVuSerif.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf",
    ),
    "KalkSans": (
        "C:/Windows/Fonts/arial.ttf",
        "/usr/share/fonts/liberation/LiberationSans-Regular.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
        "/usr/share/fonts/TTF/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ),
    "KalkSansBold": (
        "C:/Windows/Fonts/arialbd.ttf",
        "/usr/share/fonts/liberation/LiberationSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
        "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    ),
}
_FONT_FALLBACKS = {"KalkSerif": "Times-Roman", "KalkSans": "Helvetica", "KalkSansBold": "Helvetica-Bold"}


def _register_fonts() -> Tuple[str, str, str]:
    """Names of the (serif, sans, bold sans) fonts to use."""
    registered = pdfmetrics.getRegisteredFontNames()

    def register(name: str) -> str:
        if name in registered:
            return name
        for path in _FONT_CANDIDATES[name]:
            if not os.path.exists(path):
                continue
            try:
                pdfmetrics.registerFont(TTFont(name, path))
                return name
            except Exception as exc:
                logger.warning("Font %s can't be used: %s", path, exc)
        return _FONT_FALLBACKS[name]

    return register("KalkSerif"), register("KalkSans"), register("KalkSansBold")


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
        "name": item.get("item") or "",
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
    """Two decimals, halves rounded up (122.465 -> 122.47) like the paper form."""
    exact = Decimal(f"{n:.6f}")  # drops float noise such as 122.46499999999999
    rounded = exact.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    return f"{rounded if rounded else Decimal('0.00')}"


def _fmt_date(value: Optional[str]) -> str:
    """2026-12-02 -> 02.12.2026; anything else is printed as it is."""
    try:
        return datetime.strptime(str(value or "")[:10], "%Y-%m-%d").strftime("%d.%m.%Y")
    except ValueError:
        return str(value or "")


def _fitting_size(texts: List[str], font: str, size: float, width: float) -> float:
    """The given font size, or a smaller one if the widest text needs it."""
    widest = max((pdfmetrics.stringWidth(t, font, size) for t in texts), default=0)
    return size if widest <= width else size * width / widest


def _items_table(rows: List[Dict], serif: str) -> Table:
    body = [[
        str(r["rb"]), r["name"], r["oznaka"], f"{r['qty']:.3f} Kom",
        _fmt_plain(r["nc"]), _fmt_plain(r["nv"]), _fmt_plain(r["razlika"]),
        f"{int(round(r['rate'] * 100))}",
        _fmt_plain(r["iznos_pdv"]), _fmt_plain(r["pv"]), _fmt_plain(r["pc"]),
    ] for r in rows]

    # One size for every number, small enough for the longest one to fit.
    number_size = min(
        _fitting_size([line[col] for line in body], serif, ITEM_FONT_SIZE, width * mm - 2 * CELL_PADDING)
        for col, width in enumerate(COL_WIDTHS_MM) if col != NAME_COL
    )
    name_width = COL_WIDTHS_MM[NAME_COL] * mm - 2 * CELL_PADDING

    def name_cell(name: str) -> Paragraph:
        # Slightly too long: a bit smaller. Longer than that: wraps to more lines.
        size = max(_fitting_size([name], serif, ITEM_FONT_SIZE, name_width - 0.5), MIN_NAME_FONT_SIZE)
        return Paragraph(escape(name), ParagraphStyle("KName", fontName=serif, fontSize=size, leading=ITEM_FONT_SIZE + 1))

    data = [ITEMS_HEADER] + [
        [name_cell(cell) if col == NAME_COL else cell for col, cell in enumerate(line)] for line in body
    ]
    table = Table(data, colWidths=[w * mm for w in COL_WIDTHS_MM], repeatRows=1)
    table.setStyle(TableStyle([
        ("FONTNAME", (0, 0), (-1, -1), serif),
        ("FONTSIZE", (0, 0), (-1, 0), ITEM_FONT_SIZE),
        ("LEADING", (0, 0), (-1, 0), ITEM_FONT_SIZE + 0.5),
        ("FONTSIZE", (0, 1), (-1, -1), number_size),
        ("LEADING", (0, 1), (-1, -1), ITEM_FONT_SIZE + 1),
        ("ALIGN", (0, 1), (0, -1), "CENTER"),
        ("ALIGN", (2, 0), (2, -1), "CENTER"),
        ("ALIGN", (3, 0), (-1, -1), "RIGHT"),
        ("ALIGN", (7, 0), (7, -1), "CENTER"),
        ("VALIGN", (0, 0), (-1, 0), "BOTTOM"),
        ("VALIGN", (0, 1), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), CELL_PADDING),
        ("RIGHTPADDING", (0, 0), (-1, -1), CELL_PADDING),
        ("TOPPADDING", (0, 0), (-1, -1), 1),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 1.5),
        ("BOX", (0, 0), (-1, 0), 0.8, colors.black),
        ("LINEBELOW", (0, -1), (-1, -1), 0.6, colors.black),
    ]))
    return table


def _totals_table(rows: List[Dict], serif: str, sans: str, sans_bold: str) -> Table:
    """Totals bucketed by VAT rate, with the signature lines on the right."""
    def total(key: str, rate: Optional[float] = None) -> float:
        return sum(r[key] for r in rows if rate is None or r["rate"] == rate)

    left = [
        ("Fakturna vrednost", total("fakturna")),
        ("Predhodni pdv 20%", total("predhodni_pdv", 0.20)),
        ("Predhodni pdv 10%", total("predhodni_pdv", 0.10)),
        ("Svega predhodni pdv", total("predhodni_pdv")),
        ("Neto fakturna vrednost", total("nv")),
    ]
    middle = [
        ("Razlika u ceni", total("razlika")),
        ("Ukalkulisan pdv 20%", total("iznos_pdv", 0.20)),
        ("Ukalkulisan pdv 10%", total("iznos_pdv", 0.10)),
        ("Svega ukalkulisan pdv", total("iznos_pdv")),
        ("Prodajna vrednost", total("pv")),
    ]
    right = [
        ("Prodajna vrednost 10%", _fmt_plain(total("pv", 0.10))),
        ("Prodajna vrednost 20%", _fmt_plain(total("pv", 0.20))),
        ("", ""),
        ("Sastavio", "Overava"),
        ("", ""),
    ]
    data = [
        [l[0], _fmt_plain(l[1]), "", m[0], _fmt_plain(m[1]), "", r[0], "", r[1]]
        for l, m, r in zip(left, middle, right)
    ]
    widths = [34, 26, 5, 33, 26, 6, 26, 8, 26]
    amounts = [text for line in data for text in (line[1], line[4])] + [data[0][8], data[1][8]]
    amount_size = _fitting_size(amounts, sans_bold, TOTAL_FONT_SIZE, 24 * mm)

    table = Table(data, colWidths=[w * mm for w in widths], rowHeights=[5 * mm] * 5)
    style = [
        ("FONT", (0, 0), (-1, -1), serif, ITEM_FONT_SIZE + 0.5),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 0),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
        ("LINEBELOW", (0, 4), (4, 4), 0.6, colors.black),
        ("FONT", (6, 3), (8, 3), sans, 10),
        ("ALIGN", (6, 3), (8, 3), "CENTER"),
        ("LINEBELOW", (6, 4), (6, 4), 0.6, colors.black),
        ("LINEBELOW", (8, 4), (8, 4), 0.6, colors.black),
    ]
    for col, last_row in ((1, 4), (4, 4), (8, 1)):
        style.append(("FONT", (col, 0), (col, last_row), sans_bold, amount_size))
        style.append(("ALIGN", (col, 0), (col, last_row), "RIGHT"))
    table.setStyle(TableStyle(style))
    return table


def generate_kalkulacija(header: Dict, items: List[Dict], store: Optional[Dict] = None) -> bytes:
    """
    header: an `invoice` table row - needs id, invoice (doc number), date, supplier.
    items: `invoice_data` rows for that invoice - item, price, quantity, total,
           item_id, purchase_price, vat_rate.
    store: name and address to print; see store_settings.store_details().

    Returns the rendered PDF as bytes.
    """
    store = store or {}
    serif, sans, sans_bold = _register_fonts()
    rows = [_row_calc({**raw, "_rb": idx}) for idx, raw in enumerate(items, 1)]

    store_style = ParagraphStyle("KStore", fontName=sans, fontSize=10, leading=12, rightIndent=25 * mm)
    title_style = ParagraphStyle("KTitle", fontName=serif, fontSize=21, leading=25)
    document_style = ParagraphStyle("KDocument", fontName=sans, fontSize=10, leading=13)
    gap = "&nbsp;" * 4

    def page_number(canvas, doc) -> None:
        canvas.setFont(sans, 9)
        canvas.drawRightString(A4[0] - PAGE_MARGIN, A4[1] - PAGE_MARGIN - 9, f"Strana: {doc.page}")

    buf = BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=PAGE_MARGIN - FRAME_PADDING,
        rightMargin=PAGE_MARGIN - FRAME_PADDING,
        topMargin=PAGE_MARGIN - FRAME_PADDING,
        bottomMargin=PAGE_MARGIN - FRAME_PADDING,
        title=f"Kalkulacija cena br. {header.get('id', '')}",
    )
    doc.build([
        Paragraph(
            f"{escape(store.get('name') or '')}<br/>{escape(store.get('address') or '')}", store_style
        ),
        Spacer(1, 6 * mm),
        Paragraph(f"KALKULACIJA CENA Br. {header.get('id', '')}", title_style),
        Spacer(1, 3 * mm),
        Paragraph(
            f"Po dokumentu: {escape(str(header.get('invoice') or ''))}{gap}"
            f"Datum: {escape(_fmt_date(header.get('date')))}{gap}"
            f"Dobavljač: {escape(header.get('supplier') or '-')}",
            document_style,
        ),
        Spacer(1, 1.5 * mm),
        _items_table(rows, serif),
        Spacer(1, 3 * mm),
        KeepTogether(_totals_table(rows, serif, sans, sans_bold)),
    ], onFirstPage=page_number, onLaterPages=page_number)
    return buf.getvalue()
