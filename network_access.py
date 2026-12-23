"""Keeps the single-user version on one PC.

Without the multi_cashier add-on the app may only be opened on the computer it
runs on; tablets, phones and other PCs get a short explanation instead. Both
servers (pos_api.py and api_server.py) use this.
"""
from typing import Callable, Optional
from urllib.parse import urlparse

from fastapi import FastAPI, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import HTMLResponse, JSONResponse

_LOOPBACK = {"127.0.0.1", "::1", "::ffff:127.0.0.1"}
_MESSAGE = "Ова верзија програма ради само на рачунару на ком је инсталирана."
_PAGE = f"""<!DOCTYPE html>
<html lang="sr"><head><meta charset="utf-8"><title>MinimalPOS</title>
<meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="font-family:sans-serif;text-align:center;padding:15vh 24px">
<h1>MinimalPOS</h1><p>{_MESSAGE}</p>
<p>За рад са више уређаја потребан је додатак „Више касира“.</p></body></html>"""


def is_same_pc(request: Request) -> bool:
    """Whether the request comes from the computer the server runs on - also
    when that computer opens the app through its own network address."""
    client = request.client.host if request.client else None
    server = request.scope.get("server")
    return client is not None and (client in _LOOPBACK or (server is not None and client == server[0]))


def is_foreign_site(request: Request) -> bool:
    """Whether another website, open in a browser on this PC, sent this."""
    origin = request.headers.get("origin")
    return bool(origin) and urlparse(origin).hostname != request.url.hostname


def is_single_pc_version(license_service, user_repo) -> bool:
    """A valid license says so itself. An expired or missing one lists no
    add-ons, so then more than one active user means it isn't single-user -
    a late payment must not cut off a restaurant's tablets."""
    has_add_on: Optional[bool] = license_service.licensed_for("multi_cashier")
    if has_add_on is not None:
        return not has_add_on
    return sum(1 for user in user_repo.get_all_users() if user.get("is_active")) <= 1


def restrict_single_user_version(app: FastAPI, is_single_pc: Callable[[], bool]) -> None:
    @app.middleware("http")
    async def only_this_pc(request: Request, call_next):
        if is_same_pc(request) or not await run_in_threadpool(is_single_pc):
            return await call_next(request)
        if request.url.path.startswith("/api/"):
            return JSONResponse({"detail": _MESSAGE}, status_code=403)
        return HTMLResponse(_PAGE, status_code=403)
