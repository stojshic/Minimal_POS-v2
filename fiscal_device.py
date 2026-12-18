"""
REST client for an Intraster/Union E-SDC fiscal device (e.g. FP-700MX),
per "Uputstvo za programere.pdf" (Serbia's e-Fiskalizacija / SUF regime).

The device exposes its API directly on the LAN at its own IP address (shown
on the device screen, mode 5-LPFR) - no vendor driver or relay is required.
See httpkreator/ for the vendor's own reference docs and example payloads.
"""
from __future__ import annotations

import json
import logging
import os
from datetime import datetime, timezone
from enum import IntEnum
from typing import Any, Optional
from urllib.parse import urlparse

import requests

# Test-only: set FISCAL_DEVICE_DRY_RUN=1 to log every would-be request to
# log.json (in the working directory) instead of sending it to the device.
# Never enabled by default - remove this and _DRY_RUN_LOG_PATH/_dry_run_*
# once hardware testing is done, this isn't meant to be a permanent feature.
_DRY_RUN_LOG_PATH = "log.json"


def _dry_run_log(method: str, url: str, headers: Optional[dict], body: Any) -> None:
    entry = {
        "timestamp": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "method": method,
        "url": url,
        "headers": headers or {},
        "body": body,
    }
    try:
        with open(_DRY_RUN_LOG_PATH, "r", encoding="utf-8") as f:
            entries = json.load(f)
    except (FileNotFoundError, ValueError):
        entries = []
    entries.append(entry)
    with open(_DRY_RUN_LOG_PATH, "w", encoding="utf-8") as f:
        json.dump(entries, f, indent=2, ensure_ascii=False)


def _dry_run_response(path: str, body: Any) -> Any:
    """A synthetic but shape-correct response per endpoint, just enough to
    let the real business logic (PIN/PFR checks, tax-label resolution)
    carry on as if the device said "OK", without ever touching the network."""
    if path == "/api/v3/pin":
        return "0100"
    if path == "/api/v3/status":
        return {
            "isPinRequired": False,
            # lastInvoiceNumber deliberately omitted - ensure_pfr_matches()
            # treats that as "nothing to compare against" and skips its
            # check, instead of comparing against a fake device identity.
            "currentTaxRates": {
                "taxCategories": [
                    {"taxRates": [{"rate": 0.0, "label": "Г"}]},
                    {"taxRates": [{"rate": 0.0, "label": "А"}]},
                    {"taxRates": [{"rate": 20.0, "label": "Ђ"}]},
                    {"taxRates": [{"rate": 10.0, "label": "Е"}]},
                ],
            },
        }
    if path == "/api/v3/invoices":
        total = sum(item.get("totalAmount", 0) for item in (body or {}).get("items", []))
        now = datetime.now().isoformat(timespec="seconds")
        return {
            "requestedBy": "DRYRUN",
            "signedBy": "DRYRUN",
            "sdcDateTime": now,
            "invoiceNumber": f"DRYRUN-DRYRUN-{now.replace(':', '').replace('-', '')}",
            "totalAmount": round(total, 2),
            "journal": f"[DRY RUN - nije poslato na uređaj]\n{json.dumps(body, indent=2, ensure_ascii=False)}",
            "messages": "DRY RUN - ništa nije zaista odštampano",
        }
    return {}

logger = logging.getLogger(__name__)


class InvoiceType(IntEnum):
    NORMAL = 0
    PROFORMA = 1
    COPY = 2
    TRAINING = 3
    ADVANCE = 4


class TransactionType(IntEnum):
    SALE = 0
    REFUND = 1


class PaymentType(IntEnum):
    OTHER = 0
    CASH = 1
    CARD = 2
    CHECK = 3
    WIRE_TRANSFER = 4
    VOUCHER = 5
    MOBILE_MONEY = 6


class FiscalDeviceError(Exception):
    """Raised when the fiscal device is unreachable or returns an error.

    `code` holds the device's status/error code (see STATUS_MESSAGES) when
    known, e.g. "1500" for "PIN needs re-entry" or "8002" for "no paper".
    """

    def __init__(self, message: str, code: Optional[str] = None):
        super().__init__(message)
        self.code = code


