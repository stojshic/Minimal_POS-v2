"""
Database layer for POS system
Handles all database operations with clean interfaces
"""
import json
import sqlite3
import shutil
import os
import threading
from contextlib import contextmanager
from typing import List, Optional, Dict, Any, Tuple
from datetime import datetime

import app_paths
import update_backup
from config import STORE_CONFIG, SHOP_DEFAULT_CATEGORIES, RESTAURANT_CATEGORIES


# Folds Serbian Cyrillic and Latin-diacritic spellings of the same word onto
# a common ASCII-ish form, so a search typed in plain Latin (e.g. from the
# on-screen keyboard, which has no Cyrillic or diacritic keys) matches item
# names stored in either script or spelling: ц/ћ/ч/č/ć all fold to "c", ж/ž
# to "z", ђ/đ to "d", ш/š to "s", and so on for the rest of the alphabet.
_CYRILLIC_FOLD = {
    "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "ђ": "d", "е": "e",
    "ж": "z", "з": "z", "и": "i", "ј": "j", "к": "k", "л": "l", "љ": "lj",
    "м": "m", "н": "n", "њ": "nj", "о": "o", "п": "p", "р": "r", "с": "s",
    "т": "t", "ћ": "c", "у": "u", "ф": "f", "х": "h", "ц": "c", "ч": "c",
    "џ": "dz", "ш": "s",
}
_LATIN_DIACRITIC_FOLD = {"č": "c", "ć": "c", "đ": "d", "š": "s", "ž": "z"}
_SR_FOLD = {**_CYRILLIC_FOLD, **_LATIN_DIACRITIC_FOLD}


def fold_sr_text(text: Optional[str]) -> str:
    """Normalizes a Serbian Cyrillic or Latin string for script/diacritic-
    insensitive matching - see _SR_FOLD. Registered as a SQLite function
    (see Database.get_connection) so item-name search can compare both the
    column and the search term through it."""
    if not text:
        return ""
    # "dj" is the common ASCII spelling of đ, so it folds the same way.
    return "".join(_SR_FOLD.get(ch, ch) for ch in text.lower()).replace("dj", "d")


def sifra_key(sifra: Optional[str]) -> str:
    """Two item codes are the same code when their keys match: letters are
    compared like in search, and leading zeros of a number don't count, so
    typing 4 finds 00004. Registered as a SQLite function."""
    key = fold_sr_text(sifra).strip()
    return (key.lstrip("0") or "0") if key.isdigit() else key


# Letters with a diacritic sort right after their plain letter ("~" is after
# "z"), so both scripts follow the Serbian alphabet: c, č, ć, d, đ, ... z, ž.
_SR_SORT = {
    **_CYRILLIC_FOLD,
    "č": "c~", "ч": "c~", "ć": "c~~", "ћ": "c~~", "đ": "d~", "ђ": "d~",
    "š": "s~", "ш": "s~", "ž": "z~", "ж": "z~", "џ": "dz~",
}


def sr_sort_key(text: Optional[str]) -> str:
    """Serbian alphabetical order, ignoring case. Registered in SQLite as
    sr_sort, because its own ORDER BY puts Č, Ć, Š, Ž and Đ after Z."""
    return "".join(_SR_SORT.get(ch, ch) for ch in (text or "").lower())


def fold_like(term: str) -> str:
    """LIKE pattern for a fold_sr() comparison: '%folded term%'."""
    return f"%{fold_sr_text(term)}%"


def serbian_date_to_iso(date_str: str) -> str:
    """invoice.date is stored 'DD.MM.YYYY' (InvoicePage.tsx's isoToSerbianDate
    writes it that way for display) - never ISO. Anything that needs to
    compare or sort it against other dates (Kartica dobavljaca's ledger,
    db_maintenance.py's year-rollover cutoff) must convert it first. Returns
    the input unchanged if it doesn't look like that format."""
    parts = date_str.split(".")
    if len(parts) != 3:
        return date_str
    day, month, year = parts
    return f"{year}-{month.zfill(2)}-{day.zfill(2)}"


