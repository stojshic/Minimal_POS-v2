"""
Configuration for POS system
Store this info or load from settings file
"""

STORE_CONFIG = {
    "store_type": "restaurant",  # "shop" for retail POS, "restaurant" for table-based service
    "name": "Moja Prodavnica",  # Your store name
    "address": "Dejana Brankova 26, Bela Crkva",  # Store address
    "pib": "115369643",  # Your PIB
    "mb": "",  # Your MB (matični broj)
    "pfr_number": "V3AC3FM4-V3AC3FM4",  # Fiscal device number
    "cashier": "Kasir 1",
    "touch_screen_mode": True,  # UI tuned for tapping (shop+restaurant); off = keyboard/mouse-oriented
    "use_categories": True,  # show category tabs/filters; off = one flat item list
    "on_screen_keyboard": "bottom",  # "off" | "under_search" (under Pretraga) | "bottom" (pinned to screen bottom)
}

# Serbian VAT rates
VAT_RATES = {
    "standard": 0.20,   # 20% standard rate
    "reduced": 0.10,    # 10% reduced rate
    "zero": 0.00,       # 0% (books, some food items)
}

# Default categories seeded on a fresh DB in "shop" mode, when the categories
# table is empty (unchanged from the original behavior).
SHOP_DEFAULT_CATEGORIES = [
    {"name": "Bez kategorije", "icon": "📦", "display_order": 0},
    {"name": "Hrana", "icon": "🍔", "display_order": 1},
    {"name": "Piće", "icon": "🥤", "display_order": 2},
    {"name": "Alkohol", "icon": "🍷", "display_order": 3},
    {"name": "Kozmetika", "icon": "💄", "display_order": 4},
    {"name": "Hemija", "icon": "🧴", "display_order": 5},
    {"name": "Elektronika", "icon": "💡", "display_order": 6},
    {"name": "Ostalo", "icon": "🏷️", "display_order": 99},
]

# Canonical restaurant-mode categories, ensured (created if missing by name,
# never deleted/renamed) on every startup when STORE_CONFIG["store_type"] is
# "restaurant". Split into two menu rows (Hrana/Piće) in the table-order screen.
RESTAURANT_CATEGORIES = [
    {"name": "Predjela",      "icon": "🥗", "menu_group": "food",  "display_order": 10},
    {"name": "Čorbe",         "icon": "🍲", "menu_group": "food",  "display_order": 11},
    {"name": "Kuvana jela",   "icon": "🍛", "menu_group": "food",  "display_order": 12},
    {"name": "Roštilj",       "icon": "🥩", "menu_group": "food",  "display_order": 13},
    {"name": "Salate",        "icon": "🥬", "menu_group": "food",  "display_order": 14},
    {"name": "Prilozi",       "icon": "🍟", "menu_group": "food",  "display_order": 15},
    {"name": "Kafa i čajevi", "icon": "☕", "menu_group": "drink", "display_order": 20},
    {"name": "Sokovi",        "icon": "🥤", "menu_group": "drink", "display_order": 21},
    {"name": "Žestina",       "icon": "🥃", "menu_group": "drink", "display_order": 22},
    {"name": "Voda",          "icon": "💧", "menu_group": "drink", "display_order": 23},
    {"name": "Pivo",          "icon": "🍺", "menu_group": "drink", "display_order": 24},
    {"name": "Vino",          "icon": "🍷", "menu_group": "drink", "display_order": 25},
]

# POS System Configuration
CONFIG = {
    "low_stock_threshold": 10.0,     # Items below this trigger warnings
    "allow_oversell": True,          # Allow selling items with negative stock
    "show_low_stock_banner": True,   # Show persistent low stock banner
    "auto_print_receipt": False,     # Automatically print to printer (not implemented yet)
    "left_side": 23,    # For 42-char printers: left_side: 20, middle_side: 8, right_side: 14
    "middle_side": 9,   # For 48-char printers: left_side: 23, middle_side: 9, right_side: 16
    "right_side": 16,   # For 56-char printers: left_side: 28, middle_side: 10, right_side: 18

    # Session security
    "session_timeout_minutes": 30,   # Auto-logout after N minutes of inactivity (0 = disabled)
    "max_login_attempts": 5,         # Lock account after N failed login attempts
    "lockout_duration_minutes": 15,  # Account lockout duration after max failed attempts
}

# REST API Configuration (used by pos_api.py)
API_CONFIG = {
    "secret_key": "change-me-in-production-use-a-long-random-string",
    "token_expiry_hours": 12,
}

# API server bind settings
POS_API_CONFIG = {
    "host": "0.0.0.0",
    "port": 8001,
}

# Subscription license check (used by LicenseService in pos_business_logic.py)
# Checked at most once per day; when invalid/expired, the app keeps working
# but fiscal receipts fall back to Serbia's "Training" (non-fiscal) mode
# instead of being blocked. See admin/ for the matching Supabase schema.
LICENSE_CONFIG = {
    "supabase_url": "https://fjwuioupfdznzvtkqppf.supabase.co",
    "supabase_key": "sb_publishable_nW08ULhwn7sCexqp2WCh2w_8VmebVl9",
    "warning_days": 10,  # start showing "license expires in N days" at this threshold
}

# Intraster/Union E-SDC fiscal device (see httpkreator/ for the vendor's own
# docs, and fiscal_device.py / fiscal_device_service.py for the integration).
# When disabled or unreachable, receipt_printer.FiscalReceipt's text-only
# simulation is used instead - the sale itself is never blocked either way.
# Broj PFR, PIN fiskalnog uređaja and IP adresa uređaja are normally set by
# the admin in Podešavanja > Podaci o fiskalnoj kasi (stored in the settings
# table, see pos_api.py's get_services) - the values below are just the
# dev-machine defaults used until the admin fills in those fields. The
# device's own port is always 8086 (the admin only enters its IP).
FISCAL_DEVICE_CONFIG = {
    "enabled": True,
    "base_url": "http://192.168.0.137:8086",  # device's own LAN IP:port - see its screen, mode 5-LPFR
    "request_timeout": 5,
}

# Thermal printer configuration (used by api_server.py / waiter app, and by
# pos_api.py's table-order kitchen/bill printing). "width" is the characters
# per line the physical printer fits: 32 for 58mm/"56mm" printers, 48 for 80mm
# printers (42 if using a narrower/"Font B" print mode). The admin chooses
# how orders get printed in Podešavanja (store_printer_mode: "dual" - these
# two printers, "single" - one shared printer using the "kitchen" entry
# below, or "fiscal" - no thermal printer at all, routed as free text to the
# fiscal device instead) and can override "ip" per printer there too; the
# values below are just the dev-machine defaults.
PRINTER_CONFIG = {
    "kitchen": {
        "enabled": True,
        "ip": "192.168.1.100",
        "port": 9100,
        "width": 32,
        "connection": "lan",  # "lan" or "usb"
        "usb_path": "",  # e.g. /dev/usb/lp0, used when connection == "usb"
    },
    "bar": {
        "enabled": True,
        "ip": "192.168.1.101",
        "port": 9100,
        "width": 32,
        "connection": "lan",
        "usb_path": "",
    },
}
