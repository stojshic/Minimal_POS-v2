"""Store settings - everything an admin can change in Podesavanja. They live
only in the database's settings table, under "store_" keys; config.py holds
technical values nobody changes from the app.

Older versions kept a second copy of these settings in config.py, and an
update never replaces a customer's config.py. import_config_settings() copies
anything that exists only there into the database, once.
"""
import logging
import secrets
from typing import Any, Dict, Optional
from urllib.parse import urlparse

import config

logger = logging.getLogger(__name__)

STORE_DETAIL_KEYS = ("name", "address", "pib", "mb", "pfr_number")
PRINTERS = ("kitchen", "bar")
FISCAL_DEVICE_PORT = 8086
DEFAULT_ON_SCREEN_KEYBOARD = "bottom"

_IMPORTED_KEY = "config_settings_imported"
_AUTH_SECRET_KEY = "auth_secret"

# What older versions shipped in config.py as an example, not real store data.
_SAMPLE_DETAILS = {
    "Moja Prodavnica", "Dejana Brankova 26, Bela Crkva",
    "115369643", "123123123", "PFR-001", "V3AC3FM4-V3AC3FM4",
}


def auth_secret(settings_repo) -> str:
    """The key login tokens are signed with: random, and different in every
    install. Created the first time a server starts - never by Database()
    itself, or the demo database would ship the same key to every customer."""
    return settings_repo.set_default(_AUTH_SECRET_KEY, secrets.token_hex(32))


def store_details(settings_repo) -> Dict[str, str]:
    """The store's name, address etc., for anything that prints them."""
    return {key: (settings_repo.get(f"store_{key}") if settings_repo else None) or "" for key in STORE_DETAIL_KEYS}


def get_flag(settings_repo, key: str, default: bool = True) -> bool:
    return bool(settings_repo.get_int(f"store_{key}", int(default)))


def on_screen_keyboard(settings_repo) -> str:
    """Store-wide keyboard mode: the default for users who haven't picked one."""
    raw = settings_repo.get("store_on_screen_keyboard")
    if raw in ("off", "under_search", "bottom"):
        return raw
    if raw is not None:
        # Old on/off storage ("1"/"0"), when "on" meant "under_search".
        return "under_search" if raw == "1" else "off"
    return DEFAULT_ON_SCREEN_KEYBOARD


def printer_config(settings_repo) -> Dict[str, Dict[str, Any]]:
    """Kitchen/bar printers for KitchenBarPrinter. Only the port and the
    characters per line come from config.py."""
    def printer(name: str) -> Dict[str, Any]:
        technical = getattr(config, "PRINTER_CONFIG", {}).get(name, {})
        connection = settings_repo.get(f"store_printer_{name}_connection") or "lan"
        ip = settings_repo.get(f"store_printer_{name}_ip") or ""
        usb_path = settings_repo.get(f"store_printer_{name}_usb_path") or ""
        return {
            "enabled": bool(usb_path if connection == "usb" else ip),
            "ip": ip,
            "port": technical.get("port", 9100),
            "width": technical.get("width", 32),
            "connection": connection,
            "usb_path": usb_path,
        }

    return {name: printer(name) for name in PRINTERS}


def fiscal_device_config(settings_repo) -> Dict[str, Any]:
    """For create_fiscal_device_service. Not enabled until an IP is entered."""
    ip = settings_repo.get("store_fiscal_device_ip") or ""
    return {
        "enabled": bool(ip),
        "base_url": f"http://{ip}:{FISCAL_DEVICE_PORT}" if ip else "",
        "request_timeout": getattr(config, "FISCAL_DEVICE_CONFIG", {}).get("request_timeout", 5),
    }


def _settings_in_config() -> Dict[str, Any]:
    """The store settings an older version's config.py still has."""
    store = getattr(config, "STORE_CONFIG", {})
    found = {key: store[key] for key in STORE_DETAIL_KEYS if store.get(key) and store[key] not in _SAMPLE_DETAILS}
    found.update({
        key: store[key] for key in ("touch_screen_mode", "use_categories", "on_screen_keyboard") if key in store
    })
    general = getattr(config, "CONFIG", {})
    if "allow_oversell" in general:
        found["allow_negative_stock"] = general["allow_oversell"]

    fiscal = getattr(config, "FISCAL_DEVICE_CONFIG", {})
    fiscal_ip = urlparse(fiscal.get("base_url") or "").hostname
    if fiscal.get("enabled") and fiscal_ip:
        found["fiscal_device_ip"] = fiscal_ip

    for name in PRINTERS:
        printer = getattr(config, "PRINTER_CONFIG", {}).get(name, {})
        if printer.get("enabled"):
            for field in ("ip", "connection", "usb_path"):
                if printer.get(field):
                    found[f"printer_{name}_{field}"] = printer[field]
    return found


def _as_text(value: Any) -> str:
    return str(int(value)) if isinstance(value, bool) else str(value)


def import_config_settings(settings_repo) -> None:
    """Once per database: settings found only in config.py move to the
    database. Anything already saved there wins, even if it was left empty."""
    if settings_repo.get(_IMPORTED_KEY):
        return
    found = _settings_in_config()
    for key, value in found.items():
        settings_repo.set_default(f"store_{key}", _as_text(value))
    settings_repo.set(_IMPORTED_KEY, "1")
    logger.info("Checked config.py for old store settings (%d found)", len(found))