class Database:
    """Main database handler with context manager support"""

    _startup_lock = threading.Lock()

    def __init__(self, db_path: Optional[str] = None):
        self.db_path = db_path or os.path.join(app_paths.data_dir(), "data.db")
        # One at a time: requests arriving together right after a start each
        # get here, and must not copy or upgrade the database side by side.
        with self._startup_lock:
            backed_up = update_backup.backup_before_update(self.db_path)
            self.initialize_tables()
            if backed_up:
                with self.get_connection() as conn:
                    update_backup.record_version(conn)

    @contextmanager
    def get_connection(self):
        """Context manager for database connections"""
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row  # Returns dict-like rows
        conn.create_function("fold_sr", 1, fold_sr_text)
        conn.create_function("sifra_key", 1, sifra_key)
        conn.create_function("sr_sort", 1, sr_sort_key)
        try:
            yield conn
            conn.commit()
        except Exception as e:
            conn.rollback()
            raise e
        finally:
            conn.close()

    @staticmethod
    def _keep_one_open_session_per_table(cursor) -> None:
        """Two requests opening a table at the same moment used to create two
        open sessions, and the floor plan could read the empty one and show
        an occupied table as free. Joins any such pair into the oldest
        session, then has the database refuse a second one."""
        cursor.execute("""
            SELECT extra.id, MIN(keep.id)
            FROM table_sessions extra
            JOIN table_sessions keep
              ON keep.table_id = extra.table_id AND keep.status = 'open' AND keep.id < extra.id
            WHERE extra.status = 'open'
            GROUP BY extra.id
        """)
        for extra_id, keep_id in cursor.fetchall():
            cursor.execute("UPDATE table_orders SET session_id = ? WHERE session_id = ?", (keep_id, extra_id))
            cursor.execute("DELETE FROM table_sessions WHERE id = ?", (extra_id,))
            cursor.execute(
                """UPDATE table_sessions SET total_amount =
                       (SELECT COALESCE(SUM(total_price), 0) FROM table_orders WHERE session_id = ?)
                   WHERE id = ?""",
                (keep_id, keep_id)
            )
        cursor.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_one_open_session_per_table "
            "ON table_sessions(table_id) WHERE status = 'open'"
        )

    def backup(self, backup_dir: Optional[str] = None) -> Tuple[bool, str]:
        """
        Create a backup of the database.

        Args:
            backup_dir: Directory to store backups

        Returns:
            (success, filepath or error message)
        """
        backup_dir = backup_dir or os.path.join(app_paths.data_dir(), "backups")
        try:
            # Create backup directory if it doesn't exist
            os.makedirs(backup_dir, exist_ok=True)

            # Generate backup filename with timestamp
            timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
            backup_filename = f"data_backup_{timestamp}.db"
            backup_path = os.path.join(backup_dir, backup_filename)

            # Use SQLite's backup API for safe backup
            with sqlite3.connect(self.db_path) as source:
                with sqlite3.connect(backup_path) as dest:
                    source.backup(dest)

            # Verify backup was created
            if os.path.exists(backup_path):
                size_kb = os.path.getsize(backup_path) / 1024
                return True, f"{backup_path} ({size_kb:.1f} KB)"

            return False, "Backup file was not created"

        except Exception as e:
            return False, str(e)

    def get_backup_list(self, backup_dir: Optional[str] = None) -> List[Dict[str, Any]]:
        """Get list of existing backups"""
        backup_dir = backup_dir or os.path.join(app_paths.data_dir(), "backups")
        backups = []
        if os.path.exists(backup_dir):
            for filename in os.listdir(backup_dir):
                if filename.endswith('.db') and filename.startswith('data_backup_'):
                    filepath = os.path.join(backup_dir, filename)
                    stat = os.stat(filepath)
                    backups.append({
                        'filename': filename,
                        'path': filepath,
                        'size_kb': stat.st_size / 1024,
                        'created_at': datetime.fromtimestamp(stat.st_mtime).strftime("%Y-%m-%d %H:%M:%S")
                    })
        # Sort by newest first
        backups.sort(key=lambda x: x['created_at'], reverse=True)
        return backups

    def restore_from_backup(self, backup_path: str) -> Tuple[bool, str]:
        """
        Restore database from a backup file.

        WARNING: This will overwrite the current database!

        Args:
            backup_path: Path to the backup file

        Returns:
            (success, message)
        """
        try:
            if not os.path.exists(backup_path):
                return False, "Backup file not found"

            # First create a backup of current state
            self.backup()

            # Copy backup over current database
            shutil.copy2(backup_path, self.db_path)

            return True, "Database restored successfully"

        except Exception as e:
            return False, str(e)

    def initialize_tables(self):
        """Create all necessary tables"""
        with self.get_connection() as conn:
            cursor = conn.cursor()

            # Users table
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS users (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    username TEXT NOT NULL UNIQUE,
                    password_hash TEXT NOT NULL,
                    full_name TEXT NOT NULL,
                    role TEXT NOT NULL,
                    is_active INTEGER DEFAULT 1,
                    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                    last_login TEXT
                )
            """)

            # Migration: Add pin_hash column if it doesn't exist - a
            # bcrypt-hashed short PIN for fast cashier login/switching.
            # NULL means PIN login is disabled for that account. Admin
            # accounts are never allowed to have one set (enforced in the API).
            cursor.execute("PRAGMA table_info(users)")
            user_columns = [col[1] for col in cursor.fetchall()]
            if 'pin_hash' not in user_columns:
                cursor.execute("ALTER TABLE users ADD COLUMN pin_hash TEXT")

            # Add default admin user if table is empty
            cursor.execute("SELECT COUNT(*) FROM users")
            if cursor.fetchone()[0] == 0:
                import bcrypt
                # Default admin password: "admin123" (should be changed after first login!)
                default_password = bcrypt.hashpw("admin123".encode(), bcrypt.gensalt()).decode()
                cursor.execute("""
                    INSERT INTO users (username, password_hash, full_name, role)
                    VALUES (?, ?, ?, ?)
                """, ("admin", default_password, "Administrator", "admin"))
                conn.commit()

            # Inventory table
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS inventory (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    item TEXT NOT NULL,
                    barcode TEXT UNIQUE,
                    price REAL NOT NULL,
                    quantity REAL NOT NULL,
                    vat_rate REAL DEFAULT 0.20,
                    item_type TEXT DEFAULT 'other',
                    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
                )
            """)

            # Migration: Add item_type column if it doesn't exist
            cursor.execute("PRAGMA table_info(inventory)")
            columns = [col[1] for col in cursor.fetchall()]
            if 'item_type' not in columns:
                cursor.execute("ALTER TABLE inventory ADD COLUMN item_type TEXT DEFAULT 'other'")
            # Migration: item code the seller picks (šifra)
            if 'sifra' not in columns:
                cursor.execute("ALTER TABLE inventory ADD COLUMN sifra TEXT")
            
            # Sold items table (linked to sales table after Phase 2)
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS sold_items (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    sale_id INTEGER,
                    item_id INTEGER,
                    item TEXT NOT NULL,
                    item_price REAL NOT NULL,
                    quantity REAL NOT NULL,
                    vat_rate REAL DEFAULT 0.20,
                    total REAL NOT NULL,
                    time TEXT,
                    amount_paid REAL,
                    change_given REAL DEFAULT 0,
                    FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE,
                    FOREIGN KEY (item_id) REFERENCES inventory(id)
                )
            """)

            # Migration: Add new columns to sold_items if they don't exist
            cursor.execute("PRAGMA table_info(sold_items)")
            columns = [col[1] for col in cursor.fetchall()]
            if 'sale_id' not in columns:
                cursor.execute("ALTER TABLE sold_items ADD COLUMN sale_id INTEGER REFERENCES sales(id)")
            if 'item_id' not in columns:
                cursor.execute("ALTER TABLE sold_items ADD COLUMN item_id INTEGER REFERENCES inventory(id)")
            if 'vat_rate' not in columns:
                cursor.execute("ALTER TABLE sold_items ADD COLUMN vat_rate REAL DEFAULT 0.20")

            # Payment records table
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS payments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                sale_id INTEGER NOT NULL,
                payment_type TEXT NOT NULL,
                amount REAL NOT NULL,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (sale_id) REFERENCES sold_items(id) ON DELETE CASCADE
                )
            """)

            # Receipts table (for storing receipt copies)
            # NOTE: This table will be deprecated after migration to unified sales table
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS receipts (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    sale_id INTEGER NOT NULL,
                    receipt_number INTEGER NOT NULL,
                    receipt_text TEXT NOT NULL,
                    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (sale_id) REFERENCES sold_items(id) ON DELETE CASCADE
                )
            """)

            # Unified sales table - Phase 1 of DB refactoring
            # This table consolidates payments, receipts, and customer_invoices
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS sales (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    receipt_number INTEGER NOT NULL,
                    customer_id INTEGER,
                    invoice_number TEXT,
                    payment_type TEXT NOT NULL,
                    cash_amount REAL DEFAULT 0,
                    card_amount REAL DEFAULT 0,
                    amount_tendered REAL DEFAULT 0,
                    change_given REAL DEFAULT 0,
                    total_amount REAL NOT NULL,
                    vat_amount REAL NOT NULL,
                    receipt_text TEXT,
                    status TEXT DEFAULT 'completed',
                    notes TEXT,
                    cashier_id INTEGER,
                    sale_type TEXT NOT NULL DEFAULT 'fiscal' CHECK(sale_type IN ('fiscal','non_fiscal','sponsor')),
                    sponsor_buyer_id INTEGER,
                    buyer_pib TEXT,
                    paid INTEGER NOT NULL DEFAULT 1,
                    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (customer_id) REFERENCES customers(id),
                    FOREIGN KEY (cashier_id) REFERENCES users(id),
                    FOREIGN KEY (sponsor_buyer_id) REFERENCES customers(id)
                )
            """)

            # Migration: add sale_type/sponsor_buyer_id to sales if missing
            # (existing rows, including past training-mode sales, become
            # 'fiscal' - correct, since training mode was never a DB-level
            # distinction, only a receipt-text difference). sponsor_buyer_id
            # points at a `customers` row flagged is_loyalty_buyer=1 - these
            # are not a separate table, they are regular customers added via
            # the hidden "Lojaliti" mode of the normal add-customer dialog.
            cursor.execute("PRAGMA table_info(sales)")
            sales_columns = [col[1] for col in cursor.fetchall()]
            if 'sale_type' not in sales_columns:
                cursor.execute(
                    "ALTER TABLE sales ADD COLUMN sale_type TEXT NOT NULL DEFAULT 'fiscal' "
                    "CHECK(sale_type IN ('fiscal','non_fiscal','sponsor'))"
                )
            if 'sponsor_buyer_id' not in sales_columns:
                cursor.execute("ALTER TABLE sales ADD COLUMN sponsor_buyer_id INTEGER REFERENCES customers(id)")
            if 'paid' not in sales_columns:
                # Wire-transfer sales (TODO Phase 0): the sale/receipt happens
                # now but the bank transfer arrives later, so this tracks
                # whether that transfer has been confirmed. Every pre-existing
                # row (and every other payment type) is immediately paid.
                cursor.execute("ALTER TABLE sales ADD COLUMN paid INTEGER NOT NULL DEFAULT 1")
            if 'buyer_pib' not in sales_columns:
                # One-time buyer's PIB (no saved customer record) - lets
                # Istorija show/search a buyer even when they were never
                # saved as a customer. See get_recent_sales's buyer_name
                # COALESCE and buyer_q filter.
                cursor.execute("ALTER TABLE sales ADD COLUMN buyer_pib TEXT")
            if 'paid_at' not in sales_columns:
                # When mark_paid (History's manual "this exact bill was paid"
                # button) confirmed it - NULL if still unpaid, or if it was
                # instead settled through Kartica kupca's payment ledger
                # (CustomerPaymentRepository's FIFO settlement never sets
                # this). Kartica kupca's ledger view uses it to place a
                # matching Potrazuje entry for a bill settled this way, since
                # that money never went through a logged payment.
                cursor.execute("ALTER TABLE sales ADD COLUMN paid_at TEXT")
            cursor.execute("CREATE INDEX IF NOT EXISTS idx_sales_type_date ON sales(sale_type, created_at)")

            # Cleanup: an earlier iteration of the "Lojaliti"/sponsor-buyer
            # feature used a separate `sponsor_buyers` table. That design was
            # replaced with a flag on `customers` (is_loyalty_buyer) before
            # anyone used it, so drop the now-orphaned table if present.
            cursor.execute("DROP TABLE IF EXISTS sponsor_buyers")

            # Refunds table
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS refunds (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    original_sale_id INTEGER NOT NULL,
                    item TEXT NOT NULL,
                    quantity REAL NOT NULL,
                    refund_amount REAL NOT NULL,
                    reason TEXT,
                    refund_method TEXT NOT NULL,
                    processed_by INTEGER,
                    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (original_sale_id) REFERENCES sold_items(id),
                    FOREIGN KEY (processed_by) REFERENCES users(id)
                )
            """)

            # Migration: refunds.restock - a "Budzetski korisnik" refund (the
            # fiscal-receipt-then-refund-then-eFaktura workflow Serbian law
            # requires for cashless budget-user sales) must NOT put the stock
            # back, since the goods really were sold - unlike a normal
            # "Greska" refund, which does. See RefundService.process_refund.
            cursor.execute("PRAGMA table_info(refunds)")
            columns = [col[1] for col in cursor.fetchall()]
            if 'restock' not in columns:
                cursor.execute("ALTER TABLE refunds ADD COLUMN restock INTEGER DEFAULT 1")

            # Fiscal invoices table - the full raw response from a real
            # fiscal device (fiscal_device.py / fiscal_device_service.py) for
            # a sale, a refund, or a reprinted copy. Always linked to the
            # original sale's id, even for a refund/copy row, so every
            # fiscally-relevant document for a sale is one query away - see
            # FiscalInvoiceRepository.list_for_sale.
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS fiscal_invoices (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    sale_id INTEGER NOT NULL,
                    kind TEXT NOT NULL DEFAULT 'sale' CHECK(kind IN ('sale', 'refund', 'copy')),
                    invoice_number TEXT,
                    invoice_counter TEXT,
                    sdc_date_time TEXT,
                    verification_url TEXT,
                    verification_qr_code TEXT,
                    journal TEXT,
                    tax_items TEXT,
                    total_amount REAL,
                    mrc TEXT,
                    raw_response TEXT NOT NULL,
                    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE
                )
            """)
            cursor.execute("CREATE INDEX IF NOT EXISTS idx_fiscal_invoices_sale ON fiscal_invoices(sale_id)")

            # Invoice table
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS invoice (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    invoice TEXT NOT NULL UNIQUE,
                    date TEXT NOT NULL,
                    time TEXT NOT NULL,
                    created_at TEXT DEFAULT CURRENT_TIMESTAMP
                )
            """)
            
            # Invoice data table
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS invoice_data (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    invoice_id INTEGER NOT NULL,
                    item TEXT NOT NULL,
                    price REAL NOT NULL,
                    quantity REAL NOT NULL,
                    total REAL NOT NULL,
                    FOREIGN KEY (invoice_id) REFERENCES invoice(id) ON DELETE CASCADE
                )
            """)

            # Customers table
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS customers (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    company_name TEXT,
                    pib TEXT,
                    mb TEXT,
                    jmbg TEXT,
                    jbkjs TEXT,
                    address TEXT,
                    city TEXT,
                    postal_code TEXT,
                    phone TEXT,
                    email TEXT,
                    is_company INTEGER DEFAULT 0,
                    is_budget_user INTEGER DEFAULT 0,
                    is_loyalty_buyer INTEGER DEFAULT 0,
                    notes TEXT,
                    created_at TEXT DEFAULT CURRENT_TIMESTAMP
                )
            """)

            # Migration: Add jmbg column if it doesn't exist
            cursor.execute("PRAGMA table_info(customers)")
            columns = [col[1] for col in cursor.fetchall()]
            if 'jmbg' not in columns:
                cursor.execute("ALTER TABLE customers ADD COLUMN jmbg TEXT")
            if 'is_budget_user' not in columns:
                cursor.execute("ALTER TABLE customers ADD COLUMN is_budget_user INTEGER DEFAULT 0")
            if 'is_loyalty_buyer' not in columns:
                cursor.execute("ALTER TABLE customers ADD COLUMN is_loyalty_buyer INTEGER DEFAULT 0")
            if 'mb' not in columns:
                # Maticni broj (company registration number) - required
                # alongside PIB for a "Pravno lice" customer.
                cursor.execute("ALTER TABLE customers ADD COLUMN mb TEXT")
            if 'jbkjs' not in columns:
                # Jedinstveni broj korisnika javnih sredstava - required for
                # customers flagged is_budget_user (public-budget institutions).
                cursor.execute("ALTER TABLE customers ADD COLUMN jbkjs TEXT")
            if 'credit_balance' not in columns:
                # Unapplied money from Kartica kupca payments - see
                # CustomerPaymentRepository.create's FIFO settlement. A payment
                # that overshoots the customer's oldest unpaid bills (or is
                # made with none outstanding) parks the leftover here until
                # the next bill(s) draw it down.
                cursor.execute("ALTER TABLE customers ADD COLUMN credit_balance REAL DEFAULT 0")
            if 'opening_balance' not in columns:
                # Carried-forward Kartica kupca balance from before the
                # oldest sale/payment row still in the DB - normally 0, set
                # only by db_maintenance.py's "Otvori novu godinu" rollover,
                # which computes last period's closing balance before
                # deleting the detail rows it was computed from. See
                # _build_customer_ledger's opening_balance calculation.
                cursor.execute("ALTER TABLE customers ADD COLUMN opening_balance REAL DEFAULT 0")

            # Customer payments (Kartica kupca) - append-only ledger of lump-sum
            # payments logged against a customer, separate from (and in addition
            # to) the per-bill sales.paid flag. See CustomerPaymentRepository.
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS customer_payments (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    customer_id INTEGER NOT NULL,
                    amount REAL NOT NULL,
                    payment_date TEXT NOT NULL,
                    notes TEXT DEFAULT '',
                    created_by INTEGER,
                    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (customer_id) REFERENCES customers(id),
                    FOREIGN KEY (created_by) REFERENCES users(id)
                )
            """)

            # Suppliers table (TODO Phase 0) - a simple name/contact list for
            # autocomplete on "Prijem robe"; invoices.supplier stays a plain
            # string, this just makes that string easy to pick or add.
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS suppliers (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL UNIQUE,
                    company_name TEXT DEFAULT '',
                    pib TEXT DEFAULT '',
                    mb TEXT DEFAULT '',
                    address TEXT DEFAULT '',
                    city TEXT DEFAULT '',
                    postal_code TEXT DEFAULT '',
                    phone TEXT DEFAULT '',
                    email TEXT DEFAULT '',
                    notes TEXT DEFAULT '',
                    created_at TEXT DEFAULT CURRENT_TIMESTAMP
                )
            """)

            # Migration: suppliers gained the same company fields as customers
            # (minus JBKJS, which doesn't apply to a supplier).
            cursor.execute("PRAGMA table_info(suppliers)")
            supplier_columns = [col[1] for col in cursor.fetchall()]
            for col in ("company_name", "pib", "mb", "address", "city", "postal_code", "email"):
                if col not in supplier_columns:
                    cursor.execute(f"ALTER TABLE suppliers ADD COLUMN {col} TEXT DEFAULT ''")
            if 'opening_balance' not in supplier_columns:
                # Carried-forward Kartica dobavljaca balance - same role as
                # customers.opening_balance, set only by db_maintenance.py's
                # year rollover. See _build_supplier_ledger.
                cursor.execute("ALTER TABLE suppliers ADD COLUMN opening_balance REAL DEFAULT 0")

            # Supplier payments (Kartica dobavljaca) - append-only ledger of
            # lump-sum payments logged against a supplier. Every invoice
            # (Prijem robe) is a debt until paid down here - there is no
            # "paid immediately" flag on invoice itself, so unlike
            # customer_payments this never needs FIFO auto-settlement logic;
            # the ledger (_build_supplier_ledger) just nets invoices against
            # payments at read time. See SupplierPaymentRepository.
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS supplier_payments (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    supplier_id INTEGER NOT NULL,
                    amount REAL NOT NULL,
                    payment_date TEXT NOT NULL,
                    notes TEXT DEFAULT '',
                    created_by INTEGER,
                    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (supplier_id) REFERENCES suppliers(id),
                    FOREIGN KEY (created_by) REFERENCES users(id)
                )
            """)

            # Customer invoices table (different from supplier invoices)
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS customer_invoices (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    invoice_number TEXT NOT NULL UNIQUE,
                    customer_id INTEGER,
                    issue_date TEXT NOT NULL,
                    due_date TEXT,
                    total_amount REAL NOT NULL,
                    vat_amount REAL NOT NULL,
                    status TEXT DEFAULT 'unpaid',
                    notes TEXT,
                    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (customer_id) REFERENCES customers(id)
                )
            """)

            # Customer invoice items
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS customer_invoice_items (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    invoice_id INTEGER NOT NULL,
                    item_name TEXT NOT NULL,
                    quantity REAL NOT NULL,
                    unit_price REAL NOT NULL,
                    vat_rate REAL NOT NULL,
                    total REAL NOT NULL,
                    FOREIGN KEY (invoice_id) REFERENCES customer_invoices(id) ON DELETE CASCADE
                )
            """)

            # Stock adjustments table
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS stock_adjustments (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    item_id INTEGER NOT NULL,
                    item_name TEXT NOT NULL,
                    adjustment_type TEXT NOT NULL,
                    quantity_before REAL NOT NULL,
                    quantity_change REAL NOT NULL,
                    quantity_after REAL NOT NULL,
                    reason_code TEXT NOT NULL,
                    notes TEXT,
                    adjusted_by INTEGER,
                    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (item_id) REFERENCES inventory(id),
                    FOREIGN KEY (adjusted_by) REFERENCES users(id)
                )
            """)

            # Settings table (key-value store)
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL,
                    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
                )
            """)
            cursor.execute("INSERT OR IGNORE INTO settings (key, value) VALUES ('receipt_counter', '1')")

            # Migrations: add category_id and item_type to inventory
            cursor.execute("PRAGMA table_info(inventory)")
            inv_columns = [col[1] for col in cursor.fetchall()]
            if 'category_id' not in inv_columns:
                cursor.execute("ALTER TABLE inventory ADD COLUMN category_id INTEGER DEFAULT 1 REFERENCES categories(id)")
            if 'item_type' not in inv_columns:
                cursor.execute("ALTER TABLE inventory ADD COLUMN item_type TEXT DEFAULT 'other'")

            # Migration tracking table
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS _migrations (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    migration_name TEXT NOT NULL UNIQUE,
                    applied_at TEXT DEFAULT CURRENT_TIMESTAMP
                )
            """)

            # ============================================================
            # Categories table
            # ============================================================

            cursor.execute("""
                CREATE TABLE IF NOT EXISTS categories (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL UNIQUE,
                    display_order INTEGER DEFAULT 0,
                    is_active INTEGER DEFAULT 1,
                    icon TEXT DEFAULT '',
                    show_in_restaurant INTEGER DEFAULT 1,
                    menu_group TEXT CHECK(menu_group IN ('food','drink')),
                    created_at TEXT DEFAULT CURRENT_TIMESTAMP
                )
            """)

            # Migration: Add show_in_restaurant column to categories if it doesn't exist
            cursor.execute("PRAGMA table_info(categories)")
            cat_columns = [col[1] for col in cursor.fetchall()]
            if 'show_in_restaurant' not in cat_columns:
                cursor.execute("ALTER TABLE categories ADD COLUMN show_in_restaurant INTEGER DEFAULT 0")
                # Enable for all existing categories except "Bez kategorije"
                cursor.execute("UPDATE categories SET show_in_restaurant = 1 WHERE name != 'Bez kategorije'")
            if 'menu_group' not in cat_columns:
                cursor.execute(
                    "ALTER TABLE categories ADD COLUMN menu_group TEXT CHECK(menu_group IN ('food','drink'))"
                )

            # Migration: Add category_id to inventory table if it doesn't exist
            cursor.execute("PRAGMA table_info(inventory)")
            columns = [col[1] for col in cursor.fetchall()]
            if 'category_id' not in columns:
                cursor.execute("ALTER TABLE inventory ADD COLUMN category_id INTEGER REFERENCES categories(id)")

            # Default categories for config.py's STORE_CONFIG["store_type"], once.
            self._ensure_store_categories(cursor)

            # Assign existing items to "Bez kategorije" (id=1) if they have no category
            cursor.execute("UPDATE inventory SET category_id = 1 WHERE category_id IS NULL")

            # ============================================================
            # Restaurant mode tables
            # ============================================================

            # Restaurant tables (physical tables in the restaurant)
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS restaurant_tables (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    position_row INTEGER DEFAULT 0,
                    position_col INTEGER DEFAULT 0,
                    capacity INTEGER DEFAULT 4,
                    is_active INTEGER DEFAULT 1,
                    created_at TEXT DEFAULT CURRENT_TIMESTAMP
                )
            """)

            # Table sessions (when a table is occupied)
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS table_sessions (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    table_id INTEGER NOT NULL,
                    waiter_id INTEGER,
                    status TEXT DEFAULT 'open',
                    opened_at TEXT DEFAULT CURRENT_TIMESTAMP,
                    closed_at TEXT,
                    total_amount REAL DEFAULT 0,
                    payment_type TEXT,
                    notes TEXT,
                    last_ticket TEXT,
                    FOREIGN KEY (table_id) REFERENCES restaurant_tables(id),
                    FOREIGN KEY (waiter_id) REFERENCES users(id)
                )
            """)

            # Migration: Add last_ticket column to table_sessions if it doesn't exist
            cursor.execute("PRAGMA table_info(table_sessions)")
            columns = [col[1] for col in cursor.fetchall()]
            if 'last_ticket' not in columns:
                cursor.execute("ALTER TABLE table_sessions ADD COLUMN last_ticket TEXT")
            if 'last_opened_at' not in columns:
                # Unused - superseded by table_orders.locked_quantity, which
                # tracks the per-row editable floor directly instead of a
                # session-wide visit timestamp. Kept only so existing DBs
                # don't re-run this migration.
                cursor.execute("ALTER TABLE table_sessions ADD COLUMN last_opened_at TEXT")

            # Migration: Add shape column to restaurant_tables if it doesn't exist
            cursor.execute("PRAGMA table_info(restaurant_tables)")
            columns = [col[1] for col in cursor.fetchall()]
            if 'shape' not in columns:
                cursor.execute("ALTER TABLE restaurant_tables ADD COLUMN shape TEXT DEFAULT 'rectangle'")
            if 'merged_into' not in columns:
                # NULL = standalone table, or the primary of a merged group.
                # Non-NULL = merged into that table's id (always points
                # straight at the ultimate primary, never chained) - see
                # TableService.merge_tables/unmerge_table.
                cursor.execute("ALTER TABLE restaurant_tables ADD COLUMN merged_into INTEGER REFERENCES restaurant_tables(id)")

            # Migration: Add supplier column to invoice if it doesn't exist
            cursor.execute("PRAGMA table_info(invoice)")
            columns = [col[1] for col in cursor.fetchall()]
            if 'supplier' not in columns:
                cursor.execute("ALTER TABLE invoice ADD COLUMN supplier TEXT DEFAULT ''")
            if 'due_date' not in columns:
                cursor.execute("ALTER TABLE invoice ADD COLUMN due_date TEXT DEFAULT ''")

            # Migration: invoice_data gains the purchase side of the "Kalkulacija
            # cena" calculation (item_id to resolve the inventory row for Oznaka,
            # purchase_price and the VAT rate snapshot at receiving time) - see
            # InvoiceRepository.add_invoice_item / pdf_kalkulacija.py.
            cursor.execute("PRAGMA table_info(invoice_data)")
            columns = [col[1] for col in cursor.fetchall()]
            if 'item_id' not in columns:
                cursor.execute("ALTER TABLE invoice_data ADD COLUMN item_id INTEGER")
            if 'purchase_price' not in columns:
                cursor.execute("ALTER TABLE invoice_data ADD COLUMN purchase_price REAL DEFAULT 0")
            if 'vat_rate' not in columns:
                cursor.execute("ALTER TABLE invoice_data ADD COLUMN vat_rate REAL DEFAULT 0.20")

            # Table orders (individual items ordered at a table)
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS table_orders (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id INTEGER NOT NULL,
                    item_id INTEGER NOT NULL,
                    item_name TEXT NOT NULL,
                    quantity REAL NOT NULL,
                    unit_price REAL NOT NULL,
                    total_price REAL NOT NULL,
                    item_type TEXT DEFAULT 'other',
                    status TEXT DEFAULT 'ordered',
                    notes TEXT,
                    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (session_id) REFERENCES table_sessions(id) ON DELETE CASCADE,
                    FOREIGN KEY (item_id) REFERENCES inventory(id)
                )
            """)

            # Migration: Add item_type column to table_orders if it doesn't exist
            cursor.execute("PRAGMA table_info(table_orders)")
            columns = [col[1] for col in cursor.fetchall()]
            if 'item_type' not in columns:
                cursor.execute("ALTER TABLE table_orders ADD COLUMN item_type TEXT DEFAULT 'other'")
            if 'locked_quantity' not in columns:
                # The quantity this row had at the start of the current table
                # visit - a cashier can freely add more and decrease back down
                # to this floor, but not below it, without the admin override
                # (see TableService._is_order_locked). 0 = not locked at all.
                cursor.execute("ALTER TABLE table_orders ADD COLUMN locked_quantity REAL NOT NULL DEFAULT 0")
            if 'sent_quantity' not in columns:
                # How much of this row's quantity has actually been sent to
                # the kitchen printer. Lets re-adding an item that was
                # already sent grow the same row (instead of appearing as a
                # second line) while only the new, still-unsent amount
                # (quantity - sent_quantity) gets printed - see
                # find_order_by_item/increment_quantity/mark_sent.
                cursor.execute("ALTER TABLE table_orders ADD COLUMN sent_quantity REAL NOT NULL DEFAULT 0")
                # Backfill: under the old one-row-per-send-batch model, any
                # row not still in 'ordered' had its entire quantity sent.
                cursor.execute("UPDATE table_orders SET sent_quantity = quantity WHERE status != 'ordered'")
            if 'billed_quantity' not in columns:
                # How much of this row "Racun" has already printed. Independent
                # of sent_quantity (kitchen/bar) - see claim_for_bill.
                cursor.execute("ALTER TABLE table_orders ADD COLUMN billed_quantity REAL NOT NULL DEFAULT 0")

            self._keep_one_open_session_per_table(cursor)

            # Initialize default restaurant tables if none exist
            cursor.execute("SELECT COUNT(*) FROM restaurant_tables")
            if cursor.fetchone()[0] == 0:
                default_tables = [
                    ("Sto 1", 0, 0, 4),
                    ("Sto 2", 0, 1, 4),
                    ("Sto 3", 0, 2, 4),
                    ("Sto 4", 1, 0, 4),
                    ("Sto 5", 1, 1, 4),
                    ("Sto 6", 1, 2, 4),
                ]
                cursor.executemany(
                    "INSERT INTO restaurant_tables (name, position_row, position_col, capacity) VALUES (?, ?, ?, ?)",
                    default_tables
                )

            # ============================================================
            # System settings table (key-value store)
            # ============================================================
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL,
                    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
                )
            """)

            # Initialize default settings if they don't exist
            cursor.execute("SELECT COUNT(*) FROM settings WHERE key = 'receipt_counter'")
            if cursor.fetchone()[0] == 0:
                cursor.execute(
                    "INSERT INTO settings (key, value) VALUES ('receipt_counter', '1')"
                )

            # ============================================================
            # Login attempts tracking table (for brute-force protection)
            # ============================================================
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS login_attempts (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    username TEXT NOT NULL,
                    attempt_time TEXT DEFAULT CURRENT_TIMESTAMP,
                    success INTEGER DEFAULT 0,
                    ip_address TEXT
                )
            """)

            # Add index for faster username lookups
            cursor.execute("""
                CREATE INDEX IF NOT EXISTS idx_login_attempts_username
                ON login_attempts(username, attempt_time)
            """)

            # ============================================================
            # Stock adjustments table (for inventory corrections with audit trail)
            # ============================================================
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS stock_adjustments (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    item_id INTEGER NOT NULL,
                    item_name TEXT NOT NULL,
                    adjustment_type TEXT NOT NULL,
                    quantity_before REAL NOT NULL,
                    quantity_change REAL NOT NULL,
                    quantity_after REAL NOT NULL,
                    reason_code TEXT NOT NULL,
                    notes TEXT,
                    adjusted_by INTEGER,
                    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (item_id) REFERENCES inventory(id),
                    FOREIGN KEY (adjusted_by) REFERENCES users(id)
                )
            """)

            # ============================================================
            # Order adjustments table (audit trail for reducing an
            # already-sent table order's quantity - see TablePrintService
            # .update_order_quantity/remove_order)
            # ============================================================
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS order_adjustments (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    order_id INTEGER NOT NULL,
                    table_id INTEGER,
                    item TEXT NOT NULL,
                    old_quantity REAL NOT NULL,
                    new_quantity REAL NOT NULL,
                    reason TEXT NOT NULL,
                    changed_by INTEGER,
                    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (changed_by) REFERENCES users(id)
                )
            """)

            # ============================================================
            # Price history (written by InventoryRepository in the same
            # transaction as the price itself). item is a snapshot.
            # ============================================================
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS price_history (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    item_id INTEGER NOT NULL,
                    item TEXT NOT NULL,
                    old_price REAL NOT NULL,
                    new_price REAL NOT NULL,
                    source TEXT NOT NULL,
                    reference TEXT NOT NULL DEFAULT '',
                    changed_by INTEGER,
                    created_at TEXT NOT NULL
                )
            """)
            cursor.execute("CREATE INDEX IF NOT EXISTS idx_price_history_item ON price_history(item_id)")

            # ============================================================
            # Kitchen log (everything sent to, or voided in, the kitchen -
            # see TablePrintService). Item/table are snapshots: table_orders
            # rows are deleted when a line is removed.
            # ============================================================
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS kitchen_log (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    kind TEXT NOT NULL,
                    table_name TEXT NOT NULL,
                    item TEXT NOT NULL,
                    quantity REAL NOT NULL,
                    reason TEXT NOT NULL DEFAULT '',
                    printed INTEGER NOT NULL,
                    user_id INTEGER,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (user_id) REFERENCES users(id)
                )
            """)

    def _ensure_store_categories(self, cursor: sqlite3.Cursor) -> None:
        """Seeds the default categories for STORE_CONFIG['store_type'] once
        per database, then never again - so a category the user deleted,
        renamed or regrouped stays that way across restarts."""
        # id 1 is special: inventory.category_id defaults to it, and
        # CategoryRepository.delete moves items to it. Inserted by id, so
        # renaming it doesn't bring back a second one.
        cursor.execute(
            "INSERT OR IGNORE INTO categories (id, name, display_order, is_active, icon, show_in_restaurant) "
            "VALUES (1, 'Bez kategorije', 0, 1, '📦', 0)"
        )

        is_restaurant = STORE_CONFIG.get("store_type") == "restaurant"
        seeded_key = "categories_seeded_restaurant" if is_restaurant else "categories_seeded_shop"
        cursor.execute("SELECT 1 FROM settings WHERE key = ?", (seeded_key,))
        if cursor.fetchone():
            return

        # Databases from before this marker were already seeded if they have
        # any food/drink category (restaurant) or any category at all (shop).
        already_seeded_sql = (
            "SELECT 1 FROM categories WHERE menu_group IS NOT NULL LIMIT 1" if is_restaurant
            else "SELECT 1 FROM categories WHERE id != 1 LIMIT 1"
        )
        if not cursor.execute(already_seeded_sql).fetchone():
            self._seed_categories(cursor, is_restaurant)
        cursor.execute("INSERT INTO settings (key, value) VALUES (?, '1')", (seeded_key,))

    @staticmethod
    def _seed_categories(cursor: sqlite3.Cursor, is_restaurant: bool) -> None:
        for cat in RESTAURANT_CATEGORIES if is_restaurant else SHOP_DEFAULT_CATEGORIES:
            cursor.execute(
                "INSERT OR IGNORE INTO categories "
                "(name, display_order, is_active, icon, show_in_restaurant, menu_group) "
                "VALUES (?, ?, 1, ?, ?, ?)",
                (cat["name"], cat["display_order"], cat["icon"], int(is_restaurant), cat.get("menu_group"))
            )
            if is_restaurant:
                # A shop that became a restaurant may already have the name.
                cursor.execute(
                    "UPDATE categories SET menu_group = ? WHERE name = ? AND menu_group IS NULL",
                    (cat["menu_group"], cat["name"])
                )


