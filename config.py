"""
Technical configuration. Store settings (name, address, PIB, printers, fiscal
device...) are NOT here: they are entered in Podesavanja and live in the
database, see store_settings.py. The app never writes to this file.
"""

STORE_CONFIG = {
    # "shop" for retail POS, "restaurant" for table-based service. The license
    # decides this; used only until it does, and for a new database's categories.
    "store_type": "restaurant",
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

# Default categories seeded once per database when STORE_CONFIG["store_type"]
# is "restaurant" - deleting or renaming them is permanent. Split into two menu rows (Hrana/Piće) in the table-order screen.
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

# Intraster/Union E-SDC fiscal device (see fiscal_device.py and
# fiscal_device_service.py). Its IP, PIN and Broj PFR are entered in
# Podesavanja > Podaci o fiskalnoj kasi.
FISCAL_DEVICE_CONFIG = {
    "request_timeout": 5,
}

# Kitchen/bar thermal printers. Their addresses are entered in Podesavanja.
# "width" is the characters per line the printer fits: 32 for 58mm printers,
# 48 for 80mm (42 with a narrower "Font B" print mode).
PRINTER_CONFIG = {
    "kitchen": {"port": 9100, "width": 32},
    "bar": {"port": 9100, "width": 32},
}