# General Status and Error Codes ("gsc") from the "Status and Error Codes"
# section of the programmer's manual, in Serbian for direct display to the
# cashier. Manufacturer-specific codes ("mssc") aren't covered here.
STATUS_MESSAGES = {
    "0100": "Komanda uspešno izvršena.",
    "1300": "Smart kartica nije ubačena ili čitač kartice ne radi.",
    "1500": "Potrebno je ponovo uneti PIN.",
    "1999": "Nepoznata greška pri verifikaciji PIN-a.",
    "2100": "Pogrešan PIN za ubačenu karticu.",
    "2110": "Prekoračen broj pokušaja unosa PIN-a - kartica je zaključana, vratiti je Poreskoj upravi.",
    "2220": "E-SDC ne može da se poveže sa Secure Element apletom.",
    "2400": "Uređaj nije u potpunosti konfigurisan za potpisivanje računa "
            "(poreske stope ili URL za verifikaciju nedostaju).",
    "2806": "PIN je u pogrešnom formatu (mora biti 4 ASCII cifre).",
    "8001": "Poklopac za papir je otvoren.",
    "8002": "Nema papira.",
    "8003": "Uređaj se pregrejao.",
    "8004": "Greška na sekaču papira.",
    "8005": "Uređaj ima nizak napon napajanja.",
    "9220": "Nedostaje CN polje sertifikata.",
    "9221": "Nedostaje PAC polje sertifikata.",
    "9222": "Iznos računa je ispod dozvoljenog minimuma.",
    "9223": "Nedostaje eksterni storage uređaja.",
    "9224": "Nedostaje audit folder.",
    "9225": "Audit folder nedostaje ili je pun.",
    "9226": "Greška pri čitanju sertifikata.",
    "9227": "Isteklo je vreme/datum na uređaju.",
    "9228": "Greška utičnice (socket error) na uređaju.",
}


def describe_status_code(code: str) -> str:
    """Human-readable (Serbian) description of a device status/error code,
    or a generic fallback message if the code isn't recognized."""
    return STATUS_MESSAGES.get(code, f"Nepoznat status kod fiskalnog uređaja: {code}")