class SettingsRepository:
    """Repository for system settings (key-value store)"""

    def __init__(self, db: Database):
        self.db = db

    def get(self, key: str, default: str = None) -> Optional[str]:
        """Get a setting value by key"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT value FROM settings WHERE key = ?", (key,))
            row = cursor.fetchone()
            return row['value'] if row else default

    def get_int(self, key: str, default: int = 0) -> int:
        """Get a setting value as integer"""
        value = self.get(key)
        return int(value) if value is not None else default

    def set(self, key: str, value: str) -> bool:
        """Set a setting value (insert or update)"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """INSERT INTO settings (key, value, updated_at)
                   VALUES (?, ?, CURRENT_TIMESTAMP)
                   ON CONFLICT(key) DO UPDATE SET value = ?, updated_at = CURRENT_TIMESTAMP""",
                (key, value, value)
            )
            return cursor.rowcount > 0

    def set_default(self, key: str, value: str) -> str:
        """Save `value` unless the key already has one; returns what is saved.
        A single statement, so two servers starting together agree on it."""
        with self.db.get_connection() as conn:
            conn.execute("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)", (key, value))
            return conn.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()["value"]

    def increment(self, key: str) -> int:
        """Increment a numeric setting and return the new value"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """UPDATE settings
                   SET value = CAST(value AS INTEGER) + 1,
                       updated_at = CURRENT_TIMESTAMP
                   WHERE key = ?""",
                (key,)
            )
            cursor.execute("SELECT value FROM settings WHERE key = ?", (key,))
            row = cursor.fetchone()
            return int(row['value']) if row else 0


class StockAdjustmentRepository:
    """Repository for stock adjustment operations"""

    # Standard reason codes for stock adjustments
    REASON_CODES = {
        'count': 'Inventura',
        'damage': 'Oštećenje',
        'theft': 'Krađa',
        'expired': 'Istekao rok',
        'return_supplier': 'Povraćaj dobavljaču',
        'correction': 'Korekcija greške',
        'sample': 'Uzorak/Degustacija',
        'internal_use': 'Interna upotreba',
        'other': 'Ostalo',
    }

    def __init__(self, db: Database):
        self.db = db

    def record_adjustment(
        self,
        item_id: int,
        item_name: str,
        adjustment_type: str,
        quantity_before: float,
        quantity_change: float,
        quantity_after: float,
        reason_code: str,
        notes: str = "",
        adjusted_by: Optional[int] = None
    ) -> int:
        """Record a stock adjustment"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """INSERT INTO stock_adjustments
                   (item_id, item_name, adjustment_type, quantity_before,
                    quantity_change, quantity_after, reason_code, notes, adjusted_by)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (item_id, item_name, adjustment_type, quantity_before,
                 quantity_change, quantity_after, reason_code, notes, adjusted_by)
            )
            return cursor.lastrowid

    def get_adjustments_by_date(self, date: str) -> List[Dict[str, Any]]:
        """Get all adjustments for a specific date"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT sa.*, u.full_name as adjusted_by_name
                   FROM stock_adjustments sa
                   LEFT JOIN users u ON sa.adjusted_by = u.id
                   WHERE DATE(sa.created_at) = ?
                   ORDER BY sa.created_at DESC""",
                (date,)
            )
            return [dict(row) for row in cursor.fetchall()]

    def get_adjustments_by_item(self, item_id: int, limit: int = 50) -> List[Dict[str, Any]]:
        """Get adjustment history for a specific item"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT sa.*, u.full_name as adjusted_by_name
                   FROM stock_adjustments sa
                   LEFT JOIN users u ON sa.adjusted_by = u.id
                   WHERE sa.item_id = ?
                   ORDER BY sa.created_at DESC
                   LIMIT ?""",
                (item_id, limit)
            )
            return [dict(row) for row in cursor.fetchall()]

    def get_recent_adjustments(self, limit: int = 100) -> List[Dict[str, Any]]:
        """Get recent adjustments across all items"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT sa.*, u.full_name as adjusted_by_name
                   FROM stock_adjustments sa
                   LEFT JOIN users u ON sa.adjusted_by = u.id
                   ORDER BY sa.created_at DESC
                   LIMIT ?""",
                (limit,)
            )
            return [dict(row) for row in cursor.fetchall()]


