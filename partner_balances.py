"""Overview of every partner's balance ("Kartica kupaca / dobavljaca"),
sorted by debt. The per-partner numbers come from the same ledger the single
card shows (pos_api.py's _build_partner_ledger, passed in as `ledger_for`),
so a row here always agrees with the card it summarises."""
from typing import Callable, Dict, List, Literal, Optional

from pos_db_layer import sr_sort_key

PartnerKind = Literal["customers", "suppliers", "all"]
LedgerBuilder = Callable[[Optional[Dict], Optional[Dict]], Dict]


def _row(kind: PartnerKind, customer: Optional[Dict], supplier: Optional[Dict], ledger: Dict) -> Dict:
    partner = (supplier if kind == "suppliers" else customer) or supplier or {}
    # A balance carried over from a closed year has no detail rows; it is
    # added to its own side so Duguje - Potrazuje always equals Saldo.
    opening = ledger["opening_balance"]
    return {
        "customer_id": customer["id"] if customer else None,
        "supplier_id": supplier["id"] if supplier else None,
        "name": partner.get("company_name") or partner.get("name") or "",
        "pib": partner.get("pib") or "",
        "duguje": round(ledger["total_duguje"] + max(opening, 0), 2),
        "potrazuje": round(ledger["total_potrazuje"] + max(-opening, 0), 2),
        "saldo": round(ledger["closing_balance"], 2),
    }


def _pairs(kind: PartnerKind, customers: List[Dict], suppliers: List[Dict]) -> List[tuple]:
    """(customer, supplier) pairs to list. A company that is both (same PIB)
    is one pair, and nobody is paired twice, so totals never double-count."""
    primary, other = (suppliers, customers) if kind == "suppliers" else (customers, suppliers)
    unmatched = {p["id"]: p for p in other}
    pairs = []
    for partner in primary:
        pib = partner.get("pib")
        match = next((o for o in unmatched.values() if pib and o.get("pib") == pib), None)
        if match:
            del unmatched[match["id"]]
        pairs.append((match, partner) if kind == "suppliers" else (partner, match))
    if kind == "all":
        pairs.extend((None, s) for s in unmatched.values())
    return pairs


def build_partner_balances(
    kind: PartnerKind, customers: List[Dict], suppliers: List[Dict], ledger_for: LedgerBuilder,
) -> Dict:
    """Largest debt first: what they owe us for customers (and the combined
    list, which therefore ends with the suppliers we owe most), what we owe
    them for suppliers."""
    rows = [_row(kind, c, s, ledger_for(c, s)) for c, s in _pairs(kind, customers, suppliers)]
    direction = 1 if kind == "suppliers" else -1
    rows = sorted(rows, key=lambda r: (direction * r["saldo"], sr_sort_key(r["name"])))
    return {
        "rows": rows,
        "total_duguje": round(sum(r["duguje"] for r in rows), 2),
        "total_potrazuje": round(sum(r["potrazuje"] for r in rows), 2),
        "total_saldo": round(sum(r["saldo"] for r in rows), 2),
    }
