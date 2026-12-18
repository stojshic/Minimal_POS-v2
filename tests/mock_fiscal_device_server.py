"""
Minimal in-process mock of the Intraster E-SDC REST API, for testing
fiscal_device.py / fiscal_device_service.py without real hardware.

Implements only the subset of endpoints and behavior our client/service
actually use - not a full device simulator. See httpkreator/ and
"Uputstvo za programere.pdf" for the real device's documented behavior.
"""
from __future__ import annotations

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import List, Optional


class MockDeviceState:
    """Mutable state the mock server reads/writes; tests configure and
    inspect it directly via the object returned by make_server()."""

    def __init__(self):
        self.correct_pin = "1111"
        self.pin_verified = False
        self.force_pin_required_once = False  # simulate a "1500" on the next invoice call
        self.tax_categories = [
            {"name": "Opsta", "categoryType": 0, "taxRates": [{"rate": 20, "label": "A"}], "orderId": 1},
            {"name": "Posebna", "categoryType": 0, "taxRates": [{"rate": 10, "label": "Đ"}], "orderId": 2},
        ]
        self.invoices_received: List[dict] = []
        self.next_invoice_number = 1
        self.auto_print_calls: List[bool] = []
        # Empty until the first invoice is actually created - a real brand-
        # new device reports no lastInvoiceNumber until it's issued one.
        self.last_invoice_number = ""
        self.device_identity = "MOCK0001-MOCK0001"


class _Handler(BaseHTTPRequestHandler):
    state: MockDeviceState = None  # bound per-instance by make_server()

    def log_message(self, fmt, *args):  # silence default stderr access logging
        pass

    def _send_json(self, status: int, body) -> None:
        payload = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def _read_json(self):
        length = int(self.headers.get("Content-Length", 0))
        raw = self.rfile.read(length) if length else b""
        return json.loads(raw) if raw else None

    def _read_raw(self):
        length = int(self.headers.get("Content-Length", 0))
        raw = self.rfile.read(length) if length else b""
        return raw.decode("utf-8")

    def do_GET(self):  # noqa: N802 (BaseHTTPRequestHandler's naming convention)
        state = self.state
        if self.path == "/api/v3/status":
            self._send_json(200, {
                "isPinRequired": not state.pin_verified,
                "auditRequired": False,
                "sdcDateTime": "2026-01-01T00:00:00+01:00",
                "lastInvoiceNumber": state.last_invoice_number,
                "protocolVersion": "1.0.0.0",
                "deviceSerialNumber": "00-0000-MOCK_000001",
                "make": "MOCK",
                "model": "FP-700MX-MOCK",
                "mssc": [],
                "gsc": ["0100"],
                "currentTaxRates": {
                    "validFrom": "2020-01-01T00:00:00",
                    "groupId": 1,
                    "taxCategories": state.tax_categories,
                },
            })
        elif self.path == "/api/v3/environment-parameters":
            self._send_json(200, {
                "organizationName": "Mock Tax Authority",
                "serverTimeZone": "Central Europe Standard Time",
                "country": "RS",
                "endpoints": {},
                "environmentName": "Mock",
                "ntpServer": "http://0.pool.ntp.org/",
                "supportedLanguages": ["sr-Cyrl-RS", "en-US"],
            })
        else:
            self._send_json(404, {"error": "not found"})

    def do_POST(self):  # noqa: N802
        state = self.state
        if self.path == "/api/v3/pin":
            # Bare digits as plain text, NOT a JSON-quoted string - matches
            # the real device, confirmed against actual hardware.
            pin = self._read_raw()
            if pin == state.correct_pin:
                state.pin_verified = True
                self._send_json(200, "0100")
            else:
                self._send_json(200, "2100")
            return

        if self.path == "/api/v3/invoices":
            if state.force_pin_required_once:
                state.force_pin_required_once = False
                state.pin_verified = False
                self._send_json(409, {"gsc": ["1500"], "message": "PIN required"})
                return
            if not state.pin_verified:
                self._send_json(409, {"message": "PIN not verified"})
                return
            body = self._read_json()
            state.invoices_received.append(body)
            number = state.next_invoice_number
            state.next_invoice_number += 1
            invoice_number = f"{state.device_identity}-{number}"
            state.last_invoice_number = invoice_number
            total = sum(item["totalAmount"] for item in body.get("items", []))
            self._send_json(200, {
                "requestedBy": "MOCKUID",
                "signedBy": "MOCKUID",
                "sdcDateTime": "2026-01-01T00:00:01+01:00",
                "invoiceCounter": f"{number}/{number}NS",
                "invoiceCounterExtension": "NS",
                "invoiceNumber": invoice_number,
                "taxItems": [],
                "verificationUrl": f"https://sandbox.suf.purs.gov.rs/v/?vl=MOCK{number}",
                "verificationQRCode": None,
                "journal": f"=== MOCK FISCAL RECEIPT #{number} ===\r\nTotal: {total:.2f}\r\n",
                "totalAmount": total,
                "mrc": "00-0000-MOCK_000001",
            })
            return

        if self.path == "/api/datecs/post_settings":
            body = self._read_json()
            if body and "auto_print" in body:
                state.auto_print_calls.append(bool(int(body["auto_print"])))
            self._send_json(200, {"status": "ok"})
            return

        if self.path in (
            "/api/datecs/post_free_text",
            "/api/datecs/open_drawer", "/api/datecs/ex_disp_ctrl",
        ):
            self._read_json()
            self._send_json(200, {"status": "ok"})
            return

        self._send_json(404, {"error": "not found"})


def make_server(state: Optional[MockDeviceState] = None):
    """Starts the mock server on a random localhost port in a background
    thread. Returns (server, state, base_url) - call server.shutdown() (and
    server.server_close()) when done."""
    state = state or MockDeviceState()
    handler = type("_BoundHandler", (_Handler,), {"state": state})
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    port = server.server_address[1]
    return server, state, f"http://127.0.0.1:{port}"