class FiscalDeviceClient:
    """Thin REST client for one fiscal device's local HTTP API."""

    def __init__(self, base_url: str, timeout: float = 5.0):
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self._host = urlparse(self.base_url).hostname or self.base_url

    def _request(self, method: str, path: str, **kwargs) -> Any:
        url = f"{self.base_url}{path}"
        if os.environ.get("FISCAL_DEVICE_DRY_RUN"):
            body = kwargs["json"] if "json" in kwargs else kwargs.get("data")
            _dry_run_log(method, url, kwargs.get("headers"), body)
            return _dry_run_response(path, body)
        if "json" in kwargs:
            # requests' own json= escapes non-ASCII as \uXXXX by default
            # (ensure_ascii=True) - fine per the JSON spec, but this device's
            # parser doesn't reliably decode those escapes (seen rejecting a
            # Cyrillic tax label this way). Encode raw UTF-8 bytes instead,
            # since Serbian item/company/buyer names are routinely Cyrillic.
            kwargs["data"] = json.dumps(kwargs.pop("json"), ensure_ascii=False).encode("utf-8")
        try:
            response = requests.request(method, url, timeout=self.timeout, **kwargs)
        except requests.RequestException as exc:
            # requests/urllib3's own str(exc) is a wall of nested
            # MaxRetryError/NewConnectionError text - not fit for a cashier-
            # facing toast. Keep just the one fact that's actually useful.
            if isinstance(exc, requests.Timeout):
                reason = "ne odgovara (isteklo vreme čekanja)"
            else:
                reason = "nije dostupan na ovoj IP adresi (nema mrežne veze)"
            raise FiscalDeviceError(f"Fiskalni uređaj {reason}: {self._host}") from exc

        if response.status_code == 406:
            raise FiscalDeviceError(
                "Fiskalni uređaj ne podržava nijedan jezik iz Accept-Language liste.",
                code="406",
            )
        try:
            response.raise_for_status()
        except requests.HTTPError as exc:
            code = str(response.status_code)
            try:
                body = response.json()
            except ValueError:
                body = None
            if isinstance(body, dict):
                if body.get("gsc"):
                    code = str(body["gsc"][0])
                elif body.get("code"):
                    code = str(body["code"])
            raise FiscalDeviceError(
                f"Fiskalni uređaj je vratio grešku {response.status_code}: {response.text[:300]}",
                code=code,
            ) from exc

        if not response.content:
            return None
        try:
            return response.json()
        except ValueError:
            return response.text

    def verify_pin(self, pin: str) -> str:
        """POST /api/v3/pin - returns the general status code (e.g. "0100").

        The body is the bare PIN digits as plain text (e.g. 1234), NOT a
        JSON-quoted string ("1234") - confirmed against a real device: a
        JSON-quoted body comes back "2100" (wrong PIN) even for the correct
        PIN, because the device forwards the raw body straight to the smart
        card for comparison rather than JSON-decoding it first. The
        Content-Type header is still application/json regardless, per the
        manual."""
        result = self._request(
            "POST", "/api/v3/pin",
            headers={"Accept": "application/json", "Content-Type": "application/json"},
            data=pin,
        )
        return result if isinstance(result, str) else str(result)

    def get_environment_parameters(self) -> dict:
        """GET /api/v3/environment-parameters - tax authority info, NTP server, etc."""
        return self._request(
            "GET", "/api/v3/environment-parameters",
            headers={"Accept": "application/json"},
        ) or {}

    def get_status(self) -> dict:
        """GET /api/v3/status - device/tax state, including currentTaxRates."""
        return self._request(
            "GET", "/api/v3/status",
            headers={"Accept": "application/json"},
        ) or {}

    def create_invoice(
        self,
        invoice: dict,
        request_id: Optional[str] = None,
        accept_language: Optional[str] = None,
    ) -> dict:
        """POST /api/v3/invoices - creates and prints a fiscal invoice."""
        headers = {"Accept": "application/json", "Content-Type": "application/json"}
        if request_id:
            headers["RequestId"] = request_id
        if accept_language:
            headers["Accept-Language"] = accept_language
        return self._request("POST", "/api/v3/invoices", headers=headers, json=invoice) or {}

    def set_auto_print(self, enabled: bool) -> Any:
        """POST /api/datecs/post_settings - toggles auto-printing the fiscal receipt."""
        return self._request(
            "POST", "/api/datecs/post_settings",
            headers={"Content-Type": "application/json"},
            json={"auto_print": "1" if enabled else "0"},
        )

    def post_free_text(self, text: str, qr: Optional[str] = None) -> Any:
        """POST /api/datecs/post_free_text - prints free text (and optionally a
        QR code) on the receipt roll. Each line of `text` must end with
        "\\r\\n". auto_print should be off first, or the device's own layout
        is printed instead/as well."""
        body: dict = {"text": text}
        if qr is not None:
            body["qr"] = qr
        return self._request(
            "POST", "/api/datecs/post_free_text",
            headers={"Content-Type": "application/json"},
            json=body,
        )

    def open_drawer(self) -> Any:
        """POST /api/datecs/open_drawer (FP-700MX only)."""
        return self._request("POST", "/api/datecs/open_drawer")

    def ex_disp_ctrl(self, top_row: str = "", bottom_row: str = "") -> Any:
        """POST /api/datecs/ex_disp_ctrl - writes to the external customer
        display (FP-700MX only). Each row is capped at 20 characters."""
        return self._request(
            "POST", "/api/datecs/ex_disp_ctrl",
            headers={"Content-Type": "application/json"},
            json={"exDisplayTopRow": top_row[:20], "exDisplayBotRow": bottom_row[:20]},
        )
