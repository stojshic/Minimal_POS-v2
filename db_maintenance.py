"""
Interactive database maintenance CLI, run locally at a buyer's site:

1. "Obrisi test podatke" - wipe out whatever test data was entered while
   trying out the app, before going live.
2. "Otvori novu godinu" - on (or after) January 1st, carry forward every
   customer's/supplier's Kartica balance as this year's opening balance,
   then clear out last year's sales/payments/invoices detail history.

No HTTP server, no auth - whoever runs this already has filesystem access
to data.db. Run with `python db_maintenance.py`.
"""
import os
import sys
import zipfile
from datetime import datetime, date, timedelta
from typing import Optional

import app_paths
from config import STORE_CONFIG
from pos_db_layer import (
    Database,
    UnifiedSalesRepository,
    CustomerRepository,
    CustomerPaymentRepository,
    SupplierRepository,
    SupplierPaymentRepository,
    InvoiceRepository,
    RefundRepository,
    serbian_date_to_iso,
)

IS_RESTAURANT = STORE_CONFIG.get("store_type") == "restaurant"

# Directories never worth including in a "whole project" backup zip - build
# output, caches, VCS metadata, and the backups folder itself (would nest
# forever otherwise). ".claude" is this repo's own worktree/agent scratch
# space, not part of the shipped app.
ZIP_EXCLUDE_DIRS = {".venv", "node_modules", "dist", "__pycache__", ".git", "backups", ".claude"}


def _project_root() -> str:
    return os.path.dirname(os.path.abspath(__file__))


def backup_full_project(db: Database) -> Optional[str]:
    """Zips the whole project folder into <data_dir>/backups/full_backup_<ts>.zip.
    Uses Database.backup()'s safe SQLite-API snapshot for data.db itself
    (instead of zipping the live file directly, which could be mid-write),
    substituted into the zip under the same relative path. Returns the zip
    path, or None if anything failed - callers must abort on None, never
    proceed with a destructive step without a confirmed-good backup."""
    project_root = _project_root()
    backups_dir = os.path.join(app_paths.data_dir(), "backups")
    os.makedirs(backups_dir, exist_ok=True)
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    zip_path = os.path.join(backups_dir, f"full_backup_{timestamp}.zip")

    ok, result = db.backup(backups_dir)
    if not ok:
        print(f"  GRESKA: baza nije mogla da se bekapuje bezbedno ({result}). Prekidam.")
        return None
    db_snapshot_path = result.split(" (")[0]
    db_rel_path = os.path.relpath(db.db_path, project_root)

    try:
        with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
            for root, dirs, files in os.walk(project_root):
                dirs[:] = [d for d in dirs if d not in ZIP_EXCLUDE_DIRS]
                for fname in files:
                    fpath = os.path.join(root, fname)
                    if os.path.abspath(fpath) == os.path.abspath(zip_path):
                        continue
                    arcname = os.path.relpath(fpath, project_root)
                    if arcname == db_rel_path:
                        continue  # swapped for the safe snapshot below
                    zf.write(fpath, arcname)
            zf.write(db_snapshot_path, db_rel_path)
        size_mb = os.path.getsize(zip_path) / (1024 * 1024)
        print(f"  Backup kreiran: {zip_path} ({size_mb:.1f} MB)")
        return zip_path
    except Exception as e:
        print(f"  GRESKA pri pravljenju zip backup-a: {e}")
        return None


def _confirm(prompt: str) -> bool:
    return input(f"{prompt} [da/ne]: ").strip().lower() in ("da", "d", "yes", "y")


def _count(db: Database, sql: str) -> int:
    with db.get_connection() as conn:
        cur = conn.cursor()
        cur.execute(sql)
        return cur.fetchone()[0]


# ============================================================
# Menu 1 - "Obrisi test podatke"
# ============================================================

def _delete_sales(cursor):
    cursor.execute("DELETE FROM fiscal_invoices")
    cursor.execute("DELETE FROM refunds")
    cursor.execute("DELETE FROM sold_items")
    cursor.execute("DELETE FROM sales")


def _delete_customers(cursor):
    cursor.execute("DELETE FROM customer_payments")
    cursor.execute("DELETE FROM customers")