class OrderAdjustmentRepository:
    """Audit trail for reducing an already-sent restaurant table order's
    quantity (or removing it outright) - see TablePrintService's
    update_order_quantity/remove_order, which are the only writers."""

    def __init__(self, db: Database):
        self.db = db

    def create(self, order_id: int, table_id: Optional[int], item: str, old_quantity: float,
               new_quantity: float, reason: str, changed_by: Optional[int] = None) -> int:
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """INSERT INTO order_adjustments
                   (order_id, table_id, item, old_quantity, new_quantity, reason, changed_by)
                   VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (order_id, table_id, item, old_quantity, new_quantity, reason, changed_by)
            )
            return cursor.lastrowid

    def get_between(self, start_date: str, end_date: str) -> List[Dict[str, Any]]:
        """Admin-only report of every reduction in the given period - same
        05:00 business-day boundary as the rest of the Reports page."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT oa.*, t.name as table_name, u.full_name as changed_by_name
                   FROM order_adjustments oa
                   LEFT JOIN restaurant_tables t ON oa.table_id = t.id
                   LEFT JOIN users u ON oa.changed_by = u.id
                   WHERE DATE(oa.created_at, '-5 hours') BETWEEN ? AND ?
                   ORDER BY oa.created_at DESC""",
                (start_date, end_date)
            )
            return [dict(row) for row in cursor.fetchall()]


class KitchenLogRepository:
    """History of kitchen orders ('order') and voids ('storno'), one row per
    item. Written only by TablePrintService."""

    def __init__(self, db: Database):
        self.db = db

    def add(self, kind: str, table_name: str, items: List[Dict[str, Any]], printed: bool,
            user_id: Optional[int] = None, reason: str = "") -> None:
        # Local time, like sales - so both the 05:00 business-day boundary
        # and the displayed time are right.
        now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        with self.db.get_connection() as conn:
            conn.cursor().executemany(
                """INSERT INTO kitchen_log
                   (kind, table_name, item, quantity, reason, printed, user_id, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                [(kind, table_name, i['item_name'], i['quantity'], reason, int(printed), user_id, now)
                 for i in items]
            )

    def get_between(self, start_date: str, end_date: str) -> List[Dict[str, Any]]:
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT k.*, u.full_name as user_name
                   FROM kitchen_log k
                   LEFT JOIN users u ON k.user_id = u.id
                   WHERE DATE(k.created_at, '-5 hours') BETWEEN ? AND ?
                   ORDER BY k.created_at DESC, k.id DESC""",
                (start_date, end_date)
            )
            return [dict(row) for row in cursor.fetchall()]


def _item_name_match(search_term: str) -> Tuple[str, List[str]]:
    """Build a WHERE clause requiring every whitespace-separated search word to appear
    somewhere in the item name, so word order and punctuation don't have to match
    (e.g. "coca 1.5" matches "Coca-Cola 1.5l"). A single-word term also matches
    against the whole šifra and the barcode, so a barcode scan (or someone typing the digits by hand)
    shows the item in the live list while it's still being typed, not just once
    the full code is entered and looked up as an exact match elsewhere."""
    terms = search_term.split()
    if not terms:
        return "1=1", []
    name_clause = " AND ".join(["fold_sr(i.item) LIKE ?"] * len(terms))
    name_params = [f"%{fold_sr_text(term)}%" for term in terms]
    if len(terms) == 1:
        return (
            f"({name_clause} OR i.barcode LIKE ? OR (i.sifra IS NOT NULL AND sifra_key(i.sifra) = ?))",
            name_params + [f"%{terms[0]}%", sifra_key(terms[0])],
        )
    return name_clause, name_params


def _term_rank(name: str, term: str) -> int:
    """0 = the name starts with term, 1 = a later word does, 2 = it is only
    inside a word, 3 = not in the name (a barcode match). Both folded."""
    first_word = next((i for i, ch in enumerate(name) if ch.isalnum()), 0)
    if name.startswith(term) or name.startswith(term, first_word):
        return 0
    position = name.find(term)
    if position < 0:
        return 3
    while position >= 0:
        if not name[position - 1].isalnum():
            return 1
        position = name.find(term, position + 1)
    return 2


def _best_matches_first(items: List[Dict[str, Any]], search_term: str) -> List[Dict[str, Any]]:
    """Orders found items by _term_rank, the first typed word counting most.
    Equally good matches keep their (alphabetical) order."""
    terms = [fold_sr_text(term) for term in search_term.split()]
    if not terms:
        return items

    def rank(item: Dict[str, Any]) -> List[int]:
        name = fold_sr_text(item["item"])
        ranks = [_term_rank(name, term) for term in terms]
        # Its own šifra beats a barcode that merely contains the digits.
        if len(terms) == 1 and item.get("sifra") and sifra_key(item["sifra"]) == sifra_key(search_term):
            return [min(ranks[0], 2)]
        return ranks

    return sorted(items, key=rank)


class PriceConflictError(Exception):
    """The price was changed by someone else since the caller read it."""

    def __init__(self, expected: float, current: float):
        self.expected = expected
        self.current = current
        super().__init__(f"Cena je u međuvremenu promenjena: {expected:.2f} → {current:.2f}")


class SifraTakenError(Exception):
    """Another item already has this šifra."""

    def __init__(self, sifra: str, item: str):
        self.sifra = sifra
        self.item = item
        super().__init__(f"Šifru {sifra} već ima artikal {item}")


class InventoryRepository:
    """Repository pattern for inventory operations"""

    def __init__(self, db: Database):
        self.db = db
    
    def get_by_id(self, item_id: int) -> Optional[Dict[str, Any]]:
        """Get inventory item by ID"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "SELECT * FROM inventory WHERE id = ?", 
                (item_id,)
            )
            row = cursor.fetchone()
            return dict(row) if row else None
    
    def search(self, search_term: str = "") -> List[Dict[str, Any]]:
        """Search inventory by item name, best matches first, including category info"""
        match_clause, match_params = _item_name_match(search_term)
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                f"""SELECT i.*, c.name as category_name, c.icon as category_icon
                   FROM inventory i
                   LEFT JOIN categories c ON i.category_id = c.id
                   WHERE {match_clause}
                   ORDER BY sr_sort(i.item), i.item""",
                match_params
            )
            return _best_matches_first([dict(row) for row in cursor.fetchall()], search_term)

    def get_by_barcode(self, barcode: str) -> Optional[Dict[str, Any]]:
        """Get inventory item by barcode"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "SELECT * FROM inventory WHERE barcode = ?",
                (barcode,)
            )
            row = cursor.fetchone()
            return dict(row) if row else None
    
    def get_by_sifra(self, sifra: str) -> Optional[Dict[str, Any]]:
        """Get inventory item by the code the seller gave it (see sifra_key)"""
        if not sifra.strip():
            return None
        with self.db.get_connection() as conn:
            row = conn.execute(
                "SELECT * FROM inventory WHERE sifra IS NOT NULL AND sifra_key(sifra) = ?",
                (sifra_key(sifra),)
            ).fetchone()
            return dict(row) if row else None

    @staticmethod
    def _free_sifra(cursor: sqlite3.Cursor, sifra: Optional[str], item_id: Optional[int] = None) -> Optional[str]:
        """The šifra as it should be stored (None when empty). Raises
        SifraTakenError if an item other than item_id has it. Call inside a
        write transaction, so nobody can take it before it is saved."""
        sifra = (sifra or "").strip()
        if not sifra:
            return None
        taken = cursor.execute(
            "SELECT item FROM inventory WHERE sifra IS NOT NULL AND sifra_key(sifra) = ? AND id IS NOT ?",
            (sifra_key(sifra), item_id)
        ).fetchone()
        if taken:
            raise SifraTakenError(sifra, taken["item"])
        return sifra

    def get_all(self) -> List[Dict[str, Any]]:
        """Get all inventory items"""
        return self.search("")
    
    def add(self, item: str, price: float, quantity: float, barcode: Optional[str] = None,
            vat_rate: float = 0.20, item_type: str = 'other', category_id: Optional[int] = 1,
            sifra: Optional[str] = None) -> int:
        """Add new inventory item. Raises SifraTakenError if the šifra is in use."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("BEGIN IMMEDIATE")
            sifra = self._free_sifra(cursor, sifra)
            cursor.execute(
                """INSERT INTO inventory (item, barcode, price, quantity, vat_rate, item_type, category_id, sifra)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                (item, barcode, price, quantity, vat_rate, item_type, category_id, sifra)
            )
            return cursor.lastrowid
    
    def update_quantity(self, item_id: int, quantity_delta: float) -> bool:
        """Update inventory quantity (positive to add, negative to subtract)"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """UPDATE inventory 
                   SET quantity = quantity + ?,
                       updated_at = CURRENT_TIMESTAMP
                   WHERE id = ?""",
                (quantity_delta, item_id)
            )
            return cursor.rowcount > 0
    
    @staticmethod
    def _begin_price_change(cursor: sqlite3.Cursor, item_id: int, new_price: float, source: str,
                            changed_by: Optional[int], reference: str = "") -> None:
        """Records a price change; the caller sets the price on the same
        cursor. Takes the write lock first so nobody can change it between."""
        if not cursor.connection.in_transaction:
            cursor.execute("BEGIN IMMEDIATE")
        row = cursor.execute("SELECT item, price FROM inventory WHERE id = ?", (item_id,)).fetchone()
        if row is None or row["price"] == new_price:
            return
        cursor.execute(
            """INSERT INTO price_history (item_id, item, old_price, new_price, source, reference, changed_by, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (item_id, row["item"], row["price"], new_price, source, reference, changed_by,
             datetime.now().strftime("%Y-%m-%d %H:%M:%S"))
        )

    def get_price_history(self, item_id: int) -> List[Dict[str, Any]]:
        """Every recorded price change of one item, newest first."""
        with self.db.get_connection() as conn:
            rows = conn.execute(
                """SELECT ph.*, COALESCE(NULLIF(u.full_name, ''), u.username) AS changed_by_name
                   FROM price_history ph LEFT JOIN users u ON u.id = ph.changed_by
                   WHERE ph.item_id = ? ORDER BY ph.id DESC""",
                (item_id,)
            ).fetchall()
            return [dict(row) for row in rows]

    def update_price(self, item_id: int, new_price: float, changed_by: Optional[int] = None) -> bool:
        """Update item price"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            self._begin_price_change(cursor, item_id, new_price, "edit", changed_by)
            cursor.execute(
                """UPDATE inventory 
                   SET price = ?,
                       updated_at = CURRENT_TIMESTAMP
                   WHERE id = ?""",
                (new_price, item_id)
            )
            return cursor.rowcount > 0
    
    def update(self, item_id: int, price: float, quantity_delta: float,
               vat_rate: Optional[float] = None, changed_by: Optional[int] = None,
               invoice_number: str = "") -> bool:
        """Receive goods: update price and quantity; optionally also vat_rate"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            self._begin_price_change(cursor, item_id, price, "invoice", changed_by, invoice_number)
            if vat_rate is not None:
                cursor.execute(
                    """UPDATE inventory
                       SET price = ?,
                           quantity = quantity + ?,
                           vat_rate = ?,
                           updated_at = CURRENT_TIMESTAMP
                       WHERE id = ?""",
                    (price, quantity_delta, vat_rate, item_id)
                )
            else:
                cursor.execute(
                    """UPDATE inventory
                       SET price = ?,
                           quantity = quantity + ?,
                           updated_at = CURRENT_TIMESTAMP
                       WHERE id = ?""",
                    (price, quantity_delta, item_id)
                )
            return cursor.rowcount > 0

    def update_item(self, item_id: int, name: str, barcode: Optional[str],
                    price: float, quantity: float, vat_rate: float,
                    item_type: str = 'other', category_id: Optional[int] = 1,
                    expected_price: Optional[float] = None, changed_by: Optional[int] = None,
                    sifra: Optional[str] = None) -> bool:
        """Update all fields of an inventory item. For sifra, None keeps the
        current one and "" removes it; SifraTakenError if it is in use.

        expected_price is the price the edit form was opened with. If the
        user left it alone, the stored price stays, whatever it is by now;
        if they changed it but someone else did too, nothing is saved and
        PriceConflictError is raised."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("BEGIN IMMEDIATE")
            row = cursor.execute("SELECT price, sifra FROM inventory WHERE id = ?", (item_id,)).fetchone()
            if row is None:
                return False
            sifra = row["sifra"] if sifra is None else self._free_sifra(cursor, sifra, item_id)
            if expected_price is not None:
                if price == expected_price:
                    price = row["price"]
                elif row["price"] not in (expected_price, price):
                    raise PriceConflictError(expected_price, row["price"])
            self._begin_price_change(cursor, item_id, price, "edit", changed_by)
            cursor.execute(
                """UPDATE inventory
                   SET item = ?,
                       barcode = ?,
                       price = ?,
                       quantity = ?,
                       vat_rate = ?,
                       item_type = ?,
                       category_id = ?,
                       sifra = ?,
                       updated_at = CURRENT_TIMESTAMP
                   WHERE id = ?""",
                (name, barcode, price, quantity, vat_rate, item_type, category_id, sifra, item_id)
            )
            return cursor.rowcount > 0

    def delete_item(self, item_id: int) -> bool:
        """Permanently delete an inventory item"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("DELETE FROM inventory WHERE id = ?", (item_id,))
            return cursor.rowcount > 0

    def get_by_category(self, category_id: Optional[int] = None, search_term: str = "") -> List[Dict[str, Any]]:
        """Get inventory items filtered by category and optional search term"""
        match_clause, match_params = _item_name_match(search_term)
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            if category_id is None:
                # No category filter - return all items
                cursor.execute(
                    f"""SELECT i.*, c.name as category_name, c.icon as category_icon
                       FROM inventory i
                       LEFT JOIN categories c ON i.category_id = c.id
                       WHERE {match_clause}
                       ORDER BY sr_sort(i.item), i.item""",
                    match_params
                )
            else:
                cursor.execute(
                    f"""SELECT i.*, c.name as category_name, c.icon as category_icon
                       FROM inventory i
                       LEFT JOIN categories c ON i.category_id = c.id
                       WHERE i.category_id = ? AND {match_clause}
                       ORDER BY sr_sort(i.item), i.item""",
                    [category_id] + match_params
                )
            return _best_matches_first([dict(row) for row in cursor.fetchall()], search_term)


class CategoryRepository:
    """Repository for category management"""

    def __init__(self, db: Database):
        self.db = db

    def get_all(self, include_inactive: bool = False) -> List[Dict[str, Any]]:
        """Get all categories ordered by display_order, each with its item_count"""
        where = "" if include_inactive else "WHERE c.is_active = 1"
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                f"""SELECT c.*, (SELECT COUNT(*) FROM inventory i WHERE i.category_id = c.id) AS item_count
                    FROM categories c {where}
                    ORDER BY c.display_order, c.name"""
            )
            return [dict(row) for row in cursor.fetchall()]

    def get_by_id(self, category_id: int) -> Optional[Dict[str, Any]]:
        """Get category by ID"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT * FROM categories WHERE id = ?", (category_id,))
            row = cursor.fetchone()
            return dict(row) if row else None

    def get_by_name(self, name: str) -> Optional[Dict[str, Any]]:
        """Get category by name"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT * FROM categories WHERE name = ?", (name,))
            row = cursor.fetchone()
            return dict(row) if row else None

    def create(self, name: str, display_order: int = 0, icon: str = "",
               menu_group: Optional[str] = None) -> int:
        """Create a new category"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """INSERT INTO categories (name, display_order, icon, menu_group)
                   VALUES (?, ?, ?, ?)""",
                (name, display_order, icon, menu_group)
            )
            return cursor.lastrowid

    def update(self, category_id: int, name: str, display_order: int, icon: str,
               menu_group: Optional[str] = None) -> bool:
        """Update category"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """UPDATE categories
                   SET name = ?, display_order = ?, icon = ?, menu_group = ?
                   WHERE id = ?""",
                (name, display_order, icon, menu_group, category_id)
            )
            return cursor.rowcount > 0

    def set_active(self, category_id: int, is_active: bool) -> bool:
        """Set category active/inactive"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "UPDATE categories SET is_active = ? WHERE id = ?",
                (1 if is_active else 0, category_id)
            )
            return cursor.rowcount > 0

    def delete(self, category_id: int) -> bool:
        """Delete a category (moves items to 'Bez kategorije')"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            # Move items from this category to "Bez kategorije" (id=1)
            cursor.execute(
                "UPDATE inventory SET category_id = 1 WHERE category_id = ?",
                (category_id,)
            )
            # Delete the category
            cursor.execute("DELETE FROM categories WHERE id = ?", (category_id,))
            return cursor.rowcount > 0

    def get_item_count(self, category_id: int) -> int:
        """Get count of items in a category"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "SELECT COUNT(*) FROM inventory WHERE category_id = ?",
                (category_id,)
            )
            return cursor.fetchone()[0]

    def get_restaurant_categories(self) -> List[Dict[str, Any]]:
        """Get all active categories visible in restaurant/waiter app"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT * FROM categories
                   WHERE is_active = 1 AND show_in_restaurant = 1
                   ORDER BY display_order, name"""
            )
            return [dict(row) for row in cursor.fetchall()]

    def set_restaurant_visibility(self, category_id: int, visible: bool) -> bool:
        """Set whether category is visible in restaurant/waiter app"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "UPDATE categories SET show_in_restaurant = ? WHERE id = ?",
                (1 if visible else 0, category_id)
            )
            return cursor.rowcount > 0

    def delete_item(self, item_id: int) -> bool:
        """Permanently delete an inventory item"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("DELETE FROM inventory WHERE id = ?", (item_id,))
            return cursor.rowcount > 0

    def get_by_category(self, category_id: Optional[int] = None, search_term: str = "") -> List[Dict[str, Any]]:
        """Get inventory items filtered by category and optional search term"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            folded_term = f"%{fold_sr_text(search_term)}%"
            if category_id is None:
                cursor.execute(
                    """SELECT i.*, c.name as category_name, c.icon as category_icon
                       FROM inventory i
                       LEFT JOIN categories c ON i.category_id = c.id
                       WHERE fold_sr(i.item) LIKE ?
                       ORDER BY sr_sort(i.item), i.item""",
                    (folded_term,)
                )
            else:
                cursor.execute(
                    """SELECT i.*, c.name as category_name, c.icon as category_icon
                       FROM inventory i
                       LEFT JOIN categories c ON i.category_id = c.id
                       WHERE i.category_id = ? AND fold_sr(i.item) LIKE ?
                       ORDER BY sr_sort(i.item), i.item""",
                    (category_id, folded_term)
                )
            return [dict(row) for row in cursor.fetchall()]


class SalesRepository:
    """Repository for sales transactions (sold_items table)"""

    def __init__(self, db: Database):
        self.db = db

    def record_sale(self, item: str, price: float, quantity: float,
                    amount_paid: Optional[float] = None,
                    change_given: Optional[float] = None) -> int:
        """Record a sale transaction (legacy method - use record_sale_item for new sales)"""
        total = price * quantity
        timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """INSERT INTO sold_items (item, item_price, quantity, time, total, amount_paid, change_given)
                   VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (item, price, quantity, timestamp, total, amount_paid, change_given)
            )
            return cursor.lastrowid

    def get_recent_sales(self, limit: int = 10) -> List[Dict[str, Any]]:
        """Get recent fiscal sales with proper date from sales table.
        Non-fiscal/sponsor sales are excluded; legacy rows with no matching
        `sales` row (sale_id IS NULL) are kept, since they predate sale_type."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT si.*, COALESCE(si.time, s.created_at) as sale_date
                   FROM sold_items si
                   LEFT JOIN sales s ON si.sale_id = s.id
                   WHERE s.id IS NULL OR s.sale_type = 'fiscal'
                   ORDER BY si.id DESC LIMIT ?""",
                (limit,)
            )
            return [dict(row) for row in cursor.fetchall()]
    
    def search_sales(self, search_term: str) -> List[Dict[str, Any]]:
        """Search sales by item name"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT * FROM sold_items 
                   WHERE fold_sr(item) LIKE ?
                   ORDER BY time DESC""",
                (fold_like(search_term),)
            )
            return [dict(row) for row in cursor.fetchall()]

    def get_sales_by_date(self, date: str) -> List[Dict[str, Any]]:
        """
        Get all sales for a specific date

        Args:
            date: Date in format 'YYYY-MM-DD'
        """
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT * FROM sold_items
                   WHERE DATE(time, '-5 hours') = ?
                   ORDER BY time""",
                (date,)
            )
            return [dict(row) for row in cursor.fetchall()]

class UnifiedSalesRepository:
    """Repository for the new unified sales table (Phase 1 of DB refactoring)"""

    def __init__(self, db: Database):
        self.db = db

    def get_by_id(self, sale_id: int) -> Optional[Dict[str, Any]]:
        """Get sale by ID"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT * FROM sales WHERE id = ?", (sale_id,))
            row = cursor.fetchone()
            return dict(row) if row else None

    def find_by_invoice_tail(self, tail: str) -> Optional[Dict[str, Any]]:
        """Finds a sale by the last segment of its invoice_number (e.g.
        "17490" in "V3AC3FM4-V3AC3FM4-17490") - the device's own running
        counter, which is what a cashier actually has on the customer's
        printed receipt, unlike the internal sale id. invoice_number is
        UNIQUE, so at most one row can match."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "SELECT * FROM sales WHERE invoice_number LIKE '%-' || ? LIMIT 1",
                (tail,)
            )
            row = cursor.fetchone()
            return dict(row) if row else None

    def get_sales_by_date(self, date: str) -> List[Dict[str, Any]]:
        """Get all fiscal sales for a specific date (non-fiscal/sponsor sales
        are excluded - see get_non_fiscal_summary_between for those)"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT * FROM sales
                   WHERE DATE(created_at, '-5 hours') = ? AND sale_type = 'fiscal'
                   ORDER BY created_at""",
                (date,)
            )
            return [dict(row) for row in cursor.fetchall()]

    def get_recent_sales(self, limit: int = 50, include_non_fiscal: bool = False,
                         buyer_id: Optional[int] = None, buyer_q: str = "") -> List[Dict[str, Any]]:
        """Get recent sales for the Istorija screen, with a resolved
        `buyer_name` (the fiscal customer on `customer_id`, or the loyalty
        buyer on `sponsor_buyer_id` - a sale only ever has one or the other).

        By default only fiscal sales are returned. include_non_fiscal=True
        also returns non-fiscal table settlements and loyalty-buyer sales -
        the Ctrl+F12 reveal on the history screen (caller is responsible for
        only passing True for admins).

        buyer_id filters to one specific buyer (fiscal or loyalty).
        buyer_q is a free-text filter matched against the buyer's
        name/company name/PIB.
        """
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            where = []
            params: List[Any] = []
            if not include_non_fiscal:
                where.append("s.sale_type = 'fiscal'")
            if buyer_id is not None:
                where.append("(s.customer_id = ? OR s.sponsor_buyer_id = ?)")
                params.extend([buyer_id, buyer_id])
            if buyer_q:
                where.append("(fold_sr(c1.name) LIKE ? OR fold_sr(c1.company_name) LIKE ? OR c1.pib LIKE ? OR fold_sr(c2.name) LIKE ? OR s.buyer_pib LIKE ?)")
                like = f"%{buyer_q}%"
                folded = fold_like(buyer_q)
                params.extend([folded, folded, like, folded, like])
            where_sql = ("WHERE " + " AND ".join(where)) if where else ""
            cursor.execute(
                f"""SELECT s.*, COALESCE(NULLIF(c1.company_name, ''), c1.name, c2.name, s.buyer_pib) AS buyer_name
                    FROM sales s
                    LEFT JOIN customers c1 ON s.customer_id = c1.id
                    LEFT JOIN customers c2 ON s.sponsor_buyer_id = c2.id
                    {where_sql}
                    ORDER BY s.id DESC LIMIT ?""",
                (*params, limit)
            )
            return [dict(row) for row in cursor.fetchall()]

    def update_status(self, sale_id: int, status: str) -> bool:
        """Update sale status (completed, refunded, partial_refund)"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "UPDATE sales SET status = ? WHERE id = ?",
                (status, sale_id)
            )
            return cursor.rowcount > 0

    def set_invoice_number(self, sale_id: int, invoice_number: str) -> bool:
        """Back-fills invoice_number for a sale that didn't get a real
        device invoice at the time it was made (e.g. a DEMO-mode sale later
        force-fiscalized as a real Training invoice) - normally this column
        is only ever set once, at sell_items() creation time."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "UPDATE sales SET invoice_number = ? WHERE id = ?",
                (invoice_number, sale_id)
            )
            return cursor.rowcount > 0

    def mark_paid(self, sale_id: int) -> bool:
        """Confirm a wire-transfer sale's bank transfer has arrived. Stamps
        paid_at (unlike the FIFO ledger settlement in
        CustomerPaymentRepository.create, which never does) since this money
        never went through a logged Kartica kupca payment - the ledger needs
        the timestamp to place a matching entry for it."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            # Local time, like create_sale_with_items's created_at - SQLite's
            # own CURRENT_TIMESTAMP is UTC, which would make paid_at sort
            # before created_at around local midnight in most timezones.
            local_time = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
            cursor.execute(
                "UPDATE sales SET paid = 1, paid_at = ? WHERE id = ?",
                (local_time, sale_id)
            )
            return cursor.rowcount > 0

    def mark_unpaid(self, sale_id: int) -> bool:
        """Admin-only correction: undo an accidental "mark paid"."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("UPDATE sales SET paid = 0, paid_at = NULL WHERE id = ?", (sale_id,))
            return cursor.rowcount > 0

    def update_payment_type(self, sale_id: int, payment_type: str) -> bool:
        """Correct a cash/card mix-up after the fact (e.g. rung up as card,
        actually paid cash). Keeps cash_amount/card_amount in sync with the
        new type so payment-summary reports still add up correctly."""
        sale = self.get_by_id(sale_id)
        if not sale:
            return False
        total = sale['total_amount']
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "UPDATE sales SET payment_type = ?, cash_amount = ?, card_amount = ? WHERE id = ?",
                (payment_type, total if payment_type == 'cash' else 0,
                 total if payment_type == 'card' else 0, sale_id)
            )
            return cursor.rowcount > 0

    def get_next_receipt_number(self) -> int:
        """Get the next fiscal receipt number. Non-fiscal/sponsor sales never
        consume this sequence - it has legal significance for real fiscal
        receipts and must stay accurate."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT MAX(receipt_number) FROM sales WHERE sale_type = 'fiscal'")
            result = cursor.fetchone()[0]
            return (result or 0) + 1

    def get_sale_with_items(self, sale_id: int) -> Optional[Dict[str, Any]]:
        """
        Get sale with all its items

        Returns:
            Dict with 'sale' (sale record) and 'items' (list of sold items)
            or None if sale not found
        """
        with self.db.get_connection() as conn:
            cursor = conn.cursor()

            # Get sale record, with the same buyer_name resolution as
            # get_recent_sales (fiscal customer on customer_id, or the
            # loyalty buyer on sponsor_buyer_id - never both).
            cursor.execute(
                """SELECT s.*, COALESCE(NULLIF(c1.company_name, ''), c1.name, c2.name, s.buyer_pib) AS buyer_name
                   FROM sales s
                   LEFT JOIN customers c1 ON s.customer_id = c1.id
                   LEFT JOIN customers c2 ON s.sponsor_buyer_id = c2.id
                   WHERE s.id = ?""",
                (sale_id,)
            )
            sale_row = cursor.fetchone()
            if not sale_row:
                return None

            # Get items for this sale
            cursor.execute(
                """SELECT * FROM sold_items
                   WHERE sale_id = ?
                   ORDER BY id""",
                (sale_id,)
            )
            items = [dict(row) for row in cursor.fetchall()]

            return {
                'sale': dict(sale_row),
                'items': items
            }

    def get_sales_with_items_by_date(self, date: str) -> List[Dict[str, Any]]:
        """
        Get all sales for a date with their items

        Args:
            date: Date in format 'YYYY-MM-DD'

        Returns:
            List of dicts, each with 'sale' and 'items' keys
        """
        with self.db.get_connection() as conn:
            cursor = conn.cursor()

            # Get all fiscal sales for the date
            cursor.execute(
                """SELECT * FROM sales
                   WHERE DATE(created_at, '-5 hours') = ? AND sale_type = 'fiscal'
                   ORDER BY created_at""",
                (date,)
            )
            sales = [dict(row) for row in cursor.fetchall()]

            results = []
            for sale in sales:
                # Get items for each sale
                cursor.execute(
                    """SELECT * FROM sold_items
                       WHERE sale_id = ?
                       ORDER BY id""",
                    (sale['id'],)
                )
                items = [dict(row) for row in cursor.fetchall()]
                results.append({
                    'sale': sale,
                    'items': items
                })

            return results

    def get_sales_with_items_by_customer(
        self, customer_id: int, start: Optional[str] = None, end: Optional[str] = None
    ) -> List[Dict[str, Any]]:
        """Kartica kupca's purchase history - every sale for this customer
        (any payment type/status, unlike get_unpaid_wire_transfers which is
        debt-only), optionally bounded by date (both 'YYYY-MM-DD',
        inclusive), newest first."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            where = ["customer_id = ?"]
            params: List[Any] = [customer_id]
            if start:
                where.append("DATE(created_at, '-5 hours') >= ?")
                params.append(start)
            if end:
                where.append("DATE(created_at, '-5 hours') <= ?")
                params.append(end)
            cursor.execute(
                f"SELECT * FROM sales WHERE {' AND '.join(where)} ORDER BY created_at DESC",
                params
            )
            sales = [dict(row) for row in cursor.fetchall()]

            results = []
            for sale in sales:
                cursor.execute(
                    "SELECT * FROM sold_items WHERE sale_id = ? ORDER BY id",
                    (sale['id'],)
                )
                results.append({'sale': sale, 'items': [dict(row) for row in cursor.fetchall()]})
            return results

    def create_sale_with_items(
        self,
        receipt_number: int,
        payment_type: str,
        total_amount: float,
        vat_amount: float,
        items: List[Dict[str, Any]],
        cash_amount: float = 0,
        card_amount: float = 0,
        amount_tendered: float = 0,
        change_given: float = 0,
        customer_id: Optional[int] = None,
        invoice_number: Optional[str] = None,
        receipt_text: Optional[str] = None,
        cashier_id: Optional[int] = None,
        notes: Optional[str] = None,
        sale_type: str = 'fiscal',
        sponsor_buyer_id: Optional[int] = None,
        paid: bool = True,
        buyer_pib: Optional[str] = None
    ) -> int:
        """
        Create a sale with all its items in a single transaction

        Args:
            items: List of dicts with keys:
                - item_name: str
                - unit_price: float
                - quantity: float
                - vat_rate: float (default 0.20)
                - item_id: Optional[int] (inventory item ID)

        Returns:
            sale_id of the created sale
        """
        # Use local time instead of UTC (SQLite CURRENT_TIMESTAMP uses UTC)
        local_time = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

        with self.db.get_connection() as conn:
            cursor = conn.cursor()

            # Create sale record
            cursor.execute(
                """INSERT INTO sales
                   (receipt_number, customer_id, invoice_number, payment_type,
                    cash_amount, card_amount, amount_tendered, change_given,
                    total_amount, vat_amount, receipt_text, cashier_id, notes,
                    sale_type, sponsor_buyer_id, buyer_pib, paid, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (receipt_number, customer_id, invoice_number, payment_type,
                 cash_amount, card_amount, amount_tendered, change_given,
                 total_amount, vat_amount, receipt_text, cashier_id, notes,
                 sale_type, sponsor_buyer_id, buyer_pib, 1 if paid else 0, local_time)
            )
            sale_id = cursor.lastrowid

            # Insert all items
            for item in items:
                line_total = item['unit_price'] * item['quantity']
                cursor.execute(
                    """INSERT INTO sold_items
                       (sale_id, item_id, item, item_price, quantity, vat_rate, total)
                       VALUES (?, ?, ?, ?, ?, ?, ?)""",
                    (sale_id, item.get('item_id'), item['item_name'],
                     item['unit_price'], item['quantity'],
                     item.get('vat_rate', 0.20), line_total)
                )

            return sale_id

    def get_payment_summary_by_date(self, date: str) -> Dict[str, float]:
        """
        Get payment totals by type for a date (replaces PaymentRepository method)
        Accounts for refunds - subtracts refund amounts from totals.

        Args:
            date: Date in format 'YYYY-MM-DD'

        Returns:
            Dict with 'cash', 'card', 'total', 'refunds_cash', 'refunds_card' amounts
        """
        with self.db.get_connection() as conn:
            cursor = conn.cursor()

            # Get sales totals
            cursor.execute(
                """SELECT
                        SUM(cash_amount) as cash_total,
                        SUM(card_amount) as card_total,
                        SUM(total_amount) as total
                   FROM sales
                   WHERE DATE(created_at, '-5 hours') = ? AND sale_type = 'fiscal'""",
                (date,)
            )

            row = cursor.fetchone()
            summary = {
                'cash': row['cash_total'] or 0.0,
                'card': row['card_total'] or 0.0,
                'total': row['total'] or 0.0,
                'refunds_cash': 0.0,
                'refunds_card': 0.0
            }

            # Get refunds and subtract from totals. Budzetski korisnik
            # refunds (restock=0) are a paper-only fiscal formality for a
            # cashless sale - no money actually left the drawer/account, so
            # they're excluded here.
            cursor.execute(
                """SELECT refund_method, SUM(refund_amount) as refund_total
                   FROM refunds
                   WHERE DATE(created_at, '-5 hours') = ? AND restock = 1
                     AND original_sale_id IN (SELECT id FROM sales WHERE sale_type = 'fiscal')
                   GROUP BY refund_method""",
                (date,)
            )

            for refund_row in cursor.fetchall():
                method = refund_row['refund_method']
                amount = refund_row['refund_total'] or 0

                if method == 'cash':
                    summary['refunds_cash'] = amount
                    summary['cash'] -= amount
                elif method == 'card':
                    summary['refunds_card'] = amount
                    summary['card'] -= amount

                summary['total'] -= amount

            return summary

    def get_sales_with_items_between_dates(self, start_date: str, end_date: str) -> List[Dict[str, Any]]:
        """
        Get all sales between two dates (inclusive) with their items

        Args:
            start_date: Start date 'YYYY-MM-DD'
            end_date: End date 'YYYY-MM-DD'

        Returns:
            List of dicts, each with 'sale' and 'items' keys
        """
        with self.db.get_connection() as conn:
            cursor = conn.cursor()

            cursor.execute(
                """SELECT * FROM sales
                   WHERE DATE(created_at, '-5 hours') BETWEEN ? AND ? AND sale_type = 'fiscal'
                   ORDER BY created_at""",
                (start_date, end_date)
            )
            sales = [dict(row) for row in cursor.fetchall()]

            results = []
            for sale in sales:
                cursor.execute(
                    """SELECT * FROM sold_items
                       WHERE sale_id = ?
                       ORDER BY id""",
                    (sale['id'],)
                )
                items = [dict(row) for row in cursor.fetchall()]
                results.append({
                    'sale': sale,
                    'items': items
                })

            return results

    def get_payment_summary_between_dates(self, start_date: str, end_date: str) -> Dict[str, float]:
        """
        Get payment totals by type between two dates (inclusive)
        Accounts for refunds - subtracts refund amounts from totals.

        Args:
            start_date: Start date 'YYYY-MM-DD'
            end_date: End date 'YYYY-MM-DD'

        Returns:
            Dict with 'cash', 'card', 'total', 'refunds_cash', 'refunds_card' amounts
        """
        with self.db.get_connection() as conn:
            cursor = conn.cursor()

            # Get sales totals
            cursor.execute(
                """SELECT
                        SUM(cash_amount) as cash_total,
                        SUM(card_amount) as card_total,
                        SUM(total_amount) as total
                   FROM sales
                   WHERE DATE(created_at, '-5 hours') BETWEEN ? AND ? AND sale_type = 'fiscal'""",
                (start_date, end_date)
            )

            row = cursor.fetchone()
            summary = {
                'cash': row['cash_total'] or 0.0,
                'card': row['card_total'] or 0.0,
                'total': row['total'] or 0.0,
                'refunds_cash': 0.0,
                'refunds_card': 0.0
            }

            # Get refunds and subtract from totals. Budzetski korisnik
            # refunds (restock=0) are a paper-only fiscal formality for a
            # cashless sale - no money actually left the drawer/account, so
            # they're excluded here.
            cursor.execute(
                """SELECT refund_method, SUM(refund_amount) as refund_total
                   FROM refunds
                   WHERE DATE(created_at, '-5 hours') BETWEEN ? AND ? AND restock = 1
                     AND original_sale_id IN (SELECT id FROM sales WHERE sale_type = 'fiscal')
                   GROUP BY refund_method""",
                (start_date, end_date)
            )

            for refund_row in cursor.fetchall():
                method = refund_row['refund_method']
                amount = refund_row['refund_total'] or 0

                if method == 'cash':
                    summary['refunds_cash'] = amount
                    summary['cash'] -= amount
                elif method == 'card':
                    summary['refunds_card'] = amount
                    summary['card'] -= amount

                summary['total'] -= amount

            return summary

    def get_daily_totals_between_dates(self, start_date: str, end_date: str) -> List[Dict[str, Any]]:
        """
        Get daily totals between two dates for charting/comparison

        Args:
            start_date: Start date 'YYYY-MM-DD'
            end_date: End date 'YYYY-MM-DD'

        Returns:
            List of dicts with date, transaction_count, and total_revenue
        """
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT
                        DATE(created_at, '-5 hours') as date,
                        COUNT(*) as transaction_count,
                        SUM(total_amount) as total_revenue,
                        SUM(cash_amount) as cash_total,
                        SUM(card_amount) as card_total
                   FROM sales
                   WHERE DATE(created_at, '-5 hours') BETWEEN ? AND ? AND sale_type = 'fiscal'
                   GROUP BY DATE(created_at, '-5 hours')
                   ORDER BY date""",
                (start_date, end_date)
            )
            return [dict(row) for row in cursor.fetchall()]

    def get_non_fiscal_summary_between(self, start_date: str, end_date: str) -> Dict[str, Any]:
        """Totals and item breakdown for non-fiscal table settlements
        (Ctrl+F12) in the given period - admin-only hidden report data."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT COUNT(*) as count, COALESCE(SUM(total_amount), 0) as total_amount
                   FROM sales
                   WHERE DATE(created_at, '-5 hours') BETWEEN ? AND ? AND sale_type = 'non_fiscal'""",
                (start_date, end_date)
            )
            row = cursor.fetchone()
            cursor.execute(
                """SELECT si.item as item, SUM(si.quantity) as quantity, SUM(si.total) as total
                   FROM sold_items si
                   JOIN sales s ON si.sale_id = s.id
                   WHERE DATE(s.created_at, '-5 hours') BETWEEN ? AND ? AND s.sale_type = 'non_fiscal'
                   GROUP BY si.item
                   ORDER BY total DESC""",
                (start_date, end_date)
            )
            items = [dict(r) for r in cursor.fetchall()]
            return {
                'count': row['count'] or 0,
                'total_amount': row['total_amount'] or 0.0,
                'items': items,
            }

    def get_sponsor_consumption_between(self, start_date: str, end_date: str) -> List[Dict[str, Any]]:
        """Per-loyalty-buyer consumption (items/quantities/would-be value)
        for the given period - admin-only hidden report data, since these
        buyers don't pay. `sponsor_buyer_id` points at a `customers` row
        (added via the hidden "Lojaliti" mode), not a separate table."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT s.sponsor_buyer_id as sponsor_id, b.name as sponsor_name,
                          si.item as item, SUM(si.quantity) as quantity, SUM(si.total) as total
                   FROM sold_items si
                   JOIN sales s ON si.sale_id = s.id
                   LEFT JOIN customers b ON s.sponsor_buyer_id = b.id
                   WHERE DATE(s.created_at, '-5 hours') BETWEEN ? AND ? AND s.sale_type = 'sponsor'
                   GROUP BY s.sponsor_buyer_id, si.item
                   ORDER BY sponsor_name, total DESC""",
                (start_date, end_date)
            )
            rows = [dict(r) for r in cursor.fetchall()]

            sponsors: Dict[Optional[int], Dict[str, Any]] = {}
            for r in rows:
                sid = r['sponsor_id']
                if sid not in sponsors:
                    sponsors[sid] = {
                        'sponsor_id': sid,
                        'name': r['sponsor_name'] or 'Nepoznat',
                        'total_value': 0.0,
                        'items': [],
                    }
                sponsors[sid]['total_value'] += r['total'] or 0.0
                sponsors[sid]['items'].append({
                    'item': r['item'],
                    'quantity': r['quantity'],
                    'total': r['total'],
                })
            return list(sponsors.values())

    def get_wire_transfer_summary(self, start_date: str, end_date: str) -> Dict[str, Any]:
        """Wire-transfer sale totals for a period, split by paid/unpaid -
        a wire-transfer sale always has cash_amount=card_amount=0, so its
        amount is just total_amount (no separate column needed for it)."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT
                       COUNT(*) as count,
                       COALESCE(SUM(total_amount), 0) as total,
                       COALESCE(SUM(CASE WHEN paid = 1 THEN total_amount ELSE 0 END), 0) as paid_total,
                       COALESCE(SUM(CASE WHEN paid = 0 THEN total_amount ELSE 0 END), 0) as unpaid_total,
                       COALESCE(SUM(CASE WHEN paid = 0 THEN 1 ELSE 0 END), 0) as unpaid_count
                   FROM sales
                   WHERE payment_type = 'wire_transfer' AND DATE(created_at, '-5 hours') BETWEEN ? AND ?""",
                (start_date, end_date)
            )
            row = cursor.fetchone()
            return dict(row) if row else {
                "count": 0, "total": 0, "paid_total": 0, "unpaid_total": 0, "unpaid_count": 0
            }

    def get_cashier_summary_between(self, start_date: str, end_date: str) -> List[Dict[str, Any]]:
        """Per-cashier revenue/transaction count for a period (fiscal and
        off-the-books sales - a loyalty/sponsor sale is never paid for, so
        it stays excluded by simply not being listed). Sales from before
        cashier_id was tracked, or any other NULL case, are grouped under
        'Nepoznato' rather than silently dropped."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT
                       s.cashier_id,
                       COALESCE(u.full_name, 'Nepoznato') as full_name,
                       COUNT(*) as transaction_count,
                       COALESCE(SUM(s.total_amount), 0) as total_revenue
                   FROM sales s
                   LEFT JOIN users u ON s.cashier_id = u.id
                   WHERE s.sale_type IN ('fiscal', 'non_fiscal') AND DATE(s.created_at, '-5 hours') BETWEEN ? AND ?
                   GROUP BY s.cashier_id
                   ORDER BY total_revenue DESC""",
                (start_date, end_date)
            )
            return [dict(row) for row in cursor.fetchall()]

    def get_fiscal_turnover_by_cashier(self, start_date: str, end_date: str) -> List[Dict[str, Any]]:
        """Fiscal sales per cashier, split by payment method (before refunds)."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT s.cashier_id,
                          COALESCE(u.full_name, 'Nepoznato') as name,
                          COALESCE(SUM(s.cash_amount), 0) as cash,
                          COALESCE(SUM(s.card_amount), 0) as card,
                          COALESCE(SUM(CASE WHEN s.payment_type = 'wire_transfer' THEN s.total_amount ELSE 0 END), 0) as other,
                          COALESCE(SUM(s.total_amount), 0) as total
                   FROM sales s
                   LEFT JOIN users u ON s.cashier_id = u.id
                   WHERE s.sale_type = 'fiscal' AND DATE(s.created_at, '-5 hours') BETWEEN ? AND ?
                   GROUP BY s.cashier_id""",
                (start_date, end_date)
            )
            return [dict(row) for row in cursor.fetchall()]

    def get_fiscal_vat_totals(self, start_date: str, end_date: str) -> Dict[float, float]:
        """Gross fiscal sales per VAT rate (before refunds)."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT COALESCE(si.vat_rate, 0.20) as vat_rate, SUM(si.total) as total
                   FROM sold_items si
                   JOIN sales s ON si.sale_id = s.id
                   WHERE s.sale_type = 'fiscal' AND DATE(s.created_at, '-5 hours') BETWEEN ? AND ?
                   GROUP BY COALESCE(si.vat_rate, 0.20)""",
                (start_date, end_date)
            )
            return {row['vat_rate']: row['total'] or 0.0 for row in cursor.fetchall()}

    def get_fiscal_refunds_between(self, start_date: str, end_date: str) -> List[Dict[str, Any]]:
        """Refunds of fiscal sales, each with the VAT rate its item was sold
        at. Loyalty-sale returns share the refunds table but never brought
        in any money, so they're left out."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT r.*,
                          COALESCE(u.full_name, 'Nepoznato') as name,
                          COALESCE((SELECT si.vat_rate FROM sold_items si
                                    WHERE si.sale_id = r.original_sale_id AND si.item = r.item
                                    LIMIT 1), 0.20) as vat_rate
                   FROM refunds r
                   JOIN sales s ON r.original_sale_id = s.id
                   LEFT JOIN users u ON r.processed_by = u.id
                   WHERE s.sale_type = 'fiscal' AND DATE(r.created_at, '-5 hours') BETWEEN ? AND ?
                   ORDER BY r.created_at DESC""",
                (start_date, end_date)
            )
            return [dict(row) for row in cursor.fetchall()]

    def get_unpaid_wire_transfers(self, customer_id: int) -> List[Dict[str, Any]]:
        """A customer's wire-transfer sales still awaiting bank confirmation."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT * FROM sales
                   WHERE customer_id = ? AND payment_type = 'wire_transfer' AND paid = 0
                   ORDER BY created_at DESC""",
                (customer_id,)
            )
            return [dict(row) for row in cursor.fetchall()]

    def get_unpaid_sponsor_sales(self, sponsor_buyer_id: int) -> List[Dict[str, Any]]:
        """A loyalty buyer's sponsor sales not yet settled (fiscally resold,
        returned in full, or paid off the books) - the sponsor-sale analog
        of get_unpaid_wire_transfers."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT * FROM sales
                   WHERE sponsor_buyer_id = ? AND sale_type = 'sponsor' AND paid = 0
                   ORDER BY created_at DESC""",
                (sponsor_buyer_id,)
            )
            return [dict(row) for row in cursor.fetchall()]

    def get_sales_with_items_by_sponsor_buyer(self, sponsor_buyer_id: int) -> List[Dict[str, Any]]:
        """Every sponsor sale for this loyalty buyer, with items - the
        sponsor-sale analog of get_sales_with_items_by_customer (sponsor
        sales are sponsor_buyer_id-linked, never customer_id-linked)."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT * FROM sales WHERE sponsor_buyer_id = ? AND sale_type = 'sponsor'
                   ORDER BY created_at DESC""",
                (sponsor_buyer_id,)
            )
            sales = [dict(row) for row in cursor.fetchall()]

            results = []
            for sale in sales:
                cursor.execute(
                    "SELECT * FROM sold_items WHERE sale_id = ? ORDER BY id",
                    (sale['id'],)
                )
                results.append({'sale': sale, 'items': [dict(row) for row in cursor.fetchall()]})
            return results

    def get_refunds_for_sale(self, sale_id: int) -> List[Dict[str, Any]]:
        """Get all refunds for a specific sale"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT * FROM refunds
                   WHERE original_sale_id = ?
                   ORDER BY created_at DESC""",
                (sale_id,)
            )
            return [dict(row) for row in cursor.fetchall()]


class FiscalInvoiceRepository:
    """
    Stores the full raw response from a real fiscal device (see
    fiscal_device.py / fiscal_device_service.py) for a sale, a refund, or a
    reprinted copy - whatever POSService/RefundService actually got back
    from POST /api/v3/invoices. Always keyed by the original sale's id, so
    every fiscally-relevant document for a sale (the sale itself, any
    refund, any copy) is one query away via list_for_sale.
    """

    def __init__(self, db: Database):
        self.db = db

    def create(self, sale_id: int, kind: str, response: dict) -> int:
        """Persists one device response. `response` is the raw InvoiceResult
        dict from fiscal_device.FiscalDeviceClient.create_invoice."""
        tax_items = response.get('taxItems')
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """INSERT INTO fiscal_invoices
                   (sale_id, kind, invoice_number, invoice_counter, sdc_date_time,
                    verification_url, verification_qr_code, journal, tax_items,
                    total_amount, mrc, raw_response)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    sale_id, kind,
                    response.get('invoiceNumber'),
                    response.get('invoiceCounter'),
                    response.get('sdcDateTime'),
                    response.get('verificationUrl'),
                    response.get('verificationQRCode'),
                    response.get('journal'),
                    json.dumps(tax_items) if tax_items is not None else None,
                    response.get('totalAmount'),
                    response.get('mrc'),
                    json.dumps(response),
                )
            )
            return cursor.lastrowid

    @staticmethod
    def _deserialize(row: dict) -> dict:
        row = dict(row)
        row['tax_items'] = json.loads(row['tax_items']) if row.get('tax_items') else []
        row['raw_response'] = json.loads(row['raw_response']) if row.get('raw_response') else {}
        return row

    def get_for_sale(self, sale_id: int, kind: str = 'sale') -> Optional[Dict[str, Any]]:
        """The most recent record of the given kind for this sale (there's
        normally exactly one 'sale' row; 'refund'/'copy' can repeat)."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT * FROM fiscal_invoices WHERE sale_id = ? AND kind = ?
                   ORDER BY id DESC LIMIT 1""",
                (sale_id, kind)
            )
            row = cursor.fetchone()
            return self._deserialize(row) if row else None

    def list_for_sale(self, sale_id: int) -> List[Dict[str, Any]]:
        """Every fiscal document (sale/refund/copy) tied to this sale,
        oldest first - for the "Journal" view in the sale detail drawer."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "SELECT * FROM fiscal_invoices WHERE sale_id = ? ORDER BY id",
                (sale_id,)
            )
            return [self._deserialize(row) for row in cursor.fetchall()]

    def delete(self, invoice_id: int) -> None:
        """Removes one fiscal_invoices row - used only to discard a
        synthetic DEMO-mode record once a real device response for the
        same sale has replaced it (see pos_api.py's fiscalize-as-training).
        Never used for a genuine device response."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("DELETE FROM fiscal_invoices WHERE id = ?", (invoice_id,))


class InvoiceRepository:
    """Repository for invoice operations"""
    
    def __init__(self, db: Database):
        self.db = db
    
    def create_invoice(self, invoice_number: str, date: str, time: str, supplier: str = "", due_date: str = "") -> int:
        """Create new invoice header. `due_date` is the "Valuta placanja" -
        when this invoice must be paid to the supplier - unrelated to the
        printed Kalkulacija cena document."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """INSERT INTO invoice (invoice, date, time, supplier, due_date)
                   VALUES (?, ?, ?, ?, ?)""",
                (invoice_number, date, time, supplier, due_date)
            )
            return cursor.lastrowid
    
    def add_invoice_item(
        self,
        invoice_id: int,
        item: str,
        price: float,
        quantity: float,
        item_id: Optional[int] = None,
        purchase_price: float = 0,
        vat_rate: float = 0.20,
    ):
        """Add item to invoice. `price`/`quantity`/`total` are the selling
        (Prodajna vrednost) side; `purchase_price` + `vat_rate` are the
        Kalkulacija cena purchase-side snapshot - see pdf_kalkulacija.py."""
        total = price * quantity
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """INSERT INTO invoice_data
                   (invoice_id, item, price, quantity, total, item_id, purchase_price, vat_rate)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                (invoice_id, item, price, quantity, total, item_id, purchase_price, vat_rate)
            )
    
    def get_all_invoices(self) -> List[Dict[str, Any]]:
        """Get all invoice headers"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT * FROM invoice ORDER BY id ASC"""
            )
            return [dict(row) for row in cursor.fetchall()]
    
    def get_invoice_details(self, invoice_id: int) -> Optional[Dict[str, Any]]:
        """Get complete invoice with all items"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            
            # Get invoice header
            cursor.execute(
                "SELECT * FROM invoice WHERE id = ?",
                (invoice_id,)
            )
            header = cursor.fetchone()
            if not header:
                return None
            
            # Get invoice items - barcode isn't stored on invoice_data itself,
            # so it's pulled from the resolved inventory row for display.
            cursor.execute(
                """SELECT invoice_data.*, inventory.barcode AS barcode
                   FROM invoice_data
                   LEFT JOIN inventory ON inventory.id = invoice_data.item_id
                   WHERE invoice_data.invoice_id = ?
                   ORDER BY invoice_data.id""",
                (invoice_id,)
            )
            items = [dict(row) for row in cursor.fetchall()]
            
            return {
                "header": dict(header),
                "items": items,
                "total": sum(item["total"] for item in items)
            }

    def get_invoices_for_supplier(self, supplier_name: str) -> List[Dict[str, Any]]:
        """Every invoice (Prijem robe) header billed to this supplier, each
        with its own items/total already attached - the full data
        _build_supplier_ledger needs for its Duguje rows. `invoice.supplier`
        is a free-text string (not an FK to suppliers.id), matched here by
        exact equality - renaming a supplier after invoices exist will
        orphan those older invoices from its ledger, a known limitation of
        the current free-text design, not fixed here."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            # invoice.date is 'DD.MM.YYYY' (display format, not ISO) - can't
            # be sorted in SQL, so order by id here and let the caller
            # (_build_supplier_ledger) do the real chronological sort after
            # converting each header's date.
            cursor.execute(
                "SELECT * FROM invoice WHERE supplier = ? ORDER BY id",
                (supplier_name,)
            )
            headers = [dict(row) for row in cursor.fetchall()]
            if not headers:
                return []
            invoice_ids = [h["id"] for h in headers]
            placeholders = ",".join("?" * len(invoice_ids))
            cursor.execute(
                f"SELECT * FROM invoice_data WHERE invoice_id IN ({placeholders})",
                invoice_ids
            )
            items_by_invoice: Dict[int, List[Dict[str, Any]]] = {}
            for row in cursor.fetchall():
                items_by_invoice.setdefault(row["invoice_id"], []).append(dict(row))
            results = []
            for h in headers:
                items = items_by_invoice.get(h["id"], [])
                # What we owe the supplier is the purchase cost
                # (purchase_price * quantity), not invoice_data.total, which
                # is the resale/selling value (price * quantity) - using the
                # latter would make the ledger show our own retail markup as
                # debt we never owed the supplier.
                purchase_total = sum((i["purchase_price"] or 0) * i["quantity"] for i in items)
                results.append({"header": h, "items": items, "total": purchase_total})
            return results

    def get_invoices_for_item(self, item_id: int) -> List[Dict[str, Any]]:
        """Every invoice (Prijem robe) line that received this inventory
        item, newest first, with its invoice header fields flattened in -
        lets Zalihe show "when was this item imported" without a separate
        header lookup per row. invoice.date is stored 'DD.MM.YYYY' (display
        format, not ISO) so it can't be sorted/compared in SQL - converted
        and sorted here instead."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT invoice.id AS invoice_id, invoice.invoice AS invoice_number,
                          invoice.date AS date, invoice.supplier AS supplier,
                          invoice.due_date AS due_date,
                          invoice_data.price AS price, invoice_data.quantity AS quantity,
                          invoice_data.total AS total, invoice_data.purchase_price AS purchase_price,
                          invoice_data.vat_rate AS vat_rate
                   FROM invoice_data
                   JOIN invoice ON invoice.id = invoice_data.invoice_id
                   WHERE invoice_data.item_id = ?""",
                (item_id,)
            )
            rows = [dict(row) for row in cursor.fetchall()]
            for row in rows:
                row["date"] = serbian_date_to_iso(row["date"])
            rows.sort(key=lambda r: (r["date"], r["invoice_id"]), reverse=True)
            return rows


