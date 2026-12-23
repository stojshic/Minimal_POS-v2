"""Single-user installs open only on their own PC, and no address on the
server gives out files outside the built frontend."""
import asyncio
import json

import pytest

import api_server
import network_access
import pos_api
from pos_business_logic import LicenseService
from pos_db_layer import Database, SettingsRepository, UserRepository

PC, OTHER = "192.168.1.10", "192.168.1.77"


def call(app, path, client=OTHER, method="GET", headers=()):
    sent = []
    scope = {
        "type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": method, "scheme": "http",
        "path": path, "raw_path": path.encode(), "root_path": "", "query_string": b"",
        "headers": [(b"host", f"{PC}:8001".encode()), *headers], "client": (client, 5000), "server": (PC, 8001),
    }

    async def receive():
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message):
        sent.append(message)

    asyncio.run(app(scope, receive, send))
    return sent[0]["status"], b"".join(m.get("body", b"") for m in sent[1:])


@pytest.fixture
def install(tmp_path, monkeypatch):
    """install(license, users): both servers on a fresh database."""
    db = Database(str(tmp_path / "test.db"))
    settings, users = SettingsRepository(db), UserRepository(db)

    def setup(license_status, extra_users=0):
        if license_status is not None:
            settings.set(LicenseService.CACHE_KEY, json.dumps({**license_status, "checked_at": "2999-01-01"}))
        for n in range(extra_users):
            assert users.create_user(f"kasir{n}", "Lozinka123!", "Kasir", "cashier")
        services = {"license": LicenseService(settings, "", ""), "user_repo": users, "auth_secret": "x" * 64}
        for server in (pos_api, api_server):
            monkeypatch.setattr(server, "_services", services)
        # get_status() would otherwise refresh; these tests set the verdict themselves
        monkeypatch.setattr(LicenseService, "_refresh", lambda self: self._load_cache())

    return setup


SINGLE = {"valid": True, "features": {"multi_cashier": False, "tables": True}}
MULTI = {"valid": True, "features": {"multi_cashier": True}}
EXPIRED = {"valid": False, "reason": "expired"}


@pytest.mark.parametrize("license_status,extra_users,allowed", [
    (SINGLE, 0, False), (SINGLE, 2, False), (MULTI, 0, True), (MULTI, 2, True),
    (EXPIRED, 2, True), (EXPIRED, 0, False), (None, 0, False),
])
def test_other_devices(install, license_status, extra_users, allowed):
    install(license_status, extra_users)
    for app in (pos_api.app, api_server.app):
        assert call(app, "/api/health")[0] == (200 if allowed else 403)
        for own_address in ("127.0.0.1", "::1", PC):
            assert call(app, "/api/health", client=own_address)[0] == 200


def test_other_devices_see_an_explanation(install):
    install(SINGLE)
    status, body = call(pos_api.app, "/")
    assert status == 403 and "само на рачунару" in body.decode()


def test_password_free_login_only_on_the_pc_itself(install):
    install(EXPIRED)
    kiosk = lambda **kw: json.loads(call(pos_api.app, "/api/auth/kiosk-login", method="POST", **kw)[1])
    assert kiosk(client="127.0.0.1")["success"] is True
    assert kiosk(client=PC, headers=[(b"origin", f"http://{PC}:8001".encode())])["success"] is True
    assert kiosk(client=PC, headers=[(b"origin", b"http://evil.example")])["success"] is False
    assert not kiosk(client=OTHER).get("success")


def test_password_free_login_refused_remotely_even_when_network_is_open(install, monkeypatch):
    install(EXPIRED)
    monkeypatch.setattr(network_access, "is_single_pc_version", lambda *a: False)
    assert json.loads(call(pos_api.app, "/api/auth/kiosk-login", method="POST")[1])["success"] is False


@pytest.mark.skipif(not pos_api.os.path.exists(pos_api._GUI_DIST), reason="frontend not built")
@pytest.mark.parametrize("path", ["/../../config.py", "/../../data.db", "//etc/hostname", "/../dist/../../config.py"])
def test_files_outside_the_frontend_are_never_served(install, path):
    install(MULTI)
    index = call(pos_api.app, "/")
    assert index[0] == 200
    assert call(pos_api.app, path) == index