def _delete_suppliers(cursor):
    cursor.execute("DELETE FROM supplier_payments")
    cursor.execute("DELETE FROM suppliers")


def _delete_invoices(cursor):
    cursor.execute("DELETE FROM invoice_data")
    cursor.execute("DELETE FROM invoice")


def _delete_inventory(cursor):
    cursor.execute("DELETE FROM stock_adjustments")
    cursor.execute("DELETE FROM price_history")
    cursor.execute("DELETE FROM inventory")


def _delete_tables(cursor):
    cursor.execute("DELETE FROM table_orders")
    cursor.execute("DELETE FROM table_sessions")
    cursor.execute("DELETE FROM kitchen_log")


def _delete_legacy(cursor):
    cursor.execute("DELETE FROM customer_invoice_items")
    cursor.execute("DELETE FROM customer_invoices")
    cursor.execute("DELETE FROM payments")
    cursor.execute("DELETE FROM receipts")


def _cleanup_groups(db: Database):
    groups = [
        {
            "key": "sales", "label": "Sve prodaje (racuni, fiskalni dokumenti, povracaji)",
            "count_sql": "SELECT COUNT(*) FROM sales", "delete": _delete_sales,
            "warning": "Ne vraca zalihe koje su te prodaje vec umanjile - masovno brisanje ne moze "
                       "razumno da simulira pojedinacni povracaj robe na stanje.",
        },
        {
            "key": "customers", "label": "Sve kupce (i Karticu kupca)",
            "count_sql": "SELECT COUNT(*) FROM customers", "delete": _delete_customers,
            "warning": "Brise i celu istoriju Kartice kupca (dugovanja/uplate/kreditni saldo).",
        },
        {
            "key": "suppliers", "label": "Sve dobavljace (i Karticu dobavljaca)",
            "count_sql": "SELECT COUNT(*) FROM suppliers", "delete": _delete_suppliers,
            "warning": "Brise i celu istoriju Kartice dobavljaca (dugovanja/uplate).",
        },
        {
            "key": "invoices", "label": "Sve prijemnice/fakture robe",
            "count_sql": "SELECT COUNT(*) FROM invoice", "delete": _delete_invoices,
            "warning": None,
        },
        {
            "key": "inventory", "label": "Zalihe/artikli (NE preporucuje se za obicno ciscenje)",
            "count_sql": "SELECT COUNT(*) FROM inventory", "delete": _delete_inventory,
            "warning": "Brise sve artikle i njihovu istoriju korekcija zaliha.",
        },
        {
            "key": "legacy", "label": "Ostalo (legacy, vise se ne koristi nigde u aplikaciji)",
            "count_sql": "SELECT (SELECT COUNT(*) FROM payments) + (SELECT COUNT(*) FROM receipts) "
                         "+ (SELECT COUNT(*) FROM customer_invoices)",
            "delete": _delete_legacy, "warning": None,
        },
    ]
    if IS_RESTAURANT:
        groups.insert(5, {
            "key": "tables", "label": "Restoran: resetuj stolove (ostavlja definicije stolova)",
            "count_sql": "SELECT COUNT(*) FROM table_sessions", "delete": _delete_tables,
            "warning": None,
        })
    return groups


def run_cleanup_menu(db: Database):
    groups = _cleanup_groups(db)
    print("\n=== Obrisi test podatke ===")
    for idx, g in enumerate(groups, start=1):
        n = _count(db, g["count_sql"])
        print(f"  {idx}. {g['label']}  ({n} red(ova))")

    raw = input("\nUnesite brojeve grupa za brisanje, odvojene zarezom (npr. 1,2): ").strip()
    if not raw:
        print("Nista nije izabrano, prekidam.")
        return
    try:
        chosen_idx = sorted({int(x.strip()) for x in raw.split(",") if x.strip()})
    except ValueError:
        print("Neispravan unos, prekidam.")
        return
    chosen = [groups[i - 1] for i in chosen_idx if 1 <= i <= len(groups)]
    if not chosen:
        print("Nista nije izabrano, prekidam.")
        return

    print("\nIzabrano za brisanje:")
    for g in chosen:
        print(f"  - {g['label']}")
        if g["warning"]:
            print(f"    NAPOMENA: {g['warning']}")

    if not _confirm("\nOvo je nepovratno (nakon backup-a). Da li zelite da nastavite?"):
        print("Otkazano.")
        return

    print("\nPravim bezbednosnu kopiju pre brisanja...")
    if backup_full_project(db) is None:
        print("Backup nije uspeo - brisanje OTKAZANO radi sigurnosti.")
        return

    with db.get_connection() as conn:
        cursor = conn.cursor()
        for g in chosen:
            g["delete"](cursor)

    print("\nGotovo. Obrisane grupe:")
    for g in chosen:
        print(f"  - {g['label']}")