class UserRepository:
    """Class for user management"""

    def __init__(self, db: Database):
        self.db = db

    def _check_lockout(self, cursor, username: str, max_attempts: int, lockout_minutes: int) -> Optional[str]:
        """Shared brute-force check for both password and PIN login, keyed by
        the same `username` so either method locks the whole account.
        Returns None if not locked, else "locked:X" (X = remaining minutes)."""
        cursor.execute(
            """SELECT COUNT(*) FROM login_attempts
               WHERE username = ? AND success = 0
               AND attempt_time > datetime('now', ? || ' minutes')""",
            (username, -lockout_minutes)
        )
        failed_count = cursor.fetchone()[0]
        if failed_count < max_attempts:
            return None

        cursor.execute(
            """SELECT MIN(attempt_time) FROM login_attempts
               WHERE username = ? AND success = 0
               AND attempt_time > datetime('now', ? || ' minutes')""",
            (username, -lockout_minutes)
        )
        row = cursor.fetchone()
        if row and row[0]:
            from datetime import datetime
            first_attempt = datetime.fromisoformat(row[0])
            now = datetime.now()
            elapsed = (now - first_attempt).total_seconds() / 60
            remaining = int(lockout_minutes - elapsed) + 1
            return f"locked:{max(1, remaining)}"
        return f"locked:{lockout_minutes}"

    def authenticate(self, username: str, password: str,
                     max_attempts: int = 5, lockout_minutes: int = 15) -> tuple:
        """
        Verify username and password with brute-force protection.

        Supports both legacy SHA-256 and new bcrypt password hashes.
        Legacy passwords are automatically upgraded to bcrypt on successful login.

        Args:
            username: The username to authenticate
            password: The password to verify
            max_attempts: Maximum failed attempts before lockout
            lockout_minutes: Duration of lockout in minutes

        Returns:
            Tuple of (user_dict or None, error_message or None)
            - (user, None) on success
            - (None, "locked:X") if locked out (X = remaining minutes)
            - (None, "invalid") if credentials invalid
        """
        import hashlib
        import bcrypt

        with self.db.get_connection() as conn:
            cursor = conn.cursor()

            lockout = self._check_lockout(cursor, username, max_attempts, lockout_minutes)
            if lockout:
                return (None, lockout)

            # Get user by username
            cursor.execute(
                "SELECT * FROM users WHERE username = ? AND is_active = 1",
                (username,)
            )
            row = cursor.fetchone()

            if not row:
                # Record failed attempt for non-existent users (prevent enumeration)
                cursor.execute(
                    "INSERT INTO login_attempts (username, success) VALUES (?, 0)",
                    (username,)
                )
                return (None, "invalid")

            user = dict(row)
            stored_hash = user['password_hash']
            authenticated = False

            # Check if it's a bcrypt hash (starts with $2b$ or $2a$ or $2y$)
            if stored_hash.startswith('$2'):
                # Modern bcrypt verification
                if bcrypt.checkpw(password.encode(), stored_hash.encode()):
                    authenticated = True
                    cursor.execute(
                        "UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE id = ?",
                        (user['id'],)
                    )
            else:
                # Legacy SHA-256 verification
                legacy_hash = hashlib.sha256(password.encode()).hexdigest()
                if stored_hash == legacy_hash:
                    authenticated = True
                    # Migrate to bcrypt on successful login
                    new_hash = bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()
                    cursor.execute(
                        "UPDATE users SET password_hash = ?, last_login = CURRENT_TIMESTAMP WHERE id = ?",
                        (new_hash, user['id'])
                    )

            if authenticated:
                # Clear failed attempts and record success
                cursor.execute(
                    "DELETE FROM login_attempts WHERE username = ? AND success = 0",
                    (username,)
                )
                cursor.execute(
                    "INSERT INTO login_attempts (username, success) VALUES (?, 1)",
                    (username,)
                )
                return (user, None)
            else:
                # Record failed attempt
                cursor.execute(
                    "INSERT INTO login_attempts (username, success) VALUES (?, 0)",
                    (username,)
                )
                return (None, "invalid")

    def authenticate_pin(self, user_id: int, pin: str,
                         max_attempts: int = 5, lockout_minutes: int = 15) -> tuple:
        """Verify a cashier's quick-login PIN, with the same brute-force
        protection as authenticate() (shared login_attempts lockout, keyed by
        the account's username so either method locks the whole account).
        Admin accounts can never authenticate via PIN.

        Returns the same (user_dict or None, error_message or None) shape as
        authenticate(), plus (None, "no_pin") if this account has none set.
        """
        import bcrypt

        with self.db.get_connection() as conn:
            cursor = conn.cursor()

            cursor.execute("SELECT * FROM users WHERE id = ? AND is_active = 1", (user_id,))
            row = cursor.fetchone()
            if not row:
                return (None, "invalid")
            user = dict(row)

            if user['role'] == 'admin':
                return (None, "invalid")
            if not user.get('pin_hash'):
                return (None, "no_pin")

            username = user['username']

            lockout = self._check_lockout(cursor, username, max_attempts, lockout_minutes)
            if lockout:
                return (None, lockout)

            authenticated = bcrypt.checkpw(pin.encode(), user['pin_hash'].encode())

            if authenticated:
                cursor.execute(
                    "UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE id = ?",
                    (user['id'],)
                )
                cursor.execute(
                    "DELETE FROM login_attempts WHERE username = ? AND success = 0",
                    (username,)
                )
                cursor.execute(
                    "INSERT INTO login_attempts (username, success) VALUES (?, 1)",
                    (username,)
                )
                return (user, None)
            else:
                cursor.execute(
                    "INSERT INTO login_attempts (username, success) VALUES (?, 0)",
                    (username,)
                )
                return (None, "invalid")

    def set_pin(self, user_id: int, pin: Optional[str]) -> bool:
        """Set (bcrypt-hashed) or clear (pin=None/empty) a cashier's quick-login PIN."""
        import bcrypt
        pin_hash = bcrypt.hashpw(pin.encode(), bcrypt.gensalt()).decode() if pin else None
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("UPDATE users SET pin_hash = ? WHERE id = ?", (pin_hash, user_id))
            return cursor.rowcount > 0

    def get_pin_login_candidates(self) -> List[Dict[str, Any]]:
        """Active, non-admin accounts with a PIN set - shown on the
        pre-login quick-switch screen. Only id/full_name, never the hash."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT id, full_name FROM users
                   WHERE is_active = 1 AND role != 'admin' AND pin_hash IS NOT NULL
                   ORDER BY full_name"""
            )
            return [dict(row) for row in cursor.fetchall()]

    def get_all_users(self) -> List[Dict[str, Any]]:
        """Get all users (for admin)"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT * FROM users ORDER BY username")
            return [dict(row) for row in cursor.fetchall()]

    def create_user(self, username: str, password: str, full_name: str, role: str) -> int:
        """Create new user with bcrypt password hashing"""
        import bcrypt
        password_hash = bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()

        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """INSERT INTO users (username, password_hash, full_name, role)
                   VALUES (?, ?, ?, ?)""",
                (username, password_hash, full_name, role)
            )
            return cursor.lastrowid

    def update_password(self, user_id: int, new_password: str) -> bool:
        """Change user password using bcrypt"""
        import bcrypt
        password_hash = bcrypt.hashpw(new_password.encode(), bcrypt.gensalt()).decode()

        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "UPDATE users SET password_hash = ? WHERE id = ?",
                (password_hash, user_id)
            )
            return cursor.rowcount > 0

    def de_activate_user(self, user_id: int, is_active: int) -> bool:
        """Activate/Deactivate user (soft-delete)"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "UPDATE users SET is_active = ? WHERE id = ?",
                (is_active, user_id)
            )
            return cursor.rowcount > 0


    # In pos_db_layer.py, UserRepository class

    def delete_user(self, user_id: int) -> bool:
        """
        Permanently delete a user from the database

        WARNING: This is a hard delete - cannot be undone!
        Consider preventing deletion of:
        - The last admin user
        - Currently logged-in user
        """
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("DELETE FROM users WHERE id = ?", (user_id,))
            return cursor.rowcount > 0

    def get_username(self, user_id: int) -> Optional[str]:
        """The user's current username, or None if the account is gone."""
        with self.db.get_connection() as conn:
            row = conn.execute("SELECT username FROM users WHERE id = ?", (user_id,)).fetchone()
            return row[0] if row else None

    def update_username(self, user_id: int, username: str) -> bool:
        """Rename an account. Sales and orders point at the id, so they follow."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("UPDATE users SET username = ? WHERE id = ?", (username, user_id))
            return cursor.rowcount > 0

    def update_user_info(self, user_id: int, full_name: str, role: str) -> bool:
        """Update user full_name and role"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "UPDATE users SET full_name = ?, role = ? WHERE id = ?",
                (full_name, role, user_id)
            )
            return cursor.rowcount > 0

    def record_login_attempt(self, username: str, success: bool) -> None:
        """Record a login attempt (successful or failed)"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "INSERT INTO login_attempts (username, success) VALUES (?, ?)",
                (username, 1 if success else 0)
            )

    def get_failed_attempts_count(self, username: str, minutes: int = 15) -> int:
        """Get count of failed login attempts in the last N minutes"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT COUNT(*) FROM login_attempts
                   WHERE username = ? AND success = 0
                   AND attempt_time > datetime('now', ? || ' minutes')""",
                (username, -minutes)
            )
            return cursor.fetchone()[0]

    def clear_failed_attempts(self, username: str) -> None:
        """Clear failed login attempts for a user (call on successful login)"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "DELETE FROM login_attempts WHERE username = ? AND success = 0",
                (username,)
            )

    def is_locked_out(self, username: str, max_attempts: int = 5, lockout_minutes: int = 15) -> tuple:
        """
        Check if user is locked out due to too many failed attempts.

        Returns:
            (is_locked: bool, remaining_minutes: int)
        """
        failed_count = self.get_failed_attempts_count(username, lockout_minutes)
        if failed_count >= max_attempts:
            # Get time of first failed attempt in the window to calculate remaining lockout
            with self.db.get_connection() as conn:
                cursor = conn.cursor()
                cursor.execute(
                    """SELECT MIN(attempt_time) FROM login_attempts
                       WHERE username = ? AND success = 0
                       AND attempt_time > datetime('now', ? || ' minutes')""",
                    (username, -lockout_minutes)
                )
                row = cursor.fetchone()
                if row and row[0]:
                    from datetime import datetime
                    first_attempt = datetime.fromisoformat(row[0])
                    now = datetime.now()
                    elapsed = (now - first_attempt).total_seconds() / 60
                    remaining = int(lockout_minutes - elapsed) + 1
                    return (True, max(1, remaining))
            return (True, lockout_minutes)
        return (False, 0)


