#!/usr/bin/env python3
"""
Builds a fresh demo database for make_zip.py to bundle as data.db, so a
freshly unzipped customer package starts with a populated café/restaurant
catalog, a few days of sales history and one demo customer instead of an
empty inventory. Never touches a real fiscal device or license service -
sales go through POSService.sell_items() with no fiscal_device/license_service
wired in, which makes it fall back to FiscalReceipt's text-only simulation
(see POSService._print_fiscal_receipt).

Usage:
    python build_demo_db.py <output_path>
"""
from __future__ import annotations

import sqlite3
import sys
from datetime import datetime, timedelta
from pathlib import Path

from pos_db_layer import (
    Database, InventoryRepository, CategoryRepository, SalesRepository,
    UnifiedSalesRepository, InvoiceRepository, CustomerRepository,
)
from pos_business_logic import POSService, PaymentInfo

DEMO_CATEGORIES = [
    ("Pića", "🥤"),
    ("Kafa i dezert", "☕"),
    ("Hrana", "🍔"),
]

# (category, item name, price RSD, starting stock)
DEMO_ITEMS = [
    ("Pića", "Coca-Cola 0.25l", 180, 40),
    ("Pića", "Heineken 0.33l", 280, 60),
    ("Pića", "Rakija Šljivovica 0.7l", 1800, 10),
    ("Pića", "Vino Vranac 0.75l", 1400, 8),
    ("Pića", "Voda 0.5l", 100, 50),
    ("Kafa i dezert", "Espresso", 150, 999),
    ("Kafa i dezert", "Kapućino", 200, 999),
    ("Kafa i dezert", "Čokoladna torta", 350, 12),
    ("Hrana", "Pljeskavica", 450, 30),
    ("Hrana", "Ćevapi (10 kom)", 550, 25),
    ("Hrana", "Pileća čorba", 300, 20),
    ("Hrana", "Pomfrit", 250, 40),
    ("Hrana", "Šopska salata", 320, 20),
]

# (days ago, [(item name, qty), ...], payment_type, uses demo customer)
DEMO_SALES = [
    (4, [("Espresso", 2), ("Čokoladna torta", 1)], "cash", False),
    (4, [("Heineken 0.33l", 3), ("Pljeskavica", 1)], "cash", False),
    (3, [("Ćevapi (10 kom)", 2), ("Coca-Cola 0.25l", 2)], "card", False),
    (3, [("Kapućino", 1), ("Šopska salata", 1), ("Pomfrit", 1)], "cash", True),
    (2, [("Rakija Šljivovica 0.7l", 1)], "card", False),
    (1, [("Pljeskavica", 2), ("Voda 0.5l", 2)], "cash", False),
    (1, [("Vino Vranac 0.75l", 1), ("Pileća čorba", 2)], "card", False),
    (0, [("Espresso", 1), ("Kapućino", 1), ("Pomfrit", 2)], "cash", False),
]


def build(output_path: Path) -> None:
    if output_path.exists():
        output_path.unlink()

    db = Database(str(output_path))

    # Database.__init__ already auto-seeded the generic shop-default
    # categories (config.py's SHOP_DEFAULT_CATEGORIES) - drop them so the
    # demo only shows the café/restaurant-style categories below, and so
    # "Hrana" (a shop default) doesn't collide by name with our own.
    with sqlite3.connect(str(output_path)) as conn:
        conn.execute("DELETE FROM categories WHERE id != 1")

    inventory_repo = InventoryRepository(db)
    category_repo = CategoryRepository(db)
    sales_repo = SalesRepository(db)
    unified_sales_repo = UnifiedSalesRepository(db)
    invoice_repo = InvoiceRepository(db)
    customer_repo = CustomerRepository(db)

    pos = POSService(
        inventory_repo, sales_repo, invoice_repo,
        customer_repo=customer_repo, unified_sales_repo=unified_sales_repo,
    )

    category_ids = {
        name: category_repo.create(name, display_order=i + 1, icon=icon)
        for i, (name, icon) in enumerate(DEMO_CATEGORIES)
    }

    item_ids = {}
    for category, name, price, qty in DEMO_ITEMS:
        item_ids[name] = inventory_repo.add(
            item=name, price=price, quantity=qty,
            vat_rate=0.20, category_id=category_ids[category],
        )

    customer_id = customer_repo.create(
        name="Marko Marković", company_name="Kafe bar Kod Marka",
        pib="101234567", address="Kneza Miloša 10", city="Beograd",
        phone="064/1234567", is_company=True,
    )

    for days_ago, cart_items, payment_type, use_customer in DEMO_SALES:
        cart = [{"id": item_ids[name], "quantity": qty} for name, qty in cart_items]
        total = sum(price * qty for name, qty in cart_items
                    for cat, iname, price, _stock in DEMO_ITEMS if iname == name)
        payment = PaymentInfo(
            payment_type=payment_type,
            cash_amount=total if payment_type == "cash" else 0,
            card_amount=total if payment_type == "card" else 0,
            amount_tendered=total if payment_type == "cash" else 0,
            customer_id=customer_id if use_customer else None,
            customer_tax_id_type="pib" if use_customer else None,
        )
        result = pos.sell_items(cart, payment, fiscal=True)
        if not result.success:
            raise SystemExit(f"Demo sale failed: {result.message}")

        backdated = (datetime.now() - timedelta(days=days_ago)).strftime("%Y-%m-%d %H:%M:%S")
        with sqlite3.connect(str(output_path)) as conn:
            conn.execute("UPDATE sales SET created_at = ? WHERE id = ?", (backdated, result.sale_id))

    print(f"Built demo database at {output_path}")


if __name__ == "__main__":
    out = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else Path(__file__).resolve().parent / "demo.db"
    build(out)