# ============================================================
# Menu 2 - "Otvori novu godinu"
# ============================================================

def _customer_balance_delta(unified_repo: UnifiedSalesRepository, payment_repo: CustomerPaymentRepository,
                             customer_id: int, cutoff: str, refund_repo: RefundRepository) -> float:
    """Net Duguje-Potrazuje across every entry dated on/before cutoff - the
    same entry math as pos_api.py's _build_partner_ledger uses for a
    customer, minus that function's own opening_balance carry-forward
    (added separately by the caller, so the two additions don't double up)."""
    delta = 0.0
    for row in unified_repo.get_sales_with_items_by_customer(customer_id):
        sale = row["sale"]
        if sale["payment_type"] != "wire_transfer":
            continue
        if sale["created_at"][:10] <= cutoff:
            delta += sale["total_amount"]
        if sale.get("paid") and sale.get("paid_at") and sale["paid_at"][:10] <= cutoff:
            delta -= sale["total_amount"]
    for p in payment_repo.get_all(customer_id):
        if p["payment_date"][:10] <= cutoff:
            delta -= p["amount"]

    # Loyalty/sponsor sales - goods given away now, debt collected later.
    # sponsor_buyer_id-linked, never customer_id-linked (see sell_items),
    # so these need their own fetch rather than falling out of the
    # wire-transfer loop above - otherwise a loyalty buyer's outstanding
    # debt would be silently dropped when run_rollover deletes these sales
    # rows right after this delta is computed, instead of carried forward
    # into opening_balance like wire-transfer debt is.
    for row in unified_repo.get_sales_with_items_by_sponsor_buyer(customer_id):
        sale = row["sale"]
        if sale["created_at"][:10] <= cutoff:
            delta += sale["total_amount"]
    for adj in refund_repo.get_sponsor_adjustments_for_buyer(customer_id):
        if adj["created_at"][:10] <= cutoff:
            delta -= adj["refund_amount"]

    return delta


def _supplier_balance_delta(invoice_repo: InvoiceRepository, payment_repo: SupplierPaymentRepository,
                             supplier_name: str, supplier_id: int, cutoff: str) -> float:
    """Supplier-side mirror of _customer_balance_delta - see _build_partner_ledger."""
    delta = 0.0
    for inv in invoice_repo.get_invoices_for_supplier(supplier_name):
        if serbian_date_to_iso(inv["header"]["date"]) <= cutoff:
            delta += inv["total"]
    for p in payment_repo.get_all(supplier_id):
        if p["payment_date"][:10] <= cutoff:
            delta -= p["amount"]
    return delta