class RefundRepository:
    """Repository for refund operations"""
    
    def __init__(self, db: Database):
        self.db = db
    
    def record_refund(
        self, 
        original_sale_id: int, 
        item: str, 
        quantity: float, 
        refund_amount: float,
        refund_method: str,
        reason: str = "",
        processed_by: Optional[int] = None
    ) -> int:
        """Record a refund transaction"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """INSERT INTO refunds 
                   (original_sale_id, item, quantity, refund_amount, reason, refund_method, processed_by)
                   VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (original_sale_id, item, quantity, refund_amount, reason, refund_method, processed_by)
            )
            return cursor.lastrowid
    
    def get_refunds_by_date(self, date: str) -> List[Dict[str, Any]]:
        """Get all refunds for a date"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT * FROM refunds
                   WHERE DATE(created_at, '-5 hours') = ?
                   ORDER BY created_at DESC""",
                (date,)
            )
            return [dict(row) for row in cursor.fetchall()]

    def get_recent_refunds(self, limit: int = 100) -> List[Dict[str, Any]]:
        """Get recent refunds ordered by date"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "SELECT * FROM refunds ORDER BY created_at DESC LIMIT ?",
                (limit,)
            )
            return [dict(row) for row in cursor.fetchall()]

    def get_refunded_quantities_for_sale(self, sale_id: int) -> Dict[str, float]:
        """Get total refunded quantity per item for a given sale."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT item, SUM(quantity) as total_refunded
                   FROM refunds
                   WHERE original_sale_id = ?
                   GROUP BY item""",
                (sale_id,)
            )
            return {row['item']: row['total_refunded'] for row in cursor.fetchall()}

    def get_sponsor_adjustments_for_buyer(self, sponsor_buyer_id: int) -> List[Dict[str, Any]]:
        """Every sponsor_return/sponsor_settle adjustment against this
        loyalty buyer's sponsor sales - for the Kartica kupca ledger's
        Potrazuje rows (goods returned unused, or restocked so they can be
        properly re-sold and fiscally paid for)."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT r.* FROM refunds r
                   JOIN sales s ON s.id = r.original_sale_id
                   WHERE s.sponsor_buyer_id = ? AND r.reason IN ('sponsor_return', 'sponsor_settle')
                   ORDER BY r.created_at DESC""",
                (sponsor_buyer_id,)
            )
            return [dict(row) for row in cursor.fetchall()]


class CustomerRepository:
    """Repository for customer management"""
    
    def __init__(self, db: Database):
        self.db = db
    
    def get_all(self, include_loyalty: bool = False, loyalty_only: bool = False) -> List[Dict[str, Any]]:
        """Get all customers.

        By default, "Lojaliti" buyers (is_loyalty_buyer=1) are excluded - they
        are hidden from the normal Kupci list and never offered in the normal
        buyer picker, since they only appear via the hidden loyalty-buyer
        pickers (admin list reveal, Ctrl+F12 table settlement).
        """
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            if loyalty_only:
                cursor.execute("SELECT * FROM customers WHERE is_loyalty_buyer = 1 ORDER BY sr_sort(name), name")
            elif include_loyalty:
                cursor.execute("SELECT * FROM customers ORDER BY sr_sort(name), name")
            else:
                cursor.execute("SELECT * FROM customers WHERE is_loyalty_buyer = 0 OR is_loyalty_buyer IS NULL ORDER BY sr_sort(name), name")
            return [dict(row) for row in cursor.fetchall()]

    def search(self, search_term: str, include_loyalty: bool = False, loyalty_only: bool = False) -> List[Dict[str, Any]]:
        """Search customers by name or company (same loyalty-visibility rules as get_all)."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            base = "SELECT * FROM customers WHERE (fold_sr(name) LIKE ? OR fold_sr(company_name) LIKE ?)"
            params: List[Any] = [fold_like(search_term), fold_like(search_term)]
            if loyalty_only:
                base += " AND is_loyalty_buyer = 1"
            elif not include_loyalty:
                base += " AND (is_loyalty_buyer = 0 OR is_loyalty_buyer IS NULL)"
            cursor.execute(base + " ORDER BY sr_sort(name), name", params)
            return [dict(row) for row in cursor.fetchall()]
    
    def get_by_id(self, customer_id: int) -> Optional[Dict[str, Any]]:
        """Get customer by ID"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT * FROM customers WHERE id = ?", (customer_id,))
            row = cursor.fetchone()
            return dict(row) if row else None

    def get_by_pib(self, pib: str) -> List[Dict[str, Any]]:
        """All customers with this PIB - used by the PIB-merged partner view
        (the same company may appear as both a customer and a supplier)."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT * FROM customers WHERE pib = ? AND pib != ''", (pib,))
            return [dict(row) for row in cursor.fetchall()]

    def create(
        self,
        name: str,
        company_name: str = "",
        pib: str = "",
        mb: str = "",
        jmbg: str = "",
        jbkjs: str = "",
        address: str = "",
        city: str = "",
        postal_code: str = "",
        phone: str = "",
        email: str = "",
        is_company: bool = False,
        notes: str = "",
        is_budget_user: bool = False,
        is_loyalty_buyer: bool = False
    ) -> int:
        """Create new customer"""
        budget_user = 1 if (is_company and is_budget_user) else 0
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """INSERT INTO customers
                   (name, company_name, pib, mb, jmbg, jbkjs, address, city, postal_code, phone, email, is_company, notes, is_budget_user, is_loyalty_buyer)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (name, company_name, pib, mb, jmbg, jbkjs, address, city, postal_code, phone, email,
                 1 if is_company else 0, notes, budget_user, 1 if is_loyalty_buyer else 0)
            )
            return cursor.lastrowid

    def update(
        self,
        customer_id: int,
        name: str,
        company_name: str = "",
        pib: str = "",
        mb: str = "",
        jmbg: str = "",
        jbkjs: str = "",
        address: str = "",
        city: str = "",
        postal_code: str = "",
        phone: str = "",
        email: str = "",
        is_company: bool = False,
        notes: str = "",
        is_budget_user: bool = False,
        is_loyalty_buyer: bool = False
    ) -> bool:
        """Update customer"""
        budget_user = 1 if (is_company and is_budget_user) else 0
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """UPDATE customers
                   SET name=?, company_name=?, pib=?, mb=?, jmbg=?, jbkjs=?, address=?, city=?,
                       postal_code=?, phone=?, email=?, is_company=?, notes=?, is_budget_user=?, is_loyalty_buyer=?
                   WHERE id=?""",
                (name, company_name, pib, mb, jmbg, jbkjs, address, city, postal_code, phone, email,
                 1 if is_company else 0, notes, budget_user, 1 if is_loyalty_buyer else 0, customer_id)
            )
            return cursor.rowcount > 0

    def delete(self, customer_id: int) -> bool:
        """Delete customer by ID"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("DELETE FROM customers WHERE id = ?", (customer_id,))
            return cursor.rowcount > 0


