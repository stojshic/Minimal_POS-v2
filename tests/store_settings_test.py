"""Settings live in the database; an old config.py is imported once; every
install signs its logins with its own key."""
import config
import pytest
from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from jose import jwt

import api_server
import pos_api
import store_settings
from pos_business_logic import UserService
from pos_db_layer import Database, SettingsRepository, UserRepository

OLD_CONFIG = {
    "STORE_CONFIG": {
        "store_type": "shop", "name": "Kafana Kod Mike", "address": "Dejana Brankova 26, Bela Crkva",
        "pib": "111222333", "mb": "", "pfr_number": "V3AC3FM4-V3AC3FM4", "cashier": "Kasir 1",
        "touch_screen_mode": False, "use_categories": True, "on_screen_keyboard": "off",
    },
    "CONFIG": {**config.CONFIG, "allow_oversell": False},
    "FISCAL_DEVICE_CONFIG": {"enabled": True, "base_url": "http://192.168.5.5:8086", "request_timeout": 7},
    "PRINTER_CONFIG": {
        "kitchen": {"enabled": True, "ip": "192.168.5.6", "port": 9101, "width": 48, "connection": "lan", "usb_path": ""},
        "bar": {"enabled": False, "ip": "192.168.5.7", "port": 9100, "width": 32, "connection": "lan", "usb_path": ""},
    },
}


@pytest.fixture
def settings(tmp_path):
    return SettingsRepository(Database(str(tmp_path / "test.db")))


@pytest.fixture
def old_config(monkeypatch):
    for name, value in OLD_CONFIG.items():
        monkeypatch.setattr(config, name, value)


def test_old_config_is_imported_without_sample_values(settings, old_config):
    store_settings.import_config_settings(settings)
    details = store_settings.store_details(settings)
    assert (details["name"], details["pib"]) == ("Kafana Kod Mike", "111222333")
    assert (details["address"], details["pfr_number"]) == ("", "")  # the shipped examples
    assert store_settings.get_flag(settings, "touch_screen_mode") is False
    assert store_settings.get_flag(settings, "allow_negative_stock") is False
    assert store_settings.on_screen_keyboard(settings) == "off"
    assert store_settings.fiscal_device_config(settings) == {
        "enabled": True, "base_url": "http://192.168.5.5:8086", "request_timeout": 7}
    printers = store_settings.printer_config(settings)
    assert printers["kitchen"] == {
        "enabled": True, "ip": "192.168.5.6", "port": 9101, "width": 48, "connection": "lan", "usb_path": ""}
    assert printers["bar"]["enabled"] is False


def test_saved_settings_win_over_old_config_even_when_emptied(settings, old_config):
    settings.set("store_name", "Novo ime")
    settings.set("store_printer_kitchen_ip", "")
    store_settings.import_config_settings(settings)
    assert store_settings.store_details(settings)["name"] == "Novo ime"
    assert store_settings.printer_config(settings)["kitchen"]["enabled"] is False


def test_import_happens_only_once(settings, monkeypatch):
    store_settings.import_config_settings(settings)
    for name, value in OLD_CONFIG.items():
        monkeypatch.setattr(config, name, value)
    store_settings.import_config_settings(settings)
    assert store_settings.store_details(settings)["name"] == ""


def test_new_install_defaults(settings):
    store_settings.import_config_settings(settings)
    assert store_settings.fiscal_device_config(settings)["enabled"] is False
    assert not any(p["enabled"] for p in store_settings.printer_config(settings).values())
    assert store_settings.get_flag(settings, "allow_negative_stock") is True
    assert store_settings.on_screen_keyboard(settings) == "bottom"


def test_usb_printer_needs_a_name_not_an_ip(settings):
    settings.set("store_printer_kitchen_connection", "usb")
    assert store_settings.printer_config(settings)["kitchen"]["enabled"] is False
    settings.set("store_printer_kitchen_usb_path", "pos80")
    assert store_settings.printer_config(settings)["kitchen"]["enabled"] is True


def test_auth_secret_is_random_per_database_and_stays(tmp_path):
    repos = [SettingsRepository(Database(str(tmp_path / f"{n}.db"))) for n in "ab"]
    assert repos[0].get("auth_secret") is None  # a demo database must not carry one
    first, second = (store_settings.auth_secret(r) for r in repos)
    assert first != second and len(first) == 64
    assert store_settings.auth_secret(repos[0]) == first


@pytest.mark.parametrize("server", [pos_api, api_server])
def test_only_tokens_signed_with_own_key_are_accepted(server, monkeypatch, settings):
    monkeypatch.setattr(server, "_services", {
        "auth_secret": store_settings.auth_secret(settings),
        "user": UserService(UserRepository(settings.db)),
    })
    create = pos_api._create_token if server is pos_api else api_server.create_access_token
    who = {"user_id": 1, "username": "admin", "role": "admin"}

    def verify(token):
        return server.verify_token(HTTPAuthorizationCredentials(scheme="Bearer", credentials=token))

    assert verify(create(who))["user_id"] == 1
    for leaked in ("change-me-in-production-use-a-long-random-string", "change-this-secret-key-in-production", "change-me"):
        with pytest.raises(HTTPException) as error:
            verify(jwt.encode(who, leaked, algorithm="HS256"))
        assert error.value.status_code == 401