def run_rollover(db: Database):
    print("\n=== Otvori novu godinu ===")
    last_dec_31 = date(date.today().year - 1, 12, 31)
    raw = input(f"Datum preseka (YYYY-MM-DD) [{last_dec_31.isoformat()}]: ").strip()
    cutoff = raw or last_dec_31.isoformat()
    try:
        datetime.strptime(cutoff, "%Y-%m-%d")
    except ValueError:
        print("Neispravan format datuma, prekidam.")
        return

    if not _confirm(
        f"\nOvo ce preneti stanje Kartice kupca/dobavljaca na dan {cutoff} kao pocetno stanje nove "
        f"godine, pa obrisati sve prodaje/uplate/fakture na ili pre tog datuma. Da li zelite da nastavite?"
    ):
        print("Otkazano.")
        return

    print("\nPravim bezbednosnu kopiju pre obrade...")
    if backup_full_project(db) is None:
        print("Backup nije uspeo - prenos godine OTKAZAN radi sigurnosti.")
        return

    customer_repo = CustomerRepository(db)
    customer_payment_repo = CustomerPaymentRepository(db)
    supplier_repo = SupplierRepository(db)
    supplier_payment_repo = SupplierPaymentRepository(db)
    invoice_repo = InvoiceRepository(db)
    unified_repo = UnifiedSalesRepository(db)
    refund_repo = RefundRepository(db)

    customer_updates = []
    for c in customer_repo.get_all(include_loyalty=True):
        delta = _customer_balance_delta(unified_repo, customer_payment_repo, c["id"], cutoff, refund_repo)
        customer_updates.append((c["id"], (c.get("opening_balance") or 0) + delta))

    supplier_updates = []
    for s in supplier_repo.get_all():
        delta = _supplier_balance_delta(invoice_repo, supplier_payment_repo, s["name"], s["id"], cutoff)
        supplier_updates.append((s["id"], (s.get("opening_balance") or 0) + delta))

    with db.get_connection() as conn:
        cursor = conn.cursor()

        for customer_id, new_balance in customer_updates:
            cursor.execute("UPDATE customers SET opening_balance = ? WHERE id = ?", (new_balance, customer_id))
        for supplier_id, new_balance in supplier_updates:
            cursor.execute("UPDATE suppliers SET opening_balance = ? WHERE id = ?", (new_balance, supplier_id))

        cursor.execute("SELECT id FROM sales WHERE DATE(created_at) <= ?", (cutoff,))
        sale_ids = [row[0] for row in cursor.fetchall()]
        if sale_ids:
            placeholders = ",".join("?" * len(sale_ids))
            cursor.execute(f"DELETE FROM fiscal_invoices WHERE sale_id IN ({placeholders})", sale_ids)
            cursor.execute(f"DELETE FROM refunds WHERE original_sale_id IN ({placeholders})", sale_ids)
            cursor.execute(f"DELETE FROM sold_items WHERE sale_id IN ({placeholders})", sale_ids)
            cursor.execute(f"DELETE FROM sales WHERE id IN ({placeholders})", sale_ids)

        cursor.execute("DELETE FROM customer_payments WHERE DATE(payment_date) <= ?", (cutoff,))
        cursor.execute("DELETE FROM supplier_payments WHERE DATE(payment_date) <= ?", (cutoff,))

        # invoice.date is stored 'DD.MM.YYYY' (display format, not ISO) -
        # can't be filtered with SQLite's DATE(), so convert and compare here.
        cursor.execute("SELECT id, date FROM invoice")
        invoice_ids = [row[0] for row in cursor.fetchall() if serbian_date_to_iso(row[1]) <= cutoff]
        if invoice_ids:
            placeholders = ",".join("?" * len(invoice_ids))
            cursor.execute(f"DELETE FROM invoice_data WHERE invoice_id IN ({placeholders})", invoice_ids)
            cursor.execute(f"DELETE FROM invoice WHERE id IN ({placeholders})", invoice_ids)

        cursor.execute("DELETE FROM stock_adjustments WHERE DATE(created_at) <= ?", (cutoff,))

    print(f"\nGotovo. Presek na {cutoff}:")
    print(f"  - {len(customer_updates)} kupaca - pocetno stanje upisano")
    print(f"  - {len(supplier_updates)} dobavljaca - pocetno stanje upisano")
    print(f"  - {len(sale_ids)} prodaja obrisano (sa pratecim stavkama/fiskalnim dokumentima/povracajima)")
    print(f"  - {len(invoice_ids)} prijemnica obrisano")
    print("  - Zalihe, sifrarnik kupaca/dobavljaca, korisnici, kategorije i podesavanja su netaknuti.")


# ============================================================
# Main menu
# ============================================================

def main():
    db = Database()
    print(f"Baza: {db.db_path}")
    while True:
        print("\n=== Odrzavanje baze ===")
        print("  1. Obrisi test podatke")
        print("  2. Otvori novu godinu")
        print("  0. Izlaz")
        choice = input("Izbor: ").strip()
        if choice == "1":
            run_cleanup_menu(db)
        elif choice == "2":
            run_rollover(db)
        elif choice == "0":
            break
        else:
            print("Nepoznat izbor.")


if __name__ == "__main__":
    main()
