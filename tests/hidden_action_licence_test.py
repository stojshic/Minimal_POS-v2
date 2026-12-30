"""Selling without a receipt needs the hidden_mode add-on on the server too,
in a shop and at a restaurant table."""
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

import pos_api

ROUTES = {"/api/sales/internal", "/api/tables/{table_id}/settle-internal"}


def licence(monkeypatch, features):
    service = SimpleNamespace(has_feature=lambda name: name in features)
    monkeypatch.setattr(pos_api, "get_services", lambda: {"license": service})


def test_both_actions_check_the_licence():
    guarded = {r.path for r in pos_api.app.routes if getattr(r, "dependant", None)
               and any(d.call is pos_api.require_hidden_mode for d in r.dependant.dependencies)}
    assert guarded == ROUTES


def test_refused_without_the_add_on_and_does_not_name_it(monkeypatch):
    licence(monkeypatch, {"tables", "quantities"})
    with pytest.raises(HTTPException) as error:
        pos_api.require_hidden_mode({})
    assert error.value.status_code == 403
    assert "hidden" not in error.value.detail.lower() and "скривен" not in error.value.detail.lower()


def test_allowed_with_the_add_on(monkeypatch):
    licence(monkeypatch, {"hidden_mode"})
    pos_api.require_hidden_mode({})