class CustomerPaymentRepository:
    """Kartica kupca's payment ledger - lump-sum payments logged against a
    customer, independent of (and in addition to) the per-bill sales.paid
    flag History's "mark paid" button uses."""

    def __init__(self, db: Database):
        self.db = db

    def create(
        self,
        customer_id: int,
        amount: float,
        payment_date: str,
        notes: str = "",
        created_by: Optional[int] = None,
    ) -> int:
        """Records the payment, then settles it against this customer's
        oldest unpaid bills first (FIFO), in the same transaction - a
        wire-transfer bill (customer_id-linked) or a sponsor/"lojaliti" sale
        (sponsor_buyer_id-linked, this same customer row - this is the "off
        the books" settlement path for loyalty-buyer debt). A bill only
        fully covered by the running total flips to paid=1 (same flag/
        meaning as mark_paid); any leftover (a partial next bill, or a plain
        overpayment) is parked in customers.credit_balance for next time.

        A sponsor sale's remaining debt is reduced by any sponsor_return/
        sponsor_settle refunds already recorded against it (partial returns
        and fiscal-resale settlements - see RefundService), unlike a
        wire-transfer bill which has no such adjustment today."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """INSERT INTO customer_payments (customer_id, amount, payment_date, notes, created_by)
                   VALUES (?, ?, ?, ?, ?)""",
                (customer_id, amount, payment_date, notes, created_by)
            )
            payment_id = cursor.lastrowid

            cursor.execute("SELECT credit_balance FROM customers WHERE id = ?", (customer_id,))
            row = cursor.fetchone()
            credit = (row['credit_balance'] or 0) + amount

            cursor.execute(
                """SELECT id, total_amount, sale_type FROM sales
                   WHERE (customer_id = ? AND payment_type = 'wire_transfer' AND paid = 0)
                      OR (sponsor_buyer_id = ? AND sale_type = 'sponsor' AND paid = 0)
                   ORDER BY created_at ASC""",
                (customer_id, customer_id)
            )
            for bill in cursor.fetchall():
                owed = bill['total_amount']
                if bill['sale_type'] == 'sponsor':
                    cursor.execute(
                        """SELECT COALESCE(SUM(refund_amount), 0) AS adjusted FROM refunds
                           WHERE original_sale_id = ? AND reason IN ('sponsor_return', 'sponsor_settle')""",
                        (bill['id'],)
                    )
                    owed -= cursor.fetchone()['adjusted']
                    if owed <= 0:
                        cursor.execute("UPDATE sales SET paid = 1 WHERE id = ?", (bill['id'],))
                        continue
                if credit < owed:
                    break
                cursor.execute("UPDATE sales SET paid = 1 WHERE id = ?", (bill['id'],))
                credit -= owed

            cursor.execute("UPDATE customers SET credit_balance = ? WHERE id = ?", (credit, customer_id))
            return payment_id

    def delete(self, customer_id: int, payment_id: int) -> bool:
        """Undo a payment logged by mistake, including the bills it settled:
        its amount comes back out of credit_balance, and while that leaves
        the balance short, the newest auto-settled bill is reopened (the
        reverse of create's oldest-first order). Bills with a paid_at were
        confirmed by hand in History, not by a payment, so they stay paid.

        credit_balance may legitimately end up negative when the settled
        bills were since removed by the year rollover - the next payment then
        covers that shortfall first."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "SELECT amount FROM customer_payments WHERE id = ? AND customer_id = ?",
                (payment_id, customer_id)
            )
            payment = cursor.fetchone()
            if not payment:
                return False
            cursor.execute("DELETE FROM customer_payments WHERE id = ?", (payment_id,))

            cursor.execute("SELECT credit_balance FROM customers WHERE id = ?", (customer_id,))
            row = cursor.fetchone()
            credit = ((row['credit_balance'] if row else 0) or 0) - payment['amount']

            cursor.execute(
                """SELECT s.id, s.total_amount - CASE WHEN s.sale_type = 'sponsor' THEN COALESCE((
                              SELECT SUM(r.refund_amount) FROM refunds r
                              WHERE r.original_sale_id = s.id
                                AND r.reason IN ('sponsor_return', 'sponsor_settle')), 0)
                          ELSE 0 END AS owed
                   FROM sales s
                   WHERE s.paid = 1 AND s.paid_at IS NULL
                     AND ((s.customer_id = ? AND s.payment_type = 'wire_transfer')
                       OR (s.sponsor_buyer_id = ? AND s.sale_type = 'sponsor'))
                   ORDER BY s.created_at DESC, s.id DESC""",
                (customer_id, customer_id)
            )
            for bill in cursor.fetchall():
                if credit > -0.005:  # float dust, not a real shortfall
                    break
                if bill['owed'] <= 0:
                    continue
                cursor.execute("UPDATE sales SET paid = 0 WHERE id = ?", (bill['id'],))
                credit += bill['owed']

            cursor.execute("UPDATE customers SET credit_balance = ? WHERE id = ?", (credit, customer_id))
            return True

    def get_all(self, customer_id: int, start: Optional[str] = None, end: Optional[str] = None) -> List[Dict[str, Any]]:
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            where = ["customer_id = ?"]
            params: List[Any] = [customer_id]
            if start:
                where.append("DATE(payment_date, '-5 hours') >= ?")
                params.append(start)
            if end:
                where.append("DATE(payment_date, '-5 hours') <= ?")
                params.append(end)
            cursor.execute(
                f"SELECT * FROM customer_payments WHERE {' AND '.join(where)} ORDER BY payment_date DESC, id DESC",
                params
            )
            return [dict(row) for row in cursor.fetchall()]

    def get_total(self, customer_id: int) -> float:
        """Lifetime total paid - unaffected by any view-level date filter."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "SELECT COALESCE(SUM(amount), 0) AS total FROM customer_payments WHERE customer_id = ?",
                (customer_id,)
            )
            return cursor.fetchone()['total']


class SupplierRepository:
    """Repository for the suppliers list (name/contact autocomplete on Prijem robe)"""

    def __init__(self, db: Database):
        self.db = db

    def get_all(self) -> List[Dict[str, Any]]:
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT * FROM suppliers ORDER BY sr_sort(name), name")
            return [dict(row) for row in cursor.fetchall()]

    def search(self, search_term: str) -> List[Dict[str, Any]]:
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "SELECT * FROM suppliers WHERE fold_sr(name) LIKE ? ORDER BY sr_sort(name), name",
                (fold_like(search_term),)
            )
            return [dict(row) for row in cursor.fetchall()]

    def get_by_id(self, supplier_id: int) -> Optional[Dict[str, Any]]:
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT * FROM suppliers WHERE id = ?", (supplier_id,))
            row = cursor.fetchone()
            return dict(row) if row else None

    def get_by_pib(self, pib: str) -> List[Dict[str, Any]]:
        """All suppliers with this PIB - see CustomerRepository.get_by_pib."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT * FROM suppliers WHERE pib = ? AND pib != ''", (pib,))
            return [dict(row) for row in cursor.fetchall()]

    def create(
        self,
        name: str,
        company_name: str = "",
        pib: str = "",
        mb: str = "",
        address: str = "",
        city: str = "",
        postal_code: str = "",
        phone: str = "",
        email: str = "",
        notes: str = "",
    ) -> int:
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """INSERT INTO suppliers
                   (name, company_name, pib, mb, address, city, postal_code, phone, email, notes)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (name, company_name, pib, mb, address, city, postal_code, phone, email, notes)
            )
            return cursor.lastrowid

    def update(
        self,
        supplier_id: int,
        name: str,
        company_name: str = "",
        pib: str = "",
        mb: str = "",
        address: str = "",
        city: str = "",
        postal_code: str = "",
        phone: str = "",
        email: str = "",
        notes: str = "",
    ) -> bool:
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """UPDATE suppliers
                   SET name=?, company_name=?, pib=?, mb=?, address=?, city=?,
                       postal_code=?, phone=?, email=?, notes=?
                   WHERE id=?""",
                (name, company_name, pib, mb, address, city, postal_code, phone, email, notes, supplier_id)
            )
            return cursor.rowcount > 0

    def delete(self, supplier_id: int) -> bool:
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("DELETE FROM suppliers WHERE id = ?", (supplier_id,))
            return cursor.rowcount > 0


class SupplierPaymentRepository:
    """Kartica dobavljaca's payment ledger - lump-sum payments logged against
    a supplier. Unlike CustomerPaymentRepository, this never auto-settles
    anything: every invoice (Prijem robe) is a debt until paid, and the
    ledger (pos_api.py's _build_supplier_ledger) simply nets invoices against
    payments at read time - there's no per-invoice "paid" flag to flip."""

    def __init__(self, db: Database):
        self.db = db

    def create(
        self,
        supplier_id: int,
        amount: float,
        payment_date: str,
        notes: str = "",
        created_by: Optional[int] = None,
    ) -> int:
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """INSERT INTO supplier_payments (supplier_id, amount, payment_date, notes, created_by)
                   VALUES (?, ?, ?, ?, ?)""",
                (supplier_id, amount, payment_date, notes, created_by)
            )
            return cursor.lastrowid

    def delete(self, supplier_id: int, payment_id: int) -> bool:
        """Remove a payment logged by mistake."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "DELETE FROM supplier_payments WHERE id = ? AND supplier_id = ?",
                (payment_id, supplier_id)
            )
            return cursor.rowcount > 0

    def get_all(self, supplier_id: int, start: Optional[str] = None, end: Optional[str] = None) -> List[Dict[str, Any]]:
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            where = ["supplier_id = ?"]
            params: List[Any] = [supplier_id]
            if start:
                where.append("DATE(payment_date, '-5 hours') >= ?")
                params.append(start)
            if end:
                where.append("DATE(payment_date, '-5 hours') <= ?")
                params.append(end)
            cursor.execute(
                f"SELECT * FROM supplier_payments WHERE {' AND '.join(where)} ORDER BY payment_date DESC, id DESC",
                params
            )
            return [dict(row) for row in cursor.fetchall()]

    def get_total(self, supplier_id: int) -> float:
        """Lifetime total paid - unaffected by any view-level date filter."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "SELECT COALESCE(SUM(amount), 0) AS total FROM supplier_payments WHERE supplier_id = ?",
                (supplier_id,)
            )
            return cursor.fetchone()['total']


# ============================================================
# Restaurant Mode Repositories
# ============================================================

class TableRepository:
    """Repository for restaurant table management"""

    def __init__(self, db: Database):
        self.db = db

    def get_all(self) -> List[Dict[str, Any]]:
        """Get all tables ordered by position"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                SELECT * FROM restaurant_tables
                ORDER BY position_row, position_col
            """)
            return [dict(row) for row in cursor.fetchall()]

    def get_by_id(self, table_id: int) -> Optional[Dict[str, Any]]:
        """Get table by ID"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT * FROM restaurant_tables WHERE id = ?", (table_id,))
            row = cursor.fetchone()
            return dict(row) if row else None

    def create(self, name: str, row: int = 0, col: int = 0, capacity: int = 4,
               shape: str = 'rectangle') -> int:
        """Create new table"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """INSERT INTO restaurant_tables (name, position_row, position_col, capacity, shape)
                   VALUES (?, ?, ?, ?, ?)""",
                (name, row, col, capacity, shape)
            )
            return cursor.lastrowid

    def update(self, table_id: int, name: str, row: int, col: int, capacity: int,
               shape: str = 'rectangle') -> bool:
        """Update table"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """UPDATE restaurant_tables
                   SET name=?, position_row=?, position_col=?, capacity=?, shape=?
                   WHERE id=?""",
                (name, row, col, capacity, shape, table_id)
            )
            return cursor.rowcount > 0

    def get_by_position(self, row: int, col: int, exclude_id: Optional[int] = None) -> Optional[Dict[str, Any]]:
        """Get the table occupying a grid cell, if any (for placement collision checks)"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            if exclude_id is not None:
                cursor.execute(
                    "SELECT * FROM restaurant_tables WHERE position_row=? AND position_col=? AND id != ?",
                    (row, col, exclude_id)
                )
            else:
                cursor.execute(
                    "SELECT * FROM restaurant_tables WHERE position_row=? AND position_col=?",
                    (row, col)
                )
            row_data = cursor.fetchone()
            return dict(row_data) if row_data else None

    def get_by_name(self, name: str, exclude_id: Optional[int] = None) -> Optional[Dict[str, Any]]:
        """Get a table by name, for uniqueness checks"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            if exclude_id is not None:
                cursor.execute(
                    "SELECT * FROM restaurant_tables WHERE name = ? AND id != ?",
                    (name, exclude_id)
                )
            else:
                cursor.execute("SELECT * FROM restaurant_tables WHERE name = ?", (name,))
            row = cursor.fetchone()
            return dict(row) if row else None

    def set_active(self, table_id: int, is_active: bool) -> bool:
        """Set table active/inactive"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "UPDATE restaurant_tables SET is_active = ? WHERE id = ?",
                (1 if is_active else 0, table_id)
            )
            return cursor.rowcount > 0

    def delete(self, table_id: int) -> bool:
        """Delete table"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("DELETE FROM restaurant_tables WHERE id = ?", (table_id,))
            return cursor.rowcount > 0

    def get_tables_with_status(self) -> List[Dict[str, Any]]:
        """Get all active tables with their current session status"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                SELECT
                    t.*,
                    s.id as session_id,
                    s.status as session_status,
                    s.opened_at,
                    COALESCE(s.total_amount, 0) as current_total,
                    COALESCE(NULLIF(u.full_name, ''), u.username) as waiter_name
                FROM restaurant_tables t
                LEFT JOIN table_sessions s ON t.id = s.table_id AND s.status = 'open'
                LEFT JOIN users u ON s.waiter_id = u.id
                WHERE t.is_active = 1
                ORDER BY t.position_row, t.position_col
            """)
            return [dict(row) for row in cursor.fetchall()]

    def get_merge_group(self, table_id: int) -> List[Dict[str, Any]]:
        """All tables in table_id's merge group (itself included), resolved
        to the group's primary first if table_id is itself a member -
        ordered by position. A standalone table returns just itself."""
        table = self.get_by_id(table_id)
        if not table:
            return []
        primary_id = table['merged_into'] or table_id
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """SELECT * FROM restaurant_tables
                   WHERE id = ? OR merged_into = ?
                   ORDER BY position_row, position_col""",
                (primary_id, primary_id)
            )
            return [dict(row) for row in cursor.fetchall()]

    def set_merged_into(self, table_id: int, primary_id: Optional[int]) -> bool:
        """Points table_id at primary_id's merge group, or pass None to
        make it standalone again (see TableService.merge_tables/unmerge_table)."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "UPDATE restaurant_tables SET merged_into = ? WHERE id = ?",
                (primary_id, table_id)
            )
            return cursor.rowcount > 0


