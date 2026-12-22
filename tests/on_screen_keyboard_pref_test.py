import pytest

import pos_api


class FakeSettings:
    def __init__(self, values=None):
        self.values = dict(values or {})

    def get(self, key, default=None):
        return self.values.get(key, default)

    def set(self, key, value):
        self.values[key] = value


@pytest.fixture
def settings(monkeypatch):
    fake = FakeSettings({"store_on_screen_keyboard": "bottom"})
    monkeypatch.setattr(pos_api, "get_services", lambda: {"settings": fake})
    return fake


def _mode(user_id):
    return pos_api.get_pos_preferences({"user_id": user_id})["on_screen_keyboard"]


def test_defaults_to_store_mode(settings):
    assert _mode(1) == "bottom"


def test_preferences_saved_before_this_option_keep_store_mode(settings):
    settings.set("user_pos_prefs_1", '{"receipt_close_ms": 9999}')
    prefs = pos_api.get_pos_preferences({"user_id": 1})
    assert prefs["on_screen_keyboard"] == "bottom"
    assert prefs["receipt_close_ms"] == 9999


def test_choice_is_per_user(settings):
    pos_api.set_pos_preferences(pos_api.PosPreferences(on_screen_keyboard="off"), {"user_id": 1})
    assert _mode(1) == "off"
    assert _mode(2) == "bottom"


@pytest.mark.parametrize("raw, expected", [("1", "under_search"), ("0", "off")])
def test_old_on_off_store_value(settings, raw, expected):
    settings.set("store_on_screen_keyboard", raw)
    assert _mode(1) == expected
