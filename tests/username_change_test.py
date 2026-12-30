"""An admin renaming accounts, including one that is logged in at the time."""
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

import api_server
import pos_api
from pos_business_logic import UserService
from pos_db_layer import Database, UserRepository

ADMIN = {"user_id": 1, "username": "admin", "role": "admin"}


@pytest.fixture
def repo(tmp_path, monkeypatch):
    repo = UserRepository(Database(str(tmp_path / "u.db")))
    services = {"user_repo": repo, "user": UserService(repo), "auth_secret": "x" * 32,
                "license": SimpleNamespace(has_feature=lambda name: True)}
    monkeypatch.setattr(pos_api, "get_services", lambda: services)
    monkeypatch.setattr(api_server, "get_services", lambda: services)
    repo.create_user("kasir1", "tajna", "Ana Anić", "cashier")
    return repo


def rename(user_id, username, **other):
    return pos_api.update_user(user_id, pos_api.UpdateUser(username=username, **other), ADMIN)


def test_renamed_users_log_in_with_the_new_name_only(repo):
    rename(1, "sstojsic")
    rename(2, " aanic ")
    login = UserService(repo).login
    assert login("sstojsic", "admin123")[0] and login("aanic", "tajna")[0]
    assert not login("kasir1", "tajna")[0]


def test_renaming_admin_does_not_bring_the_default_account_back(repo):
    rename(1, "sstojsic")
    Database(repo.db.db_path)
    assert {u["username"] for u in repo.get_all_users()} == {"sstojsic", "kasir1"}


@pytest.mark.parametrize("name", ["", "  ", "admin", "ADMIN"])
def test_refused_name_changes_nothing(repo, name):
    with pytest.raises(HTTPException) as error:
        rename(2, name, full_name="Drugo Ime", password="nova")
    assert error.value.status_code == 400
    user = next(u for u in repo.get_all_users() if u["id"] == 2)
    assert (user["username"], user["full_name"]) == ("kasir1", "Ana Anić")
    assert UserService(repo).login("kasir1", "tajna")[0]


def test_new_user_with_a_taken_name_gets_a_readable_message(repo):
    with pytest.raises(HTTPException) as error:
        pos_api.create_user(pos_api.CreateUser(username="kasir1", password="x", full_name="B"), ADMIN)
    assert "заузето" in error.value.detail


def test_only_admin_may_rename(repo):
    with pytest.raises(HTTPException) as error:
        pos_api.require_admin({"user_id": 2, "role": "cashier"})
    assert error.value.status_code == 403


def test_session_open_during_the_rename_keeps_working(repo):
    token = pos_api._create_token({"user_id": 2, "username": "kasir1", "role": "cashier"})
    rename(2, "aanic")
    who = pos_api.verify_token(SimpleNamespace(credentials=token))
    assert who["username"] == "aanic"
    assert api_server.verify_token(SimpleNamespace(credentials=token))["username"] == "aanic"
    pos_api.change_own_password(
        pos_api.ChangePasswordRequest(current_password="tajna", new_password="nova"), who)
    assert UserService(repo).login("aanic", "nova")[0]