class TableSessionRepository:
    """Repository for table sessions (when tables are occupied)"""

    def __init__(self, db: Database):
        self.db = db

    def get_open_session(self, table_id: int) -> Optional[Dict[str, Any]]:
        """Get currently open session for a table"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                SELECT * FROM table_sessions
                WHERE table_id = ? AND status = 'open'
            """, (table_id,))
            row = cursor.fetchone()
            return dict(row) if row else None

    def get_by_id(self, session_id: int) -> Optional[Dict[str, Any]]:
        """Get session by ID"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT * FROM table_sessions WHERE id = ?", (session_id,))
            row = cursor.fetchone()
            return dict(row) if row else None

    def open_session(self, table_id: int, waiter_id: int = None) -> int:
        """Open a session for a table. If another request opened one a moment
        earlier, returns that one - a table never has two."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """INSERT INTO table_sessions (table_id, waiter_id, status, opened_at)
                   VALUES (?, ?, 'open', ?)
                   ON CONFLICT DO NOTHING""",
                (table_id, waiter_id, datetime.now().isoformat())
            )
            cursor.execute("SELECT id FROM table_sessions WHERE table_id = ? AND status = 'open'", (table_id,))
            return cursor.fetchone()[0]

    def close_session(self, session_id: int, payment_type: str = 'cash') -> bool:
        """Close a session (table paid and leaving)"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """UPDATE table_sessions
                   SET status = 'closed', closed_at = ?, payment_type = ?
                   WHERE id = ?""",
                (datetime.now().isoformat(), payment_type, session_id)
            )
            return cursor.rowcount > 0

    def update_total(self, session_id: int, total: float) -> bool:
        """Update session total amount"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "UPDATE table_sessions SET total_amount = ? WHERE id = ?",
                (total, session_id)
            )
            return cursor.rowcount > 0

    def update_waiter(self, session_id: int, waiter_id: int) -> bool:
        """Set the session's waiter to whoever is currently adding to the
        order - the "served by" shown on the floor plan reflects whoever is
        actively working the table, not just whoever happened to first open
        it (which can be a different person, e.g. a poll under a stale tab)."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "UPDATE table_sessions SET waiter_id = ? WHERE id = ?",
                (waiter_id, session_id)
            )
            return cursor.rowcount > 0

    def get_open_sessions(self) -> List[Dict[str, Any]]:
        """Get all currently open sessions"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                SELECT s.*, t.name as table_name, u.full_name as waiter_name
                FROM table_sessions s
                JOIN restaurant_tables t ON s.table_id = t.id
                LEFT JOIN users u ON s.waiter_id = u.id
                WHERE s.status = 'open'
                ORDER BY s.opened_at
            """)
            return [dict(row) for row in cursor.fetchall()]

    def save_last_ticket(self, session_id: int, ticket_text: str) -> bool:
        """Save last printed ticket for a session (for re-printing)"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "UPDATE table_sessions SET last_ticket = ? WHERE id = ?",
                (ticket_text, session_id)
            )
            return cursor.rowcount > 0

    def get_last_ticket(self, session_id: int) -> Optional[str]:
        """Get last printed ticket for a session"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "SELECT last_ticket FROM table_sessions WHERE id = ?",
                (session_id,)
            )
            row = cursor.fetchone()
            return row['last_ticket'] if row else None

    # ============================================================
    # Report Methods
    # ============================================================

    def get_sessions_by_date(self, date: str) -> List[Dict[str, Any]]:
        """Get all closed sessions for a specific date"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                SELECT s.*, t.name as table_name, u.full_name as waiter_name
                FROM table_sessions s
                JOIN restaurant_tables t ON s.table_id = t.id
                LEFT JOIN users u ON s.waiter_id = u.id
                WHERE DATE(s.closed_at, '-5 hours') = ? AND s.status = 'closed'
                ORDER BY s.closed_at
            """, (date,))
            return [dict(row) for row in cursor.fetchall()]

    def get_sales_by_table(self, date: str) -> List[Dict[str, Any]]:
        """Get sales grouped by table for a date"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                SELECT
                    t.id as table_id,
                    t.name as table_name,
                    COUNT(s.id) as session_count,
                    COALESCE(SUM(s.total_amount), 0) as total_revenue,
                    AVG(
                        CASE WHEN s.closed_at IS NOT NULL
                        THEN (julianday(s.closed_at) - julianday(s.opened_at)) * 24 * 60
                        ELSE NULL END
                    ) as avg_duration_minutes
                FROM restaurant_tables t
                LEFT JOIN table_sessions s ON t.id = s.table_id
                    AND DATE(s.closed_at, '-5 hours') = ? AND s.status = 'closed'
                WHERE t.is_active = 1
                GROUP BY t.id, t.name
                ORDER BY total_revenue DESC
            """, (date,))
            return [dict(row) for row in cursor.fetchall()]

    def get_sales_by_waiter(self, date: str) -> List[Dict[str, Any]]:
        """Get sales grouped by waiter for a date"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                SELECT
                    u.id as waiter_id,
                    u.full_name as waiter_name,
                    COUNT(s.id) as session_count,
                    COALESCE(SUM(s.total_amount), 0) as total_revenue,
                    AVG(s.total_amount) as avg_ticket
                FROM table_sessions s
                JOIN users u ON s.waiter_id = u.id
                WHERE DATE(s.closed_at, '-5 hours') = ? AND s.status = 'closed'
                GROUP BY u.id, u.full_name
                ORDER BY total_revenue DESC
            """, (date,))
            return [dict(row) for row in cursor.fetchall()]

    def get_turnover_stats(self, date: str) -> Dict[str, Any]:
        """Get table turnover statistics for a date"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                SELECT
                    COUNT(*) as total_sessions,
                    AVG(
                        (julianday(closed_at) - julianday(opened_at)) * 24 * 60
                    ) as avg_duration_minutes,
                    MIN(
                        (julianday(closed_at) - julianday(opened_at)) * 24 * 60
                    ) as min_duration_minutes,
                    MAX(
                        (julianday(closed_at) - julianday(opened_at)) * 24 * 60
                    ) as max_duration_minutes
                FROM table_sessions
                WHERE DATE(closed_at, '-5 hours') = ? AND status = 'closed'
                    AND closed_at IS NOT NULL AND opened_at IS NOT NULL
            """, (date,))
            row = cursor.fetchone()
            return dict(row) if row else {
                'total_sessions': 0,
                'avg_duration_minutes': 0,
                'min_duration_minutes': 0,
                'max_duration_minutes': 0
            }

    def get_session_history(self, limit: int = 50, table_id: int = None) -> List[Dict[str, Any]]:
        """Get recent session history"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            if table_id:
                cursor.execute("""
                    SELECT s.*, t.name as table_name, u.full_name as waiter_name
                    FROM table_sessions s
                    JOIN restaurant_tables t ON s.table_id = t.id
                    LEFT JOIN users u ON s.waiter_id = u.id
                    WHERE s.table_id = ? AND s.status = 'closed'
                    ORDER BY s.closed_at DESC
                    LIMIT ?
                """, (table_id, limit))
            else:
                cursor.execute("""
                    SELECT s.*, t.name as table_name, u.full_name as waiter_name
                    FROM table_sessions s
                    JOIN restaurant_tables t ON s.table_id = t.id
                    LEFT JOIN users u ON s.waiter_id = u.id
                    WHERE s.status = 'closed'
                    ORDER BY s.closed_at DESC
                    LIMIT ?
                """, (limit,))
            return [dict(row) for row in cursor.fetchall()]


class TableOrderRepository:
    """Repository for orders within a table session"""

    def __init__(self, db: Database):
        self.db = db

    def get_session_orders(self, session_id: int) -> List[Dict[str, Any]]:
        """Get all orders for a session"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                SELECT * FROM table_orders
                WHERE session_id = ?
                ORDER BY created_at
            """, (session_id,))
            return [dict(row) for row in cursor.fetchall()]

    def get_by_id(self, order_id: int) -> Optional[Dict[str, Any]]:
        """Get order by ID"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT * FROM table_orders WHERE id = ?", (order_id,))
            row = cursor.fetchone()
            return dict(row) if row else None

    def add_order(
        self,
        session_id: int,
        item_id: int,
        item_name: str,
        quantity: float,
        unit_price: float,
        item_type: str = 'other',
        notes: str = ""
    ) -> int:
        """Add an order to a session"""
        total_price = quantity * unit_price
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """INSERT INTO table_orders
                   (session_id, item_id, item_name, quantity, unit_price, total_price, item_type, notes)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                (session_id, item_id, item_name, quantity, unit_price, total_price, item_type, notes)
            )
            return cursor.lastrowid

    def update_quantity(self, order_id: int, quantity: float, unit_price: float) -> bool:
        """Update order quantity"""
        total_price = quantity * unit_price
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """UPDATE table_orders
                   SET quantity = ?, total_price = ?
                   WHERE id = ?""",
                (quantity, total_price, order_id)
            )
            return cursor.rowcount > 0

    def update_status(self, order_id: int, status: str) -> bool:
        """Update order status (ordered, preparing, served)"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "UPDATE table_orders SET status = ? WHERE id = ?",
                (status, order_id)
            )
            return cursor.rowcount > 0

    def delete_order(self, order_id: int) -> bool:
        """Delete an order"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("DELETE FROM table_orders WHERE id = ?", (order_id,))
            return cursor.rowcount > 0

    def get_session_total(self, session_id: int) -> float:
        """Calculate total for a session"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "SELECT COALESCE(SUM(total_price), 0) FROM table_orders WHERE session_id = ?",
                (session_id,)
            )
            return cursor.fetchone()[0]

    def find_order_by_item(self, session_id: int, item_id: int) -> Optional[Dict[str, Any]]:
        """Find an existing order for an item in a session (for
        aggregation), regardless of whether it was already sent to the
        kitchen - increment_quantity flips a since-sent row back to
        'ordered' and leaves sent_quantity as-is, so the row grows in place
        and only the newly added, still-unsent amount gets reprinted."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                SELECT * FROM table_orders
                WHERE session_id = ? AND item_id = ?
                LIMIT 1
            """, (session_id, item_id))
            row = cursor.fetchone()
            return dict(row) if row else None

    def increment_quantity(self, order_id: int, additional_qty: float) -> bool:
        """Increment order quantity by additional amount. Also flips the row
        back to 'ordered' (a no-op if it already was) so a reorder of an
        item already sent to the kitchen shows up as unsent again -
        sent_quantity is left untouched, so only (quantity - sent_quantity)
        is what still needs to be printed."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """UPDATE table_orders
                   SET quantity = quantity + ?,
                       total_price = (quantity + ?) * unit_price,
                       status = 'ordered'
                   WHERE id = ?""",
                (additional_qty, additional_qty, order_id)
            )
            return cursor.rowcount > 0

    def mark_sent(self, order_ids: List[int]) -> None:
        """Record that these rows' full current quantity has now actually
        gone out to the kitchen (printed, or shown in the no-printer-
        configured display-only path) - never call this for a claim that
        gets rolled back by release_claim, since nothing was actually sent
        in that case."""
        if not order_ids:
            return
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            placeholders = ",".join("?" for _ in order_ids)
            cursor.execute(
                f"UPDATE table_orders SET sent_quantity = quantity WHERE id IN ({placeholders})",
                order_ids
            )

    def claim_for_bill(self, orders: List[Dict[str, Any]]) -> List[int]:
        """Record these rows' quantity as printed on the bill. Returns the ids
        actually claimed: a row whose billed_quantity changed since it was
        read is skipped, so a double click can't print the same line twice."""
        claimed = []
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            for o in orders:
                cursor.execute(
                    "UPDATE table_orders SET billed_quantity = ? WHERE id = ? AND billed_quantity = ?",
                    (o['quantity'], o['id'], o['billed_quantity'])
                )
                if cursor.rowcount > 0:
                    claimed.append(o['id'])
        return claimed

    def release_bill_claim(self, orders: List[Dict[str, Any]]) -> None:
        """Undo claim_for_bill for the same rows (the bill didn't print)."""
        with self.db.get_connection() as conn:
            conn.cursor().executemany(
                "UPDATE table_orders SET billed_quantity = ? WHERE id = ? AND billed_quantity = ?",
                [(o['billed_quantity'], o['id'], o['quantity']) for o in orders]
            )

    def lower_sent(self, order_id: int, quantity: float) -> bool:
        """After a line was reduced below what the kitchen has: the kitchen
        is now making exactly `quantity`, so nothing is left to send. Returns
        False if that was already recorded, so two simultaneous requests
        can't print the same void twice."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "UPDATE table_orders SET sent_quantity = ?, status = 'preparing' WHERE id = ? AND sent_quantity > ?",
                (quantity, order_id, quantity)
            )
            return cursor.rowcount > 0

    def get_pending_orders(self) -> List[Dict[str, Any]]:
        """Get all pending orders across all open sessions (for kitchen display)"""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                SELECT o.*, t.name as table_name, s.id as session_id
                FROM table_orders o
                JOIN table_sessions s ON o.session_id = s.id
                JOIN restaurant_tables t ON s.table_id = t.id
                WHERE s.status = 'open' AND o.status = 'ordered'
                ORDER BY o.created_at
            """)
            return [dict(row) for row in cursor.fetchall()]

    def get_new_orders_by_type(self, session_id: int, item_type: str) -> List[Dict[str, Any]]:
        """Get only 'ordered' (not yet printed) orders filtered by item type.

        Deprecated for new code: this reads the item_type snapshot stored on
        the table_orders row at order time, which is 'other' for any item
        added through the React GUI (item_type is only editable in the TUI).
        Use get_session_orders_for_print, which resolves food/drink from the
        item's category instead. Kept for the TUI's existing print flow and
        any other caller still relying on the snapshot.
        """
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                SELECT * FROM table_orders
                WHERE session_id = ? AND item_type = ? AND status = 'ordered'
                ORDER BY created_at
            """, (session_id, item_type))
            return [dict(row) for row in cursor.fetchall()]

    def claim_for_print(self, order_ids: List[int]) -> List[int]:
        """Atomically flip ordered->preparing for the given order ids.
        Returns the subset of ids actually claimed (already-claimed or
        unknown ids are silently skipped), so a double click or two
        terminals printing at once can never send the same line twice."""
        if not order_ids:
            return []
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            placeholders = ",".join("?" for _ in order_ids)
            cursor.execute(
                f"UPDATE table_orders SET status = 'preparing' "
                f"WHERE status = 'ordered' AND id IN ({placeholders})",
                order_ids
            )
            cursor.execute(
                f"SELECT id FROM table_orders WHERE status = 'preparing' AND id IN ({placeholders})",
                order_ids
            )
            return [row[0] for row in cursor.fetchall()]

    def release_claim(self, order_ids: List[int]) -> None:
        """Roll back preparing->ordered for the given ids (used when sending
        the claimed ticket to the printer failed)."""
        if not order_ids:
            return
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            placeholders = ",".join("?" for _ in order_ids)
            cursor.execute(
                f"UPDATE table_orders SET status = 'ordered' "
                f"WHERE status = 'preparing' AND id IN ({placeholders})",
                order_ids
            )

    def get_session_orders_for_print(self, session_id: int) -> List[Dict[str, Any]]:
        """All orders for a session, with item_type resolved at print time
        from the item's assigned category (categories.menu_group) first,
        falling back to the item's own item_type, then 'other'. This fixes
        kitchen/bar routing for items added through the React GUI, where
        item_type always stays at its 'other' default since it's only
        editable from the TUI."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                SELECT o.id, o.session_id, o.item_id, o.item_name, o.quantity,
                       o.unit_price, o.total_price, o.status, o.notes, o.created_at,
                       o.locked_quantity, o.sent_quantity, o.billed_quantity,
                       CASE
                           WHEN c.menu_group IN ('food', 'drink') THEN c.menu_group
                           WHEN i.item_type IN ('food', 'drink') THEN i.item_type
                           ELSE 'other'
                       END AS item_type
                FROM table_orders o
                LEFT JOIN inventory i ON o.item_id = i.id
                LEFT JOIN categories c ON i.category_id = c.id
                WHERE o.session_id = ?
                ORDER BY o.created_at, o.id
            """, (session_id,))
            return [dict(row) for row in cursor.fetchall()]

    def snapshot_locked_quantities(self, session_id: int) -> None:
        """Called once per table-screen visit (not on every poll): every
        order currently in the session has its current quantity captured as
        its new "locked floor" - a cashier can freely add more of an item and
        decrease back down to that floor during the next visit, but not
        below it, without the admin override."""
        with self.db.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "UPDATE table_orders SET locked_quantity = quantity WHERE session_id = ?",
                (session_id,)
            )


