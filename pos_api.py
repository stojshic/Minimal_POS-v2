"""
MinimalPOS API — FastAPI server on port 8001.

Provides REST endpoints for the React GUI (pos_gui/).
Serves the React GUI on top of the business-logic services.
Port 8000 is reserved for the Waiter API (api_server.py).
"""

import json
import os
import re
import subprocess
import sys
import threading
import app_paths
from datetime import datetime, timedelta
from typing import Optional, List, Literal

from fastapi import FastAPI, HTTPException, Depends, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from jose import JWTError, jwt

from config import API_CONFIG, POS_API_CONFIG, STORE_CONFIG, LICENSE_CONFIG
import network_access
import store_settings
from fiscal_device import FiscalDeviceClient, FiscalDeviceError, describe_status_code
from fiscal_device_service import create_fiscal_device_service
from pdf_kalkulacija import generate_kalkulacija
from pdf_customer_card import generate_customer_card
from pdf_supplier_card import generate_supplier_card
from pdf_partner_balances import generate_partner_balances
from invoice_changes import (
    InvoiceChangeService, InvoiceConflictError, InvoiceHeader, InvoiceLine, InvoiceNotFoundError,
)
from partner_balances import PartnerKind, build_partner_balances
from pos_db_layer import (
    Database,
    PriceConflictError, SifraTakenError,
    serbian_date_to_iso,
    UserRepository,
    InventoryRepository,
    CategoryRepository,
    SalesRepository,
    UnifiedSalesRepository,
    InvoiceRepository,
    RefundRepository,
    CustomerRepository,
    CustomerPaymentRepository,
    SupplierRepository,
    SupplierPaymentRepository,
    StockAdjustmentRepository,
    OrderAdjustmentRepository,
    KitchenLogRepository,
    SettingsRepository,
    TableRepository,
    TableSessionRepository,
    TableOrderRepository,
    FiscalInvoiceRepository,
)
from pos_business_logic import (
    POSService,
    ReportService,
    DailyReportService,
    UserService,
    RefundService,
    CategoryService,
    StockAdjustmentService,
    InvoiceItem,
    PaymentInfo,
    LicenseService,
    TableService,
    TablePrintService,
    ReportPrintService,
)
from thermal_printer import KitchenBarPrinter, ThermalPrinter

# ============================================================
# App Setup
# ============================================================

app = FastAPI(
    title="MinimalPOS API",
    description="REST API for the MinimalPOS React GUI",
    version="2.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

network_access.restrict_single_user_version(
    app, lambda: network_access.is_single_pc_version(get_services()["license"], get_services()["user_repo"])
)

security = HTTPBearer()

# ============================================================
# Database & Services (module-level singletons)
# ============================================================

_db: Optional[Database] = None
_services: Optional[dict] = None


def get_db() -> Database:
    global _db
    if _db is None:
        _db = Database()
    return _db


def get_services() -> dict:
    global _services
    if _services is None:
        db = get_db()
        inv_repo      = InventoryRepository(db)
        sales_repo    = SalesRepository(db)
        unified_repo  = UnifiedSalesRepository(db)
        category_repo = CategoryRepository(db)
        invoice_repo  = InvoiceRepository(db)
        refund_repo   = RefundRepository(db)
        customer_repo = CustomerRepository(db)
        customer_payment_repo = CustomerPaymentRepository(db)
        supplier_repo = SupplierRepository(db)
        supplier_payment_repo = SupplierPaymentRepository(db)
        adj_repo      = StockAdjustmentRepository(db)
        settings_repo = SettingsRepository(db)
        user_repo     = UserRepository(db)
        table_repo    = TableRepository(db)
        session_repo  = TableSessionRepository(db)
        order_repo    = TableOrderRepository(db)
        order_adjustment_repo = OrderAdjustmentRepository(db)
        kitchen_log_repo = KitchenLogRepository(db)
        fiscal_invoice_repo = FiscalInvoiceRepository(db)

        store_settings.import_config_settings(settings_repo)

        # Kitchen/bar thermal printer IPs are admin-editable (Podešavanja >
        # Štampa naručbina).
        printer = KitchenBarPrinter(store_settings.printer_config(settings_repo))

        license_service = LicenseService(
            settings_repo,
            supabase_url=LICENSE_CONFIG["supabase_url"],
            supabase_key=LICENSE_CONFIG["supabase_key"],
            warning_days=LICENSE_CONFIG["warning_days"],
        )

        # One shared FiscalDeviceService instance (not a new one per call) -
        # it caches PIN-verified state and tax-label lookups, so sales and
        # refunds/reprints must agree on that state. PIN/PFR/IP come from the
        # admin-editable settings table (Podaci o fiskalnoj kasi) when saved,
        # with FISCAL_DEVICE_PIN as a fallback for the PIN.
        fiscal_device = create_fiscal_device_service(
            store_settings.fiscal_device_config(settings_repo),
            pin=settings_repo.get("store_pin"),
            pfr_number=settings_repo.get("store_pfr_number"),
        )

        pos_service = POSService(
            inventory_repo=inv_repo,
            sales_repo=sales_repo,
            invoice_repo=invoice_repo,
            customer_repo=customer_repo,
            unified_sales_repo=unified_repo,
            settings_repo=settings_repo,
            license_service=license_service,
            fiscal_device_service=fiscal_device,
            fiscal_invoice_repo=fiscal_invoice_repo,
        )
        table_service = TableService(table_repo, session_repo, order_repo, inv_repo, settings_repo)

        _services = {
            "pos": pos_service,
            "license": license_service,
            "report": DailyReportService(
                sales_repo=sales_repo,
                payment_repo=None,
                inventory_repo=inv_repo,
                unified_sales_repo=unified_repo,
            ),
            "report_service": ReportService(
                inventory_repo=inv_repo,
                sales_repo=sales_repo,
            ),
            "user":          UserService(user_repo),
            "category":      CategoryService(category_repo, inv_repo),
            "table":         table_service,
            "table_sessions": session_repo,
            "table_print":   TablePrintService(table_repo, session_repo, order_repo, table_service, printer, pos_service,
                                                settings_repo=settings_repo, fiscal_device=fiscal_device,
                                                license_service=license_service,
                                                order_adjustment_repo=order_adjustment_repo,
                                                kitchen_log_repo=kitchen_log_repo),
            "order_adjustment": order_adjustment_repo,
            "kitchen_log":   kitchen_log_repo,
            "report_print":  ReportPrintService(printer, settings_repo=settings_repo, fiscal_device=fiscal_device,
                                                 license_service=license_service),
            "refund":        RefundService(
                sales_repo, inv_repo, refund_repo, unified_repo,
                fiscal_device_service=fiscal_device,
                fiscal_invoice_repo=fiscal_invoice_repo,
            ),
            "inventory":     inv_repo,
            "unified_sales": unified_repo,
            "invoice":       invoice_repo,
            "invoice_changes": InvoiceChangeService(db),
            "refund_repo":   refund_repo,
            "fiscal_device": fiscal_device,
            "fiscal_invoice": fiscal_invoice_repo,
            "user_repo":     user_repo,
            "settings":      settings_repo,
            "auth_secret":   store_settings.auth_secret(settings_repo),
            "customer":      customer_repo,
            "customer_payment": customer_payment_repo,
            "supplier":      supplier_repo,
            "supplier_payment": supplier_payment_repo,
            "adj_repo":      adj_repo,
            "stock_adjust":  StockAdjustmentService(inv_repo, adj_repo),
        }
    return _services


# ============================================================
# JWT Authentication
# ============================================================

_ALGORITHM  = "HS256"
_TOKEN_TTL  = int(API_CONFIG.get("token_expiry_hours", 12))


def _create_token(data: dict) -> str:
    payload = data.copy()
    payload["exp"] = datetime.utcnow() + timedelta(hours=_TOKEN_TTL)
    return jwt.encode(payload, get_services()["auth_secret"], algorithm=_ALGORITHM)


def verify_token(
    credentials: HTTPAuthorizationCredentials = Depends(security),
) -> dict:
    try:
        payload = jwt.decode(
            credentials.credentials, get_services()["auth_secret"], algorithms=[_ALGORITHM]
        )
        if payload.get("user_id") is None:
            raise HTTPException(status_code=401, detail="Invalid token")
        return {**payload, "username": get_services()["user"].current_username(payload)}
    except JWTError:
        raise HTTPException(status_code=401, detail="Invalid or expired token")


def require_admin(token_data: dict = Depends(verify_token)) -> dict:
    if token_data.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    return token_data


def require_feature(name: str):
    """Dependency factory: 403s unless this paid add-on is active for the
    store's license. Used in addition to (never instead of) role checks -
    an admin-only route still needs its own require_admin too."""
    def _check(token_data: dict = Depends(verify_token)) -> dict:
        svc = get_services()
        if not svc["license"].has_feature(name):
            raise HTTPException(status_code=403, detail=f"Dodatak \"{name}\" nije aktivan za ovu licencu")
        return token_data
    return _check


def require_hidden_mode(token_data: dict = Depends(verify_token)) -> None:
    """Like require_feature("hidden_mode"), but the refusal doesn't name the
    add-on - a store without it must never learn from the app that it exists."""
    if not get_services()["license"].has_feature("hidden_mode"):
        raise HTTPException(status_code=403, detail="Радња није доступна за ову лиценцу")


# ============================================================
# Pydantic Models
# ============================================================

class LoginRequest(BaseModel):
    username: str
    password: str


class SaleItemRequest(BaseModel):
    id: int
    quantity: float


class PaymentRequest(BaseModel):
    payment_type: str           # 'cash' | 'card' | 'split'
    cash_amount: float = 0.0
    card_amount: float = 0.0
    amount_tendered: float = 0.0
    change_given: float = 0.0
    customer_id: Optional[int] = None
    buyer_pib: Optional[str] = None
    sponsor_buyer_id: Optional[int] = None


class SaleRequest(BaseModel):
    items: List[SaleItemRequest]
    payment: PaymentRequest


class AddInventoryItem(BaseModel):
    name: str
    price: float
    quantity: float
    barcode: Optional[str] = None
    sifra: Optional[str] = None
    category_id: Optional[int] = 1
    vat_rate: float = 0.20
    item_type: str = "other"


class UpdateInventoryItem(BaseModel):
    name: Optional[str] = None
    price: Optional[float] = None
    expected_price: Optional[float] = None  # price the edit form was opened with
    quantity: Optional[float] = None
    barcode: Optional[str] = None
    sifra: Optional[str] = None  # "" removes it, None leaves it as it is
    category_id: Optional[int] = None
    vat_rate: Optional[float] = None
    item_type: Optional[str] = None


def _normalize_barcode(value: Optional[str]) -> Optional[str]:
    """"" means "no barcode" - store that as NULL, not "", so the inventory
    table's barcode UNIQUE constraint doesn't collide between two items that
    both have none (SQLite treats each NULL as distinct, but "" == "")."""
    if value is None:
        return None
    value = value.strip()
    return value or None


class CategoryCreate(BaseModel):
    name: str
    display_order: int = 0
    icon: str = ""
    menu_group: Optional[Literal["food", "drink"]] = None


class CategoryUpdate(BaseModel):
    name: str
    display_order: int = 0
    icon: str = ""
    menu_group: Optional[Literal["food", "drink"]] = None


class RefundRequest(BaseModel):
    sale_id: int
    item_name: Optional[str] = None   # required when whole_receipt=False
    quantity: float = 1
    refund_method: str                 # 'cash' | 'card'
    # 'error' (standard - restocks) or 'budget_user' (Budzetski korisnik /
    # JBKJS cashless-sale fiscal workaround required by Serbian law - does
    # NOT restock, since the goods were genuinely sold)
    reason_code: Literal["error", "budget_user"] = "error"
    whole_receipt: bool = False


class InvoiceItemModel(BaseModel):
    item_name: str
    price: float
    quantity: float
    barcode: Optional[str] = None
    vat_rate: float = 0.20
    purchase_price: float = 0


class CreateInvoice(BaseModel):
    invoice_number: str
    items: List[InvoiceItemModel]
    supplier: str = ""
    date: Optional[str] = None
    due_date: str = ""


class UpdateInvoiceItem(InvoiceItemModel):
    line_id: Optional[int] = None  # an already saved line of this invoice


class UpdateInvoice(CreateInvoice):
    items: List[UpdateInvoiceItem]
    date: str


def _validate_invoice_required_fields(body: CreateInvoice) -> None:
    """Broj fakture and Dobavljac are both required to receive goods - mirrors
    the disabled Sacuvaj button on the frontend, re-checked here since that's
    just a UI convenience."""
    missing = [label for label, value in (("Broj fakture", body.invoice_number), ("Dobavljac", body.supplier)) if not value.strip()]
    if missing:
        raise HTTPException(status_code=400, detail=f"Obavezna polja: {', '.join(missing)}")


class CreateUser(BaseModel):
    username: str
    password: str
    full_name: str
    role: str = "cashier"
    pin: Optional[str] = None


class UpdateUser(BaseModel):
    username: Optional[str] = None
    full_name: Optional[str] = None
    role: Optional[str] = None
    password: Optional[str] = None
    is_active: Optional[bool] = None
    pin: Optional[str] = None


class PinLoginRequest(BaseModel):
    user_id: int
    pin: str


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str


class ChangePinRequest(BaseModel):
    current_password: str
    pin: str  # "" clears the PIN


# How long the floor plan may sit untouched before a cashier is logged out.
DEFAULT_AUTO_LOGOUT_SECONDS = 15


class StoreSettingsUpdate(BaseModel):
    name: Optional[str] = None
    address: Optional[str] = None
    pib: Optional[str] = None
    mb: Optional[str] = None
    pfr_number: Optional[str] = None
    pin: Optional[str] = None  # Fiscal device PIN - write-only, see update_settings
    fiscal_device_ip: Optional[str] = None
    fiscal_printer_width: Optional[int] = None  # 40 (58mm) or 48 (80mm/FP-700MX)
    printer_mode: Optional[str] = None  # "dual" | "single" | "fiscal"
    bill_printer: Optional[Literal["fiscal", "kitchen", "bar"]] = None  # predracun + reports
    print_bar_orders: Optional[bool] = None  # drinks get order tickets (Šank button)
    printer_kitchen_ip: Optional[str] = None
    printer_bar_ip: Optional[str] = None
    printer_kitchen_connection: Optional[str] = None  # "lan" | "usb"
    printer_kitchen_usb_path: Optional[str] = None
    printer_bar_connection: Optional[str] = None  # "lan" | "usb"
    printer_bar_usb_path: Optional[str] = None
    # Characters per line: 32 (58mm) or 48 (80mm); an older config.py may hold others.
    printer_kitchen_width: Optional[int] = Field(None, ge=24, le=64)
    printer_bar_width: Optional[int] = Field(None, ge=24, le=64)
    touch_screen_mode: Optional[bool] = None
    use_categories: Optional[bool] = None
    on_screen_keyboard: Optional[str] = None  # "off" | "under_search" | "bottom"
    allow_negative_stock: Optional[bool] = None
    auto_logout_seconds: Optional[int] = Field(None, ge=0, le=86400)  # 0 = never


class PrinterTestRequest(BaseModel):
    connection: Literal["lan", "usb"]
    ip: str = ""
    usb_path: str = ""
    width: int = Field(32, ge=24, le=64)


class FiscalConnectionTestRequest(BaseModel):
    ip: str
    pin: Optional[str] = None  # blank/omitted -> use the already-saved PIN


class ThemePreference(BaseModel):
    theme_id: str


class PosPreferences(BaseModel):
    receipt_close_ms: int = 3000
    top_sellers_limit: int = 30
    quick_amounts: List[int] = [500, 1000, 2000, 5000]
    # None = this user never chose, so the store-wide value applies.
    on_screen_keyboard: Optional[Literal["off", "under_search", "bottom"]] = None
    # Touch gesture for the hidden payment-window action; the keyboard
    # binding (secret_action) works regardless of this.
    secret_double_tap: bool = True


class ShortcutBindings(BaseModel):
    """Per-cashier keyboard bindings for the keyboard-oriented shop Kasa
    screen (plus reveal_hidden_mode, which applies everywhere). Stored as
    KeyboardEvent.code strings (e.g. "NumpadAdd", "Slash", "F9") rather than
    .key, so a binding is layout-independent and distinguishes e.g. the
    numpad + from other keys that also produce "+", optionally prefixed with
    one or more modifiers joined by "+" (e.g. "Ctrl+Slash", "Ctrl+Alt+F12") -
    see pos_gui's useShortcuts.ts for the matching parser."""
    checkout: str = "NumpadAdd"
    confirm_payment: str = "NumpadAdd"
    toggle_cart_slot: str = "Slash"
    clear_cart: str = "F4"
    toggle_pin: str = "Insert"
    select_buyer: str = "F9"
    payment_cash: str = "F5"
    payment_card: str = "F6"
    payment_combo: str = "F7"
    payment_wire_transfer: str = "F8"
    # Only ever shown/editable in the GUI when the store's license includes
    # the hidden_mode add-on (see LicenseService.FEATURE_NAMES) - otherwise
    # HiddenModeContext never attaches a listener at all, so this binding
    # does nothing regardless of its value.
    reveal_hidden_mode: str = "Ctrl+F12"
    # Keyboard alternate for the payment window's hidden action; same
    # visibility rules as reveal_hidden_mode.
    secret_action: str = "Minus"


class PaymentTypeEditPermission(BaseModel):
    value: Literal["admin", "everyone"]


class OrderEditPermission(BaseModel):
    value: Literal["forbidden", "allowed", "allowed_with_reason"]


class ReportsInternalRevealPermission(BaseModel):
    value: Literal["everyone", "admin"]


class ForceDemoMode(BaseModel):
    value: bool


class PaymentTypeUpdate(BaseModel):
    payment_type: Literal["cash", "card"]


class CustomerCreate(BaseModel):
    name: str
    company_name: str = ""
    pib: str = ""
    mb: str = ""
    jmbg: str = ""
    jbkjs: str = ""
    address: str = ""
    city: str = ""
    postal_code: str = ""
    phone: str = ""
    email: str = ""
    is_company: bool = False
    notes: str = ""
    is_budget_user: bool = False
    is_loyalty_buyer: bool = False


class CustomerUpdate(BaseModel):
    name: str
    company_name: str = ""
    pib: str = ""
    mb: str = ""
    jmbg: str = ""
    jbkjs: str = ""
    address: str = ""
    city: str = ""
    postal_code: str = ""
    phone: str = ""
    email: str = ""
    is_company: bool = False
    notes: str = ""
    is_budget_user: bool = False
    is_loyalty_buyer: bool = False


class CustomerPaymentCreate(BaseModel):
    amount: float
    payment_date: str
    notes: str = ""


class SponsorAdjustmentCreate(BaseModel):
    sale_id: int
    item_name: str
    quantity: float
    kind: str  # "return" | "settle"


class SupplierPaymentCreate(BaseModel):
    amount: float
    payment_date: str
    notes: str = ""


def _validate_customer_required_fields(body: "CustomerCreate | CustomerUpdate") -> None:
    """A "Pravno lice" (company) customer must have Naziv, PIB and MB - mirrors
    the required fields enforced in the add/edit form, re-checked here since
    the frontend validation is just a UI convenience. JBKJS is optional and
    is itself what marks a company "Budzetski korisnik" (is_budget_user is
    derived from its presence on the frontend, not a separate flag)."""
    if body.is_loyalty_buyer or not body.is_company:
        return
    missing = [label for label, value in (("PIB", body.pib), ("MB", body.mb)) if not value.strip()]
    if missing:
        raise HTTPException(status_code=400, detail=f"Obavezna polja za pravno lice: {', '.join(missing)}")


class SupplierCreate(BaseModel):
    name: str
    company_name: str = ""
    pib: str = ""
    mb: str = ""
    address: str = ""
    city: str = ""
    postal_code: str = ""
    phone: str = ""
    email: str = ""
    notes: str = ""


class SupplierUpdate(BaseModel):
    name: str
    company_name: str = ""
    pib: str = ""
    mb: str = ""
    address: str = ""
    city: str = ""
    postal_code: str = ""
    phone: str = ""
    email: str = ""
    notes: str = ""


def _validate_supplier_required_fields(body: "SupplierCreate | SupplierUpdate") -> None:
    """A supplier is always a company - same required fields as a "Pravno
    lice" customer (Naziv, PIB, MB), minus JBKJS which doesn't apply here."""
    missing = [label for label, value in (("PIB", body.pib), ("MB", body.mb)) if not value.strip()]
    if missing:
        raise HTTPException(status_code=400, detail=f"Obavezna polja za dobavljaca: {', '.join(missing)}")


class StockAdjustRequest(BaseModel):
    quantity_change: float
    reason: str = "correction"
    notes: str = ""


class PinnedItemsUpdate(BaseModel):
    item_ids: List[int]


class GridSizeRequest(BaseModel):
    rows: int
    cols: int


class TableRequest(BaseModel):
    name: str
    row: int
    col: int
    capacity: int = 4
    shape: str = "rectangle"


class TableMergeRequest(BaseModel):
    target_id: int


class TableOrderAddRequest(BaseModel):
    item_id: int
    quantity: float = 1.0
    notes: str = ""


class TableOrderQuantityRequest(BaseModel):
    quantity: float
    reason: str = ""


class TableOrderRemoveRequest(BaseModel):
    reason: str = ""


# ============================================================
# Health
# ============================================================

@app.get("/api/health")
def health():
    return {"status": "ok", "timestamp": datetime.now().isoformat()}


# ============================================================
# Auth
# ============================================================

def _auth_success_response(user: dict, message: str) -> dict:
    token = _create_token({
        "user_id":  user["id"],
        "username": user["username"],
        "role":     user["role"],
    })
    return {
        "success": True,
        "token": token,
        "user": {
            "id":        user["id"],
            "username":  user["username"],
            "role":      user["role"],
            "full_name": user.get("full_name", user["username"]),
        },
        "message": message,
    }


@app.post("/api/auth/login")
def login(req: LoginRequest):
    svc = get_services()
    success, user, message = svc["user"].login(req.username, req.password)
    if not success:
        return {"success": False, "message": message}
    return _auth_success_response(user, message)


@app.post("/api/auth/kiosk-login")
def kiosk_login(request: Request):
    """A truly single-user install - no multi_cashier license, and no
    second account ever created - skips the login screen entirely: the
    frontend calls this automatically on load, with no credential check at
    all, and gets an admin token straight away if it's offered. Gated on
    the actual user list, not just the license flag, so this stops being
    offered the moment there's more than one active account to tell apart
    (even a second admin) - at that point there's someone real behind each
    login, and the real login/PIN screen takes back over. Only on the
    computer the app runs on, never from another device or website."""
    if not network_access.is_same_pc(request) or network_access.is_foreign_site(request):
        return {"success": False, "message": "Kiosk prijava radi samo na računaru sa programom"}
    svc = get_services()
    if svc["license"].has_feature("multi_cashier"):
        return {"success": False, "message": "Kiosk prijava nije dostupna za ovu licencu"}
    active_users = [u for u in svc["user_repo"].get_all_users() if u.get("is_active")]
    if len(active_users) != 1 or active_users[0]["role"] != "admin":
        return {"success": False, "message": "Kiosk prijava nije dostupna"}
    return _auth_success_response(active_users[0], "Kiosk prijava (admin)")


@app.get("/api/auth/pin-users")
def list_pin_login_candidates():
    """Public (pre-login) - active, non-admin accounts with a PIN set, for
    the fast-switch tile screen. Only id/full_name, never password/PIN hashes.
    Empty (not just hidden client-side) without the Multi-cashier add-on -
    the login page's existing "no PIN users -> show password form" fallback
    then takes care of the rest."""
    svc = get_services()
    if not svc["license"].has_feature("multi_cashier"):
        return []
    return svc["user_repo"].get_pin_login_candidates()


@app.post("/api/auth/pin-login")
def pin_login(req: PinLoginRequest):
    svc = get_services()
    if not svc["license"].has_feature("multi_cashier"):
        return {"success": False, "message": "PIN prijava nije dostupna"}
    success, user, message = svc["user"].login_with_pin(req.user_id, req.pin)
    if not success:
        return {"success": False, "message": message}
    return _auth_success_response(user, message)


@app.post("/api/auth/logout")
def logout(token_data: dict = Depends(verify_token)):
    # Stateless JWT – client discards the token
    return {"success": True, "message": "Logged out"}


@app.put("/api/auth/change-password")
def change_own_password(req: ChangePasswordRequest, token_data: dict = Depends(verify_token)):
    """Self-service password change - any role, requires the current password."""
    svc = get_services()
    success, message = svc["user"].change_own_password(
        token_data.get("user_id"), token_data.get("username"), req.current_password, req.new_password
    )
    if not success:
        raise HTTPException(status_code=400, detail=message)
    return {"success": True, "message": message}


@app.put("/api/auth/change-pin")
def change_own_pin(req: ChangePinRequest, token_data: dict = Depends(verify_token)):
    """Self-service PIN set/change/clear - any non-admin role, requires the current password."""
    if req.pin:
        _validate_pin(req.pin, token_data.get("role"))
    svc = get_services()
    success, message = svc["user"].change_own_pin(
        token_data.get("user_id"), token_data.get("username"), token_data.get("role"),
        req.current_password, req.pin
    )
    if not success:
        raise HTTPException(status_code=400, detail=message)
    return {"success": True, "message": message}


@app.get("/api/auth/me")
def get_me(token_data: dict = Depends(verify_token)):
    return {
        "id":       token_data.get("user_id"),
        "username": token_data.get("username"),
        "role":     token_data.get("role"),
    }


def _license_status_response(license_service: LicenseService) -> dict:
    status = license_service.get_status()
    return {
        "fiscal_mode": license_service.is_fiscal_mode(),
        "demo": status.get("demo", False),
        # Broader than "demo" above - also true when an admin has manually
        # forced DEMO mode on (Podešavanja > Podaci o fiskalnoj kasi) with an
        # otherwise valid license, or the license is invalid/expired - see
        # LicenseService.is_demo_mode. The GUI uses this (not "demo") to
        # decide whether to offer sending a receipt as Obuka Prodaja.
        "demo_mode": license_service.is_demo_mode(),
        "warning": license_service.get_expiry_warning(),
        "expires_at": status.get("expires_at"),
        "features": license_service.get_features(),
        "store_type": status.get("store_type"),
    }


@app.get("/api/license/status")
def get_license_status(token_data: dict = Depends(verify_token)):
    """Cached subscription status (refreshed at most once/day) and an
    expiry-reminder message, for the GUI to show as a banner."""
    svc = get_services()
    return _license_status_response(svc["license"])


@app.post("/api/license/recheck")
def recheck_license(token_data: dict = Depends(require_admin)):
    """Re-check with the licensing server right now, bypassing the once-a-
    day cache - so a store that just paid (or just had an add-on changed)
    doesn't have to wait up to a day for it to take effect."""
    svc = get_services()
    license_service: LicenseService = svc["license"]
    license_service.force_refresh()
    return _license_status_response(license_service)


@app.get("/api/updates/local-version")
def get_local_version(token_data: dict = Depends(require_admin)):
    """This install's own VERSION file - no outbound call, so it's safe to
    load automatically whenever the Settings page opens (unlike
    /api/updates/status below, which hits the GitHub API and should only
    run on demand, to not burn through its unauthenticated rate limit)."""
    import updater

    return {"current_version": updater.local_version()}


@app.get("/api/updates/status")
def get_update_status(token_data: dict = Depends(require_admin)):
    """Checks this install's local VERSION against the latest GitHub
    Release (see updater.py) - admin-only since it's a live outbound call."""
    import updater

    try:
        update_available, local_version, latest_version = updater.check()
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Провера ажурирања није успела: {e}")
    return {"current_version": local_version, "latest_version": latest_version, "update_available": update_available}


@app.post("/api/updates/apply")
def apply_update(token_data: dict = Depends(require_admin)):
    """Downloads and installs the latest release, then restarts the app.

    updater.py --apply overwrites this installation's own files, including
    whichever .py files this very process is running - it's launched as a
    separate process, and this process exits shortly after responding (same
    pattern as run_tray.py's "Провери ажурирања" menu item) so nothing holds
    those files open while they're replaced."""
    import updater

    try:
        update_available, local_version, latest_version = updater.check()
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Провера ажурирања није успела: {e}")

    if not update_available:
        return {"started": False, "message": f"Већ имате најновију верзију ({local_version})."}

    subprocess.Popen(
        [sys.executable, str(updater.INSTALL_DIR / "updater.py"), "--apply"],
        cwd=str(updater.INSTALL_DIR),
    )
    # Give this response a moment to actually reach the browser before the
    # whole process (this server, and on Windows the tray icon hosting it)
    # exits so updater.py can overwrite its files.
    threading.Timer(1.0, lambda: os._exit(0)).start()
    return {"started": True, "message": f"Преузимам ажурирање {latest_version}. Апликација ће се поново покренути за неколико секунди."}


# ============================================================
# Inventory — static sub-paths declared before /{item_id}
# ============================================================

@app.get("/api/inventory/top-sellers-items")
def top_sellers_items(
    days: int = Query(30, ge=1, le=365),
    limit: int = Query(30, ge=1, le=300),
    category_ids: Optional[str] = Query(
        None, description="Comma-separated category ids to restrict results to (e.g. restaurant food/drink categories)"
    ),
    token_data: dict = Depends(verify_token),
):
    """Return top-selling inventory items with pinned items first."""
    svc = get_services()
    db = get_db()

    start_date = (datetime.now() - timedelta(days=days)).strftime("%Y-%m-%d")

    cat_ids: List[int] = []
    if category_ids:
        try:
            cat_ids = [int(x) for x in category_ids.split(",") if x.strip()]
        except ValueError:
            cat_ids = []
    cat_filter_sql = ""
    if cat_ids:
        cat_filter_sql = f" AND i.category_id IN ({','.join('?' * len(cat_ids))})"

    pinned_ids = _pinned_item_ids(svc, token_data)

    # Top sellers by quantity sold
    with db.get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(
            f"""
            SELECT si.item_id,
                   i.item, i.price, i.quantity, i.barcode, i.sifra,
                   i.category_id, i.vat_rate, i.item_type,
                   c.name  AS category_name,
                   c.icon  AS category_icon,
                   SUM(si.quantity) AS qty_sold
            FROM sold_items si
            JOIN inventory i ON si.item_id = i.id
            LEFT JOIN categories c ON i.category_id = c.id
            LEFT JOIN sales s ON si.sale_id = s.id
            WHERE COALESCE(s.created_at, si.time) >= ?
              AND si.item_id IS NOT NULL
              {cat_filter_sql}
            GROUP BY si.item_id
            ORDER BY qty_sold DESC
            LIMIT ?
            """,
            (start_date, *cat_ids, limit),
        )
        top_rows = [dict(row) for row in cursor.fetchall()]

    top_by_id = {row["item_id"]: row for row in top_rows}
    top_ids_set = set(top_by_id)

    # Fetch pinned items that didn't appear in top sellers (still respecting
    # the category filter - a shop item pinned elsewhere must never leak
    # into a restaurant-only view, and vice versa)
    pinned_missing = [pid for pid in pinned_ids if pid not in top_ids_set]
    if pinned_missing:
        with db.get_connection() as conn:
            cursor = conn.cursor()
            placeholders = ",".join("?" * len(pinned_missing))
            cursor.execute(
                f"""
                SELECT i.id AS item_id,
                       i.item, i.price, i.quantity, i.barcode, i.sifra,
                       i.category_id, i.vat_rate, i.item_type,
                       c.name AS category_name,
                       c.icon AS category_icon,
                       0 AS qty_sold
                FROM inventory i
                LEFT JOIN categories c ON i.category_id = c.id
                WHERE i.id IN ({placeholders})
                {cat_filter_sql}
                """,
                (*pinned_missing, *cat_ids),
            )
            for row in cursor.fetchall():
                r = dict(row)
                top_by_id[r["item_id"]] = r

    pinned_ids_set = set(pinned_ids)

    # Build result: pinned items first (most-sold among pinned first), then unpinned top sellers
    pinned_rows = [top_by_id[pid] for pid in pinned_ids if pid in top_by_id]
    pinned_rows.sort(key=lambda r: r.get("qty_sold", 0), reverse=True)

    result = []
    for row in pinned_rows:
        item = row.copy()
        item["is_pinned"] = True
        result.append(item)
    for row in top_rows:
        if row["item_id"] not in pinned_ids_set:
            item = row.copy()
            item["is_pinned"] = False
            result.append(item)

    return result


@app.get("/api/settings/top-sellers-pinned")
def get_top_sellers_pinned(token_data: dict = Depends(verify_token)):
    svc = get_services()
    return {"pinned_ids": _pinned_item_ids(svc, token_data)}


@app.put("/api/settings/top-sellers-pinned")
def set_top_sellers_pinned(
    body: PinnedItemsUpdate,
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    svc["settings"].set(f"top_sellers_pinned_{token_data.get('user_id')}", json.dumps(body.item_ids))
    return {"pinned_ids": body.item_ids}


@app.get("/api/inventory/adjustments")
def list_adjustments(
    item_id: Optional[int] = Query(None),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    return svc["stock_adjust"].get_adjustment_history(item_id=item_id)


def _pinned_item_ids(svc: dict, token_data: dict) -> List[int]:
    """This cashier's own pinned items - pins are per-cashier, not shared."""
    try:
        return json.loads(svc["settings"].get(f"top_sellers_pinned_{token_data.get('user_id')}", "[]"))
    except (json.JSONDecodeError, TypeError):
        return []


@app.get("/api/inventory/search")
def search_inventory(
    q: str = Query(..., description="Search term or barcode"),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    return svc["inventory"].search(q)


@app.get("/api/inventory/by-barcode")
def get_inventory_by_barcode(
    code: str = Query(...),
    token_data: dict = Depends(verify_token),
):
    """Exact barcode lookup (name search only matches the item name, not the
    barcode) - used to auto-add a scanned/typed barcode without the normal
    name-search picker."""
    svc = get_services()
    item = svc["inventory"].get_by_barcode(code)
    if not item:
        raise HTTPException(status_code=404, detail="Артикал није пронађен")
    return item


@app.get("/api/inventory/by-sifra")
def get_inventory_by_sifra(
    code: str = Query(...),
    token_data: dict = Depends(verify_token),
):
    """The item with this šifra, for the till's "Шифра артикла" popup."""
    item = get_services()["inventory"].get_by_sifra(code)
    if not item:
        raise HTTPException(status_code=404, detail="Артикал није пронађен")
    return item


def _sifra_taken(exc: SifraTakenError) -> HTTPException:
    return HTTPException(status_code=409, detail=f"Шифру {exc.sifra} већ има артикал „{exc.item}“.")


@app.get("/api/inventory/categories")
def list_categories(token_data: dict = Depends(verify_token)):
    svc = get_services()
    return svc["category"].get_all_categories(include_inactive=True)


@app.post("/api/inventory/categories", status_code=201)
def create_category(
    body: CategoryCreate,
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    success, message, cat_id = svc["category"].create_category(
        body.name, body.display_order, body.icon, body.menu_group
    )
    if not success:
        raise HTTPException(status_code=400, detail=message)
    return svc["category"].get_category(cat_id)


@app.put("/api/inventory/categories/{cat_id}")
def update_category(
    cat_id: int,
    body: CategoryUpdate,
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    success, message = svc["category"].update_category(
        cat_id, body.name, body.display_order, body.icon, body.menu_group
    )
    if not success:
        raise HTTPException(status_code=400, detail=message)
    return svc["category"].get_category(cat_id)


@app.delete("/api/inventory/categories/{cat_id}")
def delete_category(
    cat_id: int,
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    success, message = svc["category"].delete_category(cat_id)
    if not success:
        raise HTTPException(status_code=400, detail=message)
    return {"success": True, "message": message}


@app.get("/api/inventory")
def list_inventory(
    q: str = Query("", description="Search term"),
    category_id: Optional[int] = Query(None),
    page: int = Query(1, ge=1),
    per_page: Optional[int] = Query(None, ge=1, description="Leave out to get every item"),
    pinned_first: bool = Query(False, description="Put this cashier's pinned items on top"),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    items = svc["inventory"].get_by_category(category_id, q)
    if pinned_first:
        pinned = set(_pinned_item_ids(svc, token_data))
        items = sorted(items, key=lambda item: item["id"] not in pinned)
    total = len(items)
    per_page = per_page or max(1, total)
    start = (page - 1) * per_page
    return {
        "items": items[start: start + per_page],
        "total": total,
        "page": page,
        "per_page": per_page,
        "pages": max(1, (total + per_page - 1) // per_page),
    }


@app.post("/api/inventory", status_code=201)
def add_inventory_item(
    body: AddInventoryItem,
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    # Only admins may set an item's stock quantity, and only when the
    # Quantities add-on is licensed - otherwise an item always starts at 0
    # regardless of what's submitted.
    can_set_quantity = token_data.get("role") == "admin" and svc["license"].has_feature("quantities")
    quantity = body.quantity if can_set_quantity else 0
    try:
        item_id = svc["inventory"].add(
            item=body.name,
            price=body.price,
            quantity=quantity,
            barcode=_normalize_barcode(body.barcode),
            vat_rate=body.vat_rate,
            item_type=body.item_type,
            category_id=body.category_id or 1,
            sifra=body.sifra,
        )
    except SifraTakenError as exc:
        raise _sifra_taken(exc)
    return svc["inventory"].get_by_id(item_id)


@app.put("/api/inventory/{item_id}")
def update_inventory_item(
    item_id: int,
    body: UpdateInventoryItem,
    token_data: dict = Depends(require_admin),
):
    """Editing an existing item (including its quantity) is admin-only -
    cashiers may only view items and create new ones (with quantity forced
    to 0, see add_inventory_item). Quantity also requires the Quantities
    add-on to be licensed, regardless of role - other fields still apply."""
    svc = get_services()
    existing = svc["inventory"].get_by_id(item_id)
    if not existing:
        raise HTTPException(status_code=404, detail="Item not found")
    can_set_quantity = svc["license"].has_feature("quantities")
    try:
        svc["inventory"].update_item(
            item_id=item_id,
            name=body.name         if body.name         is not None else existing["item"],
            barcode=_normalize_barcode(body.barcode) if body.barcode is not None else existing.get("barcode"),
            price=body.price       if body.price         is not None else existing["price"],
            quantity=body.quantity if (can_set_quantity and body.quantity is not None) else existing["quantity"],
            vat_rate=body.vat_rate if body.vat_rate       is not None else existing.get("vat_rate", 0.20),
            item_type=body.item_type if body.item_type    is not None else existing.get("item_type", "other"),
            category_id=body.category_id if body.category_id is not None else existing.get("category_id", 1),
            expected_price=body.expected_price if body.price is not None else existing["price"],
            changed_by=token_data.get("user_id"),
            sifra=body.sifra,
        )
    except SifraTakenError as exc:
        raise _sifra_taken(exc)
    except PriceConflictError as exc:
        raise HTTPException(
            status_code=409,
            detail=f"Цена је у међувремену промењена са {exc.expected:.2f} на {exc.current:.2f}. "
                   "Ништа није сачувано - затворите и поново отворите артикал.",
        )
    return svc["inventory"].get_by_id(item_id)


@app.delete("/api/inventory/{item_id}", status_code=204)
def delete_inventory_item(
    item_id: int,
    token_data: dict = Depends(require_admin),
):
    svc = get_services()
    if not svc["inventory"].get_by_id(item_id):
        raise HTTPException(status_code=404, detail="Item not found")
    svc["inventory"].delete_item(item_id)


@app.post("/api/inventory/{item_id}/adjust")
def adjust_stock(
    item_id: int,
    body: StockAdjustRequest,
    token_data: dict = Depends(require_admin),
    _feat: dict = Depends(require_feature("quantities")),
):
    svc = get_services()
    item = svc["inventory"].get_by_id(item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    new_quantity = item["quantity"] + body.quantity_change
    success, message = svc["stock_adjust"].adjust_stock(
        item_id=item_id,
        new_quantity=new_quantity,
        reason_code=body.reason,
        notes=body.notes,
        user_id=token_data.get("user_id"),
    )
    if not success:
        raise HTTPException(status_code=400, detail=message)
    return {"success": True, "message": message, "new_quantity": new_quantity}


@app.get("/api/inventory/{item_id}/price-history")
def get_price_history(
    item_id: int,
    token_data: dict = Depends(require_admin),
):
    """Admin-only: every recorded price change of one item, newest first."""
    return get_services()["inventory"].get_price_history(item_id)


@app.get("/api/inventory/{item_id}/invoices")
def get_invoices_for_item(
    item_id: int,
    token_data: dict = Depends(verify_token),
    _feat: dict = Depends(require_feature("quantities")),
):
    """Every Prijem robe invoice line that received this item, newest first -
    lets Zalihe answer "when was this batch imported" from the item itself."""
    svc = get_services()
    if not svc["inventory"].get_by_id(item_id):
        raise HTTPException(status_code=404, detail="Item not found")
    return svc["invoice"].get_invoices_for_item(item_id)


# ============================================================
# Sales — /recent before /{sale_id}
# ============================================================

@app.get("/api/sales/recent")
def recent_sales(
    limit: int = Query(50, ge=1, le=500),
    include_non_fiscal: bool = Query(False, description="Also show non-fiscal/loyalty sales - admin-only reveal"),
    buyer_id: Optional[int] = Query(None),
    buyer_q: str = Query(""),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    # Only admins can actually reveal non-fiscal/loyalty sales, regardless of
    # what the client requests - same boundary as the Reports internal reveal.
    reveal = include_non_fiscal and token_data.get("role") == "admin"
    return svc["unified_sales"].get_recent_sales(limit, include_non_fiscal=reveal, buyer_id=buyer_id, buyer_q=buyer_q)


@app.post("/api/sales", status_code=201)
def process_sale(
    req: SaleRequest,
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    if req.payment.customer_id is not None and not svc["customer"].get_by_id(req.payment.customer_id):
        raise HTTPException(status_code=400, detail="Купац не постоји")
    payment = PaymentInfo(
        payment_type=req.payment.payment_type,
        cash_amount=req.payment.cash_amount,
        card_amount=req.payment.card_amount,
        amount_tendered=req.payment.amount_tendered,
        change_given=req.payment.change_given,
        customer_id=req.payment.customer_id,
        buyer_pib=req.payment.buyer_pib,
        sponsor_buyer_id=req.payment.sponsor_buyer_id,
        cashier_id=token_data.get("user_id"),
    )
    items = [{"id": i.id, "quantity": i.quantity} for i in req.items]
    result = svc["pos"].sell_items(
        items, payment,
        allow_oversell=store_settings.get_flag(svc["settings"], "allow_negative_stock")
    )
    if not result.success:
        raise HTTPException(status_code=400, detail=result.message)
    return {
        "success": True,
        "sale_id": result.sale_id,
        "message": result.message,
        "journal": result.receipt_text,
    }


@app.post("/api/sales/internal", status_code=201)
def process_internal_sale(
    req: SaleRequest,
    token_data: dict = Depends(verify_token),
    _licensed: None = Depends(require_hidden_mode),
):
    """Hidden shop-mode action: sell WITHOUT a fiscal receipt -
    inventory and sale bookkeeping happen normally, but no receipt-number
    is consumed. Recorded as sale_type 'non_fiscal' (or 'sponsor' if a
    loyalty buyer is attached), visible only in the admin-only internal
    report. Mirrors /api/tables/{id}/settle-internal, for shop's flat cart
    instead of a table order - `fiscal=False` is fixed here, never read
    from the request body. Any role may use it, but only with the
    hidden_mode add-on, same as the table version."""
    svc = get_services()
    payment = PaymentInfo(
        payment_type=req.payment.payment_type,
        cash_amount=req.payment.cash_amount,
        card_amount=req.payment.card_amount,
        amount_tendered=req.payment.amount_tendered,
        change_given=req.payment.change_given,
        sponsor_buyer_id=req.payment.sponsor_buyer_id,
        cashier_id=token_data.get("user_id"),
    )
    items = [{"id": i.id, "quantity": i.quantity} for i in req.items]
    result = svc["pos"].sell_items(
        items, payment, fiscal=False,
        allow_oversell=store_settings.get_flag(svc["settings"], "allow_negative_stock")
    )
    if not result.success:
        raise HTTPException(status_code=400, detail=result.message)
    return {
        "success": True,
        "sale_id": result.sale_id,
        "message": result.message,
        "journal": result.receipt_text,
    }


@app.get("/api/sales/by-invoice/{tail}")
def get_sale_by_invoice_tail(tail: str, token_data: dict = Depends(verify_token)):
    """Looks up a sale by the last segment of its real fiscal invoice
    number (e.g. "17490" in "V3AC3FM4-V3AC3FM4-17490") - what a cashier
    actually has on the customer's printed receipt, for the Povraćaj
    lookup field. Same response shape as GET /api/sales/{sale_id}."""
    svc = get_services()
    sale = svc["unified_sales"].find_by_invoice_tail(tail.strip())
    if not sale:
        raise HTTPException(status_code=404, detail="Prodaja nije pronađena za ovaj broj računa")
    return svc["unified_sales"].get_sale_with_items(sale["id"])


@app.get("/api/sales/{sale_id}")
def get_sale(sale_id: int, token_data: dict = Depends(verify_token)):
    svc = get_services()
    sale = svc["unified_sales"].get_sale_with_items(sale_id)
    if not sale:
        raise HTTPException(status_code=404, detail="Sale not found")
    return sale


@app.get("/api/sales/{sale_id}/fiscal")
def get_sale_fiscal_documents(sale_id: int, token_data: dict = Depends(verify_token)):
    """
    Every real fiscal document saved for this sale - the original sale
    invoice, plus any refund or reprinted-copy invoices - each the raw
    response actually returned by the fiscal device. Powers the "Journal"
    view in Istorija. Empty list (not 404) when the sale exists but was
    never fiscalized on a real device (simulated/no device configured).
    """
    svc = get_services()
    if not svc["unified_sales"].get_sale_with_items(sale_id):
        raise HTTPException(status_code=404, detail="Sale not found")
    return svc["fiscal_invoice"].list_for_sale(sale_id)


@app.post("/api/sales/{sale_id}/reprint")
def reprint_sale(sale_id: int, token_data: dict = Depends(verify_token)):
    """
    Legally re-prints a sale's fiscal receipt: creates a new, separately
    signed Copy invoice on the real device, referencing the original sale.
    A thermal reprint of old paper isn't itself a fiscal act - this is.

    Requires a configured device and that the original sale actually has a
    saved fiscal invoice - there's nothing real to copy otherwise.
    """
    svc = get_services()
    fiscal_device = svc.get("fiscal_device")
    if not fiscal_device:
        raise HTTPException(status_code=400, detail="Fiskalni uređaj nije podešen")

    sale = svc["unified_sales"].get_sale_with_items(sale_id)
    if not sale:
        raise HTTPException(status_code=404, detail="Sale not found")

    original = svc["fiscal_invoice"].get_for_sale(sale_id, kind="sale")
    if not original or not original.get("invoice_number"):
        raise HTTPException(
            status_code=400,
            detail="Ova prodaja nema sačuvan fiskalni račun sa uređaja - kopija nije moguća",
        )

    sale_row = sale["sale"]
    sale_data = {
        "items": [
            {
                "item": item["item"],
                "price": item["item_price"],
                "quantity": item["quantity"],
                "total": item["total"],
                "vat_rate": item.get("vat_rate", 0.20),
            }
            for item in sale["items"]
        ],
        "payment_info": {
            "payment_type": sale_row["payment_type"],
            "cash_amount": sale_row.get("cash_amount", 0),
            "card_amount": sale_row.get("card_amount", 0),
        },
    }
    try:
        result = fiscal_device.create_copy_invoice(
            sale_data,
            original_invoice_number=original["invoice_number"],
            original_sdc_date_time=original.get("sdc_date_time"),
        )
    except FiscalDeviceError as exc:
        raise HTTPException(status_code=502, detail=f"Fiskalni uređaj: {exc}")

    svc["fiscal_invoice"].create(sale_id, "copy", result)
    return svc["fiscal_invoice"].get_for_sale(sale_id, kind="copy")


@app.post("/api/sales/{sale_id}/fiscalize-as-training")
def fiscalize_sale_as_training(sale_id: int, token_data: dict = Depends(require_admin)):
    """
    Sends a sale that only ever got a synthetic DEMO receipt (DEMO mode or
    an invalid/expired license - see LicenseService.is_demo_mode) to the
    configured real device as an actual "Obuka Prodaja" (Training) invoice,
    so an admin can verify the device/SUF-sandbox round-trip without
    touching the real fiscal sequence. The device's real response then
    becomes this sale's saved fiscal document, replacing the fact that
    there was never one before.

    Admin-only and always explicit - this is the one deliberate bypass of
    is_demo_mode()'s normal "never call the real device" short-circuit,
    triggered only by this button, never automatically.
    """
    svc = get_services()
    fiscal_device = svc.get("fiscal_device")
    if not fiscal_device:
        raise HTTPException(status_code=400, detail="Fiskalni uređaj nije podešen")

    sale = svc["unified_sales"].get_sale_with_items(sale_id)
    if not sale:
        raise HTTPException(status_code=404, detail="Sale not found")

    existing = svc["fiscal_invoice"].get_for_sale(sale_id, kind="sale")
    # A sale made in DEMO mode already has a "sale" row - _save_fiscal_result
    # saves the synthetic receipt just like a real one (see
    # POSService._print_demo_receipt) - identifiable only by its
    # DEMODEMO-prefixed invoice number, since it's otherwise shaped
    # identically to a real device response. Only a genuine prior real-device
    # invoice should block this button; a synthetic one is exactly what it
    # exists to replace.
    if existing and not (existing.get("invoice_number") or "").startswith(f"{POSService.DEMO_DEVICE_SERIAL}-"):
        raise HTTPException(
            status_code=400,
            detail="Ova prodaja već ima sačuvan pravi fiskalni račun",
        )

    sale_row = sale["sale"]
    sale_data = {
        "items": [
            {
                "item": item["item"],
                "price": item["item_price"],
                "quantity": item["quantity"],
                "total": item["total"],
                "vat_rate": item.get("vat_rate", 0.20),
            }
            for item in sale["items"]
        ],
        "payment_info": {
            "payment_type": sale_row["payment_type"],
            "cash_amount": sale_row.get("cash_amount", 0),
            "card_amount": sale_row.get("card_amount", 0),
        },
    }
    try:
        result = fiscal_device.print_sale_receipt(sale_data, fiscal_mode=False)
    except FiscalDeviceError as exc:
        raise HTTPException(status_code=502, detail=f"Fiskalni uređaj: {exc}")

    svc["fiscal_invoice"].create(sale_id, "sale", result)
    # Only ever a synthetic DEMO record (see the check above) - now
    # superseded by the real one just created, so there's no reason to keep
    # both in the sale's journal view.
    if existing and (existing.get("invoice_number") or "").startswith(f"{POSService.DEMO_DEVICE_SERIAL}-"):
        svc["fiscal_invoice"].delete(existing["id"])
    if result.get("invoiceNumber"):
        svc["unified_sales"].set_invoice_number(sale_id, result["invoiceNumber"])
    return svc["fiscal_invoice"].get_for_sale(sale_id, kind="sale")


@app.post("/api/sales/{sale_id}/mark-paid")
def mark_sale_paid(sale_id: int, token_data: dict = Depends(verify_token)):
    """Confirm a wire-transfer sale's bank transfer has arrived."""
    svc = get_services()
    sale = svc["unified_sales"].get_sale_with_items(sale_id)
    if not sale:
        raise HTTPException(status_code=404, detail="Sale not found")
    svc["unified_sales"].mark_paid(sale_id)
    return {"success": True}


@app.post("/api/sales/{sale_id}/mark-unpaid")
def mark_sale_unpaid(sale_id: int, token_data: dict = Depends(require_admin)):
    """Admin-only correction: undo an accidental "mark paid"."""
    svc = get_services()
    sale = svc["unified_sales"].get_sale_with_items(sale_id)
    if not sale:
        raise HTTPException(status_code=404, detail="Sale not found")
    if sale["sale"]["payment_type"] != "wire_transfer":
        raise HTTPException(status_code=400, detail="Samo bezgotovinska plaćanja imaju status plaćeno/neplaćeno")
    svc["unified_sales"].mark_unpaid(sale_id)
    return {"success": True}


@app.put("/api/sales/{sale_id}/payment-type")
def update_sale_payment_type(
    sale_id: int,
    req: PaymentTypeUpdate,
    token_data: dict = Depends(verify_token),
):
    """Correct a cash/card mix-up after the fact. Gated by the admin-configured
    "payment_type_edit_permission" setting - admins can always do this
    regardless of that setting."""
    svc = get_services()
    if token_data.get("role") != "admin":
        permission = svc["settings"].get("payment_type_edit_permission", "admin")
        if permission != "everyone":
            raise HTTPException(status_code=403, detail="Само администратор може да мења начин плаћања")

    sale = svc["unified_sales"].get_sale_with_items(sale_id)
    if not sale:
        raise HTTPException(status_code=404, detail="Sale not found")
    if sale["sale"]["payment_type"] not in ("cash", "card"):
        raise HTTPException(status_code=400, detail="Може се мењати само између готовине и картице")

    svc["unified_sales"].update_payment_type(sale_id, req.payment_type)
    return {"success": True}


# ============================================================
# Reports
# ============================================================

def _can_reveal_internal(svc: dict, token_data: dict) -> bool:
    """Admin always may; a cashier only when reports_internal_reveal_permission
    (Podešavanja > Dozvole) allows it - the same check /api/reports/internal
    enforces, reused here so a print request can't get the hidden
    non-fiscal/loyalty totals onto a ticket without that permission, no
    matter what the client claims its own Ctrl+F12 reveal state is."""
    if token_data.get("role") == "admin":
        return True
    return svc["settings"].get("reports_internal_reveal_permission", "everyone") == "everyone"


@app.get("/api/reports/daily")
def daily_report(
    date: str = Query(..., description="Date in YYYY-MM-DD format"),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    return svc["report"].generate_daily_report(date)


@app.post("/api/reports/daily/print")
def print_daily_report(
    date: str = Query(..., description="Date in YYYY-MM-DD format"),
    include_internal: bool = Query(False, description="Also print hidden non-fiscal/loyalty totals (Ctrl+F12 reveal)"),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    report = svc["report"].generate_daily_report(date)
    internal = svc["report"].generate_internal_report(date, date) if include_internal and _can_reveal_internal(svc, token_data) else None
    return svc["report_print"].print_sales_report(report, "DNEVNI IZVEŠTAJ", internal=internal)


@app.get("/api/reports/weekly")
def weekly_report(
    year: int = Query(...),
    week: int = Query(..., ge=1, le=53),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    return svc["report"].generate_weekly_report(year, week)


@app.post("/api/reports/weekly/print")
def print_weekly_report(
    year: int = Query(...),
    week: int = Query(..., ge=1, le=53),
    include_internal: bool = Query(False, description="Also print hidden non-fiscal/loyalty totals (Ctrl+F12 reveal)"),
    internal_start: Optional[str] = Query(None, description="Start date of this week, as computed client-side"),
    internal_end: Optional[str] = Query(None, description="End date of this week, as computed client-side"),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    report = svc["report"].generate_weekly_report(year, week)
    internal = None
    if include_internal and internal_start and internal_end and _can_reveal_internal(svc, token_data):
        internal = svc["report"].generate_internal_report(internal_start, internal_end)
    return svc["report_print"].print_sales_report(report, "NEDELJNI IZVEŠTAJ", internal=internal)


@app.get("/api/reports/monthly")
def monthly_report(
    year: int = Query(...),
    month: int = Query(..., ge=1, le=12),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    return svc["report"].generate_monthly_report(year, month)


@app.post("/api/reports/monthly/print")
def print_monthly_report(
    year: int = Query(...),
    month: int = Query(..., ge=1, le=12),
    include_internal: bool = Query(False, description="Also print hidden non-fiscal/loyalty totals (Ctrl+F12 reveal)"),
    internal_start: Optional[str] = Query(None, description="Start date of this month, as computed client-side"),
    internal_end: Optional[str] = Query(None, description="End date of this month, as computed client-side"),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    report = svc["report"].generate_monthly_report(year, month)
    internal = None
    if include_internal and internal_start and internal_end and _can_reveal_internal(svc, token_data):
        internal = svc["report"].generate_internal_report(internal_start, internal_end)
    return svc["report_print"].print_sales_report(report, "MESEČNI IZVEŠTAJ", internal=internal)


@app.get("/api/reports/period")
def period_report(
    start: str = Query(..., description="Date in YYYY-MM-DD format"),
    end: str = Query(..., description="Date in YYYY-MM-DD format"),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    return svc["report"].generate_custom_report(start, end)


@app.post("/api/reports/period/print")
def print_period_report(
    start: str = Query(..., description="Date in YYYY-MM-DD format"),
    end: str = Query(..., description="Date in YYYY-MM-DD format"),
    include_internal: bool = Query(False, description="Also print hidden non-fiscal/loyalty totals (Ctrl+F12 reveal)"),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    report = svc["report"].generate_custom_report(start, end)
    internal = svc["report"].generate_internal_report(start, end) if include_internal and _can_reveal_internal(svc, token_data) else None
    return svc["report_print"].print_sales_report(report, "IZVEŠTAJ ZA PERIOD", internal=internal)


@app.get("/api/reports/a4")
def a4_report(
    start: str = Query(..., description="Date in YYYY-MM-DD format"),
    end: str = Query(..., description="Date in YYYY-MM-DD format"),
    token_data: dict = Depends(require_admin),
):
    """Data for the A4 printout. The page itself is laid out and printed by
    the browser, so the print dialog opens on the device being used, not on
    the PC running this server."""
    svc = get_services()
    return {"store_name": store_settings.store_details(svc["settings"])["name"], **svc["report"].generate_a4_report(start, end)}


@app.get("/api/reports/wire-transfers")
def wire_transfer_summary(
    start: str = Query(..., description="Date in YYYY-MM-DD format"),
    end: str = Query(..., description="Date in YYYY-MM-DD format"),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    return svc["report"].get_wire_transfer_summary(start, end)


@app.get("/api/reports/order-adjustments")
def order_adjustments_report(
    start: str = Query(..., description="Date in YYYY-MM-DD format"),
    end: str = Query(..., description="Date in YYYY-MM-DD format"),
    token_data: dict = Depends(require_admin),
):
    """Admin-only: every table-order quantity reduction/removal in the
    period, with its typed reason - see TablePrintService.update_order_quantity/remove_order."""
    svc = get_services()
    return svc["order_adjustment"].get_between(start, end)


@app.get("/api/reports/kitchen")
def kitchen_report(
    start: str = Query(..., description="Date in YYYY-MM-DD format"),
    end: str = Query(..., description="Date in YYYY-MM-DD format"),
    token_data: dict = Depends(require_admin),
):
    """Admin-only: every item sent to the kitchen, and every storno, in the period."""
    rows = get_services()["kitchen_log"].get_between(start, end)
    return {
        "orders": [row for row in rows if row["kind"] == "order"],
        "stornos": [row for row in rows if row["kind"] == "storno"],
    }


@app.get("/api/reports/cashiers")
def cashier_summary(
    start: str = Query(..., description="Date in YYYY-MM-DD format"),
    end: str = Query(..., description="Date in YYYY-MM-DD format"),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    rows = svc["report"].get_cashier_summary(start, end)
    if token_data.get("role") == "admin":
        return {"is_admin": True, "rows": rows}
    # A cashier may see the grand total and their own row, never anyone
    # else's individual numbers.
    own = next((r for r in rows if r["cashier_id"] == token_data.get("user_id")), None)
    grand_total = {
        "transaction_count": sum(r["transaction_count"] for r in rows),
        "total_revenue": sum(r["total_revenue"] for r in rows),
    }
    return {"is_admin": False, "grand_total": grand_total, "own": own}


@app.get("/api/reports/top-sellers")
def top_sellers(
    days: int = Query(30, ge=1, le=365),
    limit: int = Query(20, ge=1, le=100),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    return svc["report_service"].top_sellers_report(days=days, limit=limit)


@app.post("/api/reports/top-sellers/print")
def print_top_sellers(
    days: int = Query(30, ge=1, le=365),
    limit: int = Query(20, ge=1, le=100),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    items = svc["report_service"].top_sellers_report(days=days, limit=limit)
    return svc["report_print"].print_top_sellers(items, days=days)


@app.get("/api/reports/cash-reconciliation")
def cash_reconciliation(
    date: str = Query(..., description="Date in YYYY-MM-DD format"),
    actual_cash: float = Query(0.0, description="Actual cash counted in drawer"),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    result = svc["report"].generate_cash_reconciliation(date, actual_cash)
    daily = svc["report"].generate_daily_report(date)
    result["sales_count"] = daily.get("summary", {}).get("total_transactions", 0)
    result["refunds_cash"] = daily.get("summary", {}).get("total_refunds", 0)
    return result


@app.get("/api/reports/internal")
def internal_report(
    start: str = Query(..., description="Start date YYYY-MM-DD"),
    end: str = Query(..., description="End date YYYY-MM-DD"),
    token_data: dict = Depends(verify_token),
):
    """Non-fiscal table settlements + per-sponsor consumption - the hidden
    totals revealed by Ctrl+F12 on the Reports page. An admin can always see
    this; a cashier can too only when reports_internal_reveal_permission
    allows it (Podešavanja > Dozvole) - same posture as
    payment_type_edit_permission etc."""
    svc = get_services()
    if not _can_reveal_internal(svc, token_data):
        raise HTTPException(status_code=403, detail="Admin access required")
    return svc["report"].generate_internal_report(start, end)


# ============================================================
# Customers
# ============================================================

@app.get("/api/customers")
def list_customers(
    q: str = Query("", description="Search term"),
    include_loyalty: bool = Query(False, description="Include 'Lojaliti' buyers (admin list reveal)"),
    loyalty_only: bool = Query(False, description="Only 'Lojaliti' buyers (hidden loyalty-buyer pickers)"),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    # Loyalty/sponsor buyers stay available without the B2B add-on - only
    # the regular company-customer CRM is gated.
    if not loyalty_only and not svc["license"].has_feature("b2b"):
        raise HTTPException(status_code=403, detail="Dodatak \"b2b\" nije aktivan za ovu licencu")
    if q:
        return svc["customer"].search(q, include_loyalty=include_loyalty, loyalty_only=loyalty_only)
    return svc["customer"].get_all(include_loyalty=include_loyalty, loyalty_only=loyalty_only)


@app.post("/api/customers", status_code=201)
def create_customer(
    body: CustomerCreate,
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    if not body.is_loyalty_buyer and not svc["license"].has_feature("b2b"):
        raise HTTPException(status_code=403, detail="Dodatak \"b2b\" nije aktivan za ovu licencu")
    _validate_customer_required_fields(body)
    try:
        cid = svc["customer"].create(
            name=body.name,
            company_name=body.company_name,
            pib=body.pib,
            mb=body.mb,
            jmbg=body.jmbg,
            jbkjs=body.jbkjs,
            address=body.address,
            city=body.city,
            postal_code=body.postal_code,
            phone=body.phone,
            email=body.email,
            is_company=body.is_company,
            notes=body.notes,
            is_budget_user=body.is_budget_user,
            is_loyalty_buyer=body.is_loyalty_buyer,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return svc["customer"].get_by_id(cid)


@app.put("/api/customers/{customer_id}")
def update_customer(
    customer_id: int,
    body: CustomerUpdate,
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    if not svc["customer"].get_by_id(customer_id):
        raise HTTPException(status_code=404, detail="Customer not found")
    if not body.is_loyalty_buyer and not svc["license"].has_feature("b2b"):
        raise HTTPException(status_code=403, detail="Dodatak \"b2b\" nije aktivan za ovu licencu")
    _validate_customer_required_fields(body)
    svc["customer"].update(
        customer_id=customer_id,
        name=body.name,
        company_name=body.company_name,
        pib=body.pib,
        mb=body.mb,
        jmbg=body.jmbg,
        jbkjs=body.jbkjs,
        address=body.address,
        city=body.city,
        postal_code=body.postal_code,
        phone=body.phone,
        email=body.email,
        is_company=body.is_company,
        notes=body.notes,
        is_budget_user=body.is_budget_user,
        is_loyalty_buyer=body.is_loyalty_buyer,
    )
    return svc["customer"].get_by_id(customer_id)


@app.delete("/api/customers/{customer_id}", status_code=204)
def delete_customer(
    customer_id: int,
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    existing = svc["customer"].get_by_id(customer_id)
    if not existing:
        raise HTTPException(status_code=404, detail="Customer not found")
    if not existing.get("is_loyalty_buyer") and not svc["license"].has_feature("b2b"):
        raise HTTPException(status_code=403, detail="Dodatak \"b2b\" nije aktivan za ovu licencu")
    svc["customer"].delete(customer_id)


@app.get("/api/customers/{customer_id}/unpaid-wire-transfers")
def get_customer_unpaid_wire_transfers(
    customer_id: int,
    token_data: dict = Depends(verify_token),
):
    """Sales this customer paid (or is still owing) by wire transfer, awaiting bank confirmation."""
    svc = get_services()
    if not svc["customer"].get_by_id(customer_id):
        raise HTTPException(status_code=404, detail="Customer not found")
    return svc["unified_sales"].get_unpaid_wire_transfers(customer_id)


def _build_partner_ledger(svc, customer: Optional[dict], supplier: Optional[dict],
                           start: Optional[str], end: Optional[str]) -> dict:
    """Kartica kupca/dobavljaca as an actual Duguje/Potrazuje/Saldo running
    ledger (the format the business already uses on paper), not a purchases
    list. Duguje is what the partner owes the store (their purchases from
    us); Potrazuje is what the store owes the partner (invoices received
    from them as a supplier). Pass whichever of customer/supplier apply -
    when the same PIB is both, passing both merges their entries into one
    chronological ledger with one running saldo, so opening the partner's
    card from either the Kupci or Dobavljaci page shows the same unified
    picture instead of two disconnected balances.

    Only wire-transfer sales create Duguje rows - a cash/card sale is
    settled in full the moment it's rung up, so it never belongs on a debt
    ledger at all (same reasoning "Istorija" already uses for what counts as
    unpaid). Every supplier invoice is a Potrazuje row (debt the store owes)
    until a logged supplier_payments row pays it down (Duguje) - there is no
    per-invoice "paid" flag, every invoice is debt by convention (see
    SupplierPaymentRepository)."""
    entries = []
    carried = 0.0

    if customer:
        carried += customer.get("opening_balance") or 0
        for row in svc["unified_sales"].get_sales_with_items_by_customer(customer["id"]):
            sale = row["sale"]
            if sale["payment_type"] != "wire_transfer":
                continue
            entries.append({
                "date": sale["created_at"][:10],
                "ref": f"Racun #{sale['id']}",
                "kind": "sale",
                "items": row["items"],
                "duguje": sale["total_amount"],
                "potrazuje": 0.0,
            })
            # sales.paid_at is only ever set by History's "mark paid" button
            # settled directly without going through Kartica kupca payments -
            # CustomerPaymentRepository's own FIFO settlement never touches
            # it, so there's no double-counting between the two sources.
            if sale.get("paid") and sale.get("paid_at"):
                entries.append({
                    "date": sale["paid_at"][:10],
                    "ref": f"Racun #{sale['id']}",
                    "kind": "settled",
                    "items": [],
                    "duguje": 0.0,
                    "potrazuje": sale["total_amount"],
                })
        for p in svc["customer_payment"].get_all(customer["id"]):
            entries.append({
                "date": p["payment_date"],
                "ref": f"Uplata #{p['id']}",
                "kind": "payment",
                "payment_id": p["id"],
                "partner_id": customer["id"],
                "notes": p.get("notes") or "",
                "items": [],
                "duguje": 0.0,
                "potrazuje": p["amount"],
            })

        # Lojaliti (sponsor) sales - goods given away now, debt collected
        # later. sponsor_buyer_id-linked, never customer_id-linked (see
        # sell_items), so these need their own fetch rather than falling
        # out of the wire-transfer loop above.
        for row in svc["unified_sales"].get_sales_with_items_by_sponsor_buyer(customer["id"]):
            sale = row["sale"]
            entries.append({
                "date": sale["created_at"][:10],
                "ref": f"Lojaliti #{sale['id']}",
                "kind": "sponsor_sale",
                "items": row["items"],
                "duguje": sale["total_amount"],
                "potrazuje": 0.0,
            })
        for adj in svc["refund_repo"].get_sponsor_adjustments_for_buyer(customer["id"]):
            entries.append({
                "date": adj["created_at"][:10],
                "ref": f"Prodaja #{adj['original_sale_id']}",
                "kind": adj["reason"],  # 'sponsor_return' or 'sponsor_settle'
                "notes": f"{adj['quantity']}x {adj['item']}",
                "items": [],
                "duguje": 0.0,
                "potrazuje": adj["refund_amount"],
            })

    if supplier:
        carried -= supplier.get("opening_balance") or 0
        for inv in svc["invoice"].get_invoices_for_supplier(supplier["name"]):
            header = inv["header"]
            entries.append({
                "date": serbian_date_to_iso(header["date"]),
                "ref": header["invoice"],
                "kind": "invoice",
                "items": inv["items"],
                "duguje": 0.0,
                "potrazuje": inv["total"],
            })
        for p in svc["supplier_payment"].get_all(supplier["id"]):
            entries.append({
                "date": p["payment_date"],
                "ref": f"Uplata #{p['id']}",
                "kind": "supplier_payment",
                "payment_id": p["id"],
                "partner_id": supplier["id"],
                "notes": p.get("notes") or "",
                "items": [],
                "duguje": p["amount"],
                "potrazuje": 0.0,
            })

    entries.sort(key=lambda e: (e["date"], e["ref"]))

    # Carried-forward balance from before the oldest row still in the DB -
    # normally 0, non-zero only after db_maintenance.py's year rollover
    # wrote it and deleted the detail rows it was computed from. Added to
    # (not replacing) the dynamic sum, since a `start` filter can still fall
    # after the rollover but before all remaining history.
    opening_balance = carried + sum(e["duguje"] - e["potrazuje"] for e in entries if start and e["date"] < start)

    period_entries = [e for e in entries if (not start or e["date"] >= start) and (not end or e["date"] <= end)]
    running = opening_balance
    rows = []
    for e in period_entries:
        running += e["duguje"] - e["potrazuje"]
        rows.append({**e, "saldo": running})

    total_duguje = sum(e["duguje"] for e in period_entries)
    total_potrazuje = sum(e["potrazuje"] for e in period_entries)

    return {
        "opening_balance": opening_balance,
        "rows": rows,
        "total_duguje": total_duguje,
        "total_potrazuje": total_potrazuje,
        "closing_balance": opening_balance + total_duguje - total_potrazuje,
    }


@app.get("/api/customers/{customer_id}/card")
def get_customer_card(
    customer_id: int,
    start: str = Query("", description="YYYY-MM-DD, inclusive"),
    end: str = Query("", description="YYYY-MM-DD, inclusive"),
    token_data: dict = Depends(verify_token),
):
    """Kartica kupca: the Duguje/Potrazuje/Saldo ledger for the given period
    (or lifetime, with no start/end). If this customer's PIB also matches a
    supplier, that supplier's invoices/payments merge into the same ledger -
    see _build_partner_ledger."""
    svc = get_services()
    customer = svc["customer"].get_by_id(customer_id)
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found")
    if not svc["license"].has_feature("b2b"):
        raise HTTPException(status_code=403, detail="Dodatak \"b2b\" nije aktivan za ovu licencu")

    matched_suppliers = svc["supplier"].get_by_pib(customer.get("pib") or "")
    supplier = matched_suppliers[0] if matched_suppliers else None
    ledger = _build_partner_ledger(svc, customer, supplier, start or None, end or None)

    return {
        "customer": customer,
        "opening_balance": ledger["opening_balance"],
        "rows": ledger["rows"],
        "total_duguje": ledger["total_duguje"],
        "total_potrazuje": ledger["total_potrazuje"],
        "closing_balance": ledger["closing_balance"],
    }


@app.post("/api/customers/{customer_id}/payments", status_code=201)
def create_customer_payment(
    customer_id: int,
    body: CustomerPaymentCreate,
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    if not svc["customer"].get_by_id(customer_id):
        raise HTTPException(status_code=404, detail="Customer not found")
    if not svc["license"].has_feature("b2b"):
        raise HTTPException(status_code=403, detail="Dodatak \"b2b\" nije aktivan za ovu licencu")
    if body.amount <= 0:
        raise HTTPException(status_code=400, detail="Iznos mora biti veci od nule")
    payment_id = svc["customer_payment"].create(
        customer_id=customer_id,
        amount=body.amount,
        payment_date=body.payment_date,
        notes=body.notes,
        created_by=token_data.get("user_id"),
    )
    return {"success": True, "id": payment_id}


@app.delete("/api/customers/{customer_id}/payments/{payment_id}", status_code=204)
def delete_customer_payment(
    customer_id: int,
    payment_id: int,
    token_data: dict = Depends(require_admin),
    _feat: dict = Depends(require_feature("b2b")),
):
    """Admin-only correction: undo a payment logged by mistake."""
    if not get_services()["customer_payment"].delete(customer_id, payment_id):
        raise HTTPException(status_code=404, detail="Uplata nije pronadjena")


@app.get("/api/customers/{customer_id}/sponsor-purchases")
def get_sponsor_purchases(
    customer_id: int,
    token_data: dict = Depends(verify_token),
):
    """What a loyalty buyer can still return or settle, per item of each of
    their sponsor sales - feeds the Kartica kupca card's per-line Vrati/
    Namiri actions."""
    svc = get_services()
    customer = svc["customer"].get_by_id(customer_id)
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found")
    if not svc["license"].has_feature("b2b"):
        raise HTTPException(status_code=403, detail="Dodatak \"b2b\" nije aktivan za ovu licencu")

    purchases = []
    for row in svc["unified_sales"].get_sales_with_items_by_sponsor_buyer(customer_id):
        sale = row["sale"]
        already_adjusted = svc["refund_repo"].get_refunded_quantities_for_sale(sale["id"])
        for item in row["items"]:
            remaining = item["quantity"] - already_adjusted.get(item["item"], 0.0)
            purchases.append({
                "sale_id": sale["id"],
                "date": sale["created_at"][:10],
                "item": item["item"],
                "quantity": item["quantity"],
                "remaining": remaining,
            })
    return purchases


@app.post("/api/customers/{customer_id}/sponsor-adjustments", status_code=201)
def create_sponsor_adjustment(
    customer_id: int,
    body: SponsorAdjustmentCreate,
    token_data: dict = Depends(verify_token),
):
    """Partial return (no money ever changed hands) or fiscal-settlement
    restock (goods go back in stock so they can be properly re-sold and
    fiscally paid for) against one of this loyalty buyer's sponsor sales -
    see RefundService.process_sponsor_adjustment."""
    svc = get_services()
    if not svc["customer"].get_by_id(customer_id):
        raise HTTPException(status_code=404, detail="Customer not found")
    if not svc["license"].has_feature("b2b"):
        raise HTTPException(status_code=403, detail="Dodatak \"b2b\" nije aktivan za ovu licencu")

    success, message = svc["refund"].process_sponsor_adjustment(
        sale_id=body.sale_id,
        item_name=body.item_name,
        quantity=body.quantity,
        kind=body.kind,
        user_id=token_data.get("user_id"),
    )
    if not success:
        raise HTTPException(status_code=400, detail=message)
    return {"success": True, "message": message}


@app.get("/api/customers/{customer_id}/card/pdf")
def get_customer_card_pdf(
    customer_id: int,
    start: str = Query("", description="YYYY-MM-DD, inclusive"),
    end: str = Query("", description="YYYY-MM-DD, inclusive"),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    customer = svc["customer"].get_by_id(customer_id)
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found")
    if not svc["license"].has_feature("b2b"):
        raise HTTPException(status_code=403, detail="Dodatak \"b2b\" nije aktivan za ovu licencu")

    matched_suppliers = svc["supplier"].get_by_pib(customer.get("pib") or "")
    supplier = matched_suppliers[0] if matched_suppliers else None
    ledger = _build_partner_ledger(svc, customer, supplier, start or None, end or None)
    pdf_bytes = generate_customer_card(customer, ledger, start or None, end or None, store=store_settings.store_details(svc["settings"]))
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="kartica_kupca_{customer_id}.pdf"'},
    )


# ============================================================
# Suppliers
# ============================================================

@app.get("/api/suppliers")
def list_suppliers(
    q: str = Query("", description="Search term"),
    token_data: dict = Depends(verify_token),
    _feat: dict = Depends(require_feature("quantities")),
):
    svc = get_services()
    if q:
        return svc["supplier"].search(q)
    return svc["supplier"].get_all()


@app.post("/api/suppliers", status_code=201)
def create_supplier(
    body: SupplierCreate,
    token_data: dict = Depends(verify_token),
    _feat: dict = Depends(require_feature("quantities")),
):
    svc = get_services()
    _validate_supplier_required_fields(body)
    try:
        sid = svc["supplier"].create(
            name=body.name,
            company_name=body.company_name,
            pib=body.pib,
            mb=body.mb,
            address=body.address,
            city=body.city,
            postal_code=body.postal_code,
            phone=body.phone,
            email=body.email,
            notes=body.notes,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return svc["supplier"].get_by_id(sid)


@app.put("/api/suppliers/{supplier_id}")
def update_supplier(
    supplier_id: int,
    body: SupplierUpdate,
    token_data: dict = Depends(verify_token),
    _feat: dict = Depends(require_feature("quantities")),
):
    svc = get_services()
    if not svc["supplier"].get_by_id(supplier_id):
        raise HTTPException(status_code=404, detail="Supplier not found")
    _validate_supplier_required_fields(body)
    svc["supplier"].update(
        supplier_id,
        name=body.name,
        company_name=body.company_name,
        pib=body.pib,
        mb=body.mb,
        address=body.address,
        city=body.city,
        postal_code=body.postal_code,
        phone=body.phone,
        email=body.email,
        notes=body.notes,
    )
    return svc["supplier"].get_by_id(supplier_id)


@app.delete("/api/suppliers/{supplier_id}", status_code=204)
def delete_supplier(
    supplier_id: int,
    token_data: dict = Depends(verify_token),
    _feat: dict = Depends(require_feature("quantities")),
):
    svc = get_services()
    if not svc["supplier"].get_by_id(supplier_id):
        raise HTTPException(status_code=404, detail="Supplier not found")
    svc["supplier"].delete(supplier_id)


@app.get("/api/suppliers/{supplier_id}/card")
def get_supplier_card(
    supplier_id: int,
    start: str = Query("", description="YYYY-MM-DD, inclusive"),
    end: str = Query("", description="YYYY-MM-DD, inclusive"),
    token_data: dict = Depends(verify_token),
    _feat: dict = Depends(require_feature("quantities")),
):
    """Kartica dobavljaca: the Duguje/Potrazuje/Saldo ledger for the given
    period (or lifetime, with no start/end). If this supplier's PIB also
    matches a customer, that customer's sales/payments merge into the same
    ledger - see _build_partner_ledger."""
    svc = get_services()
    supplier = svc["supplier"].get_by_id(supplier_id)
    if not supplier:
        raise HTTPException(status_code=404, detail="Supplier not found")

    matched_customers = svc["customer"].get_by_pib(supplier.get("pib") or "")
    customer = matched_customers[0] if matched_customers else None
    ledger = _build_partner_ledger(svc, customer, supplier, start or None, end or None)

    return {
        "supplier": supplier,
        "opening_balance": ledger["opening_balance"],
        "rows": ledger["rows"],
        "total_duguje": ledger["total_duguje"],
        "total_potrazuje": ledger["total_potrazuje"],
        "closing_balance": ledger["closing_balance"],
    }


@app.post("/api/suppliers/{supplier_id}/payments", status_code=201)
def create_supplier_payment(
    supplier_id: int,
    body: SupplierPaymentCreate,
    token_data: dict = Depends(verify_token),
    _feat: dict = Depends(require_feature("quantities")),
):
    svc = get_services()
    if not svc["supplier"].get_by_id(supplier_id):
        raise HTTPException(status_code=404, detail="Supplier not found")
    if body.amount <= 0:
        raise HTTPException(status_code=400, detail="Iznos mora biti veci od nule")
    payment_id = svc["supplier_payment"].create(
        supplier_id=supplier_id,
        amount=body.amount,
        payment_date=body.payment_date,
        notes=body.notes,
        created_by=token_data.get("user_id"),
    )
    return {"success": True, "id": payment_id}


@app.delete("/api/suppliers/{supplier_id}/payments/{payment_id}", status_code=204)
def delete_supplier_payment(
    supplier_id: int,
    payment_id: int,
    token_data: dict = Depends(require_admin),
    _feat: dict = Depends(require_feature("quantities")),
):
    """Admin-only correction: undo a payment logged by mistake."""
    if not get_services()["supplier_payment"].delete(supplier_id, payment_id):
        raise HTTPException(status_code=404, detail="Uplata nije pronadjena")


@app.get("/api/suppliers/{supplier_id}/card/pdf")
def get_supplier_card_pdf(
    supplier_id: int,
    start: str = Query("", description="YYYY-MM-DD, inclusive"),
    end: str = Query("", description="YYYY-MM-DD, inclusive"),
    token_data: dict = Depends(verify_token),
    _feat: dict = Depends(require_feature("quantities")),
):
    svc = get_services()
    supplier = svc["supplier"].get_by_id(supplier_id)
    if not supplier:
        raise HTTPException(status_code=404, detail="Supplier not found")

    matched_customers = svc["customer"].get_by_pib(supplier.get("pib") or "")
    customer = matched_customers[0] if matched_customers else None
    ledger = _build_partner_ledger(svc, customer, supplier, start or None, end or None)
    pdf_bytes = generate_supplier_card(supplier, ledger, start or None, end or None, store=store_settings.store_details(svc["settings"]))
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="kartica_dobavljaca_{supplier_id}.pdf"'},
    )


# ============================================================
# Partner balances (Kartica kupaca / dobavljaca)
# ============================================================

def _partner_balances(svc, kind: PartnerKind, include_loyalty: bool) -> dict:
    """Every partner's lifetime balance, sorted by debt. Each half of the
    list needs the same add-on as its own page."""
    needed = {"customers": ("b2b",), "suppliers": ("quantities",), "all": ("b2b", "quantities")}[kind]
    for feature in needed:
        if not svc["license"].has_feature(feature):
            raise HTTPException(status_code=403, detail=f"Dodatak \"{feature}\" nije aktivan za ovu licencu")
    return build_partner_balances(
        kind,
        svc["customer"].get_all(include_loyalty=include_loyalty),
        svc["supplier"].get_all(),
        lambda customer, supplier: _build_partner_ledger(svc, customer, supplier, None, None),
    )


@app.get("/api/partner-balances")
def get_partner_balances(
    kind: PartnerKind = Query("all"),
    include_loyalty: bool = Query(False),
    token_data: dict = Depends(require_admin),
):
    return _partner_balances(get_services(), kind, include_loyalty)


@app.get("/api/partner-balances/pdf")
def get_partner_balances_pdf(
    kind: PartnerKind = Query("all"),
    include_loyalty: bool = Query(False),
    token_data: dict = Depends(require_admin),
):
    svc = get_services()
    pdf_bytes = generate_partner_balances(
        kind, _partner_balances(svc, kind, include_loyalty), store=store_settings.store_details(svc["settings"]),
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="kartica_{kind}.pdf"'},
    )


# ============================================================
# Refunds
# ============================================================

@app.get("/api/sales/{sale_id}/refundable")
def get_refundable_quantities(sale_id: int, token_data: dict = Depends(verify_token)):
    """Return per-item refundable quantities for a sale (sold - already refunded)."""
    svc = get_services()
    sale_data = svc["unified_sales"].get_sale_with_items(sale_id)
    if not sale_data:
        raise HTTPException(status_code=404, detail="Sale not found")
    already_refunded = svc["refund_repo"].get_refunded_quantities_for_sale(sale_id)
    items = []
    for item in sale_data["items"]:
        name = item["item"]
        sold_qty = item["quantity"]
        refunded_qty = already_refunded.get(name, 0.0)
        items.append({
            "item_name": name,
            "sold_quantity": sold_qty,
            "refunded_quantity": refunded_qty,
            "refundable_quantity": max(0.0, sold_qty - refunded_qty),
            "item_price": item["item_price"],
        })
    return {"sale_id": sale_id, "items": items}


@app.post("/api/refunds", status_code=201)
def process_refund(
    req: RefundRequest,
    token_data: dict = Depends(verify_token),
):
    if not req.whole_receipt and not req.item_name:
        raise HTTPException(status_code=400, detail="item_name je obavezan za delimičan povraćaj")
    svc = get_services()
    success, message = svc["refund"].process_refund(
        sale_id=req.sale_id,
        item_name=req.item_name,
        quantity=req.quantity,
        refund_method=req.refund_method,
        reason_code=req.reason_code,
        user_id=token_data.get("user_id"),
        whole_receipt=req.whole_receipt,
    )
    if not success:
        raise HTTPException(status_code=400, detail=message)
    return {"success": True, "message": message}


@app.get("/api/refunds")
def list_refunds(
    date: Optional[str] = Query(None, description="Filter by date YYYY-MM-DD"),
    limit: int = Query(100, ge=1, le=1000),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    if date:
        return svc["refund_repo"].get_refunds_by_date(date)
    return svc["refund_repo"].get_recent_refunds(limit)


# ============================================================
# Invoices
# ============================================================

@app.get("/api/invoices")
def list_invoices(
    token_data: dict = Depends(verify_token),
    _feat: dict = Depends(require_feature("quantities")),
):
    svc = get_services()
    return svc["pos"].get_all_invoices()


@app.post("/api/invoices", status_code=201)
def create_invoice(
    req: CreateInvoice,
    token_data: dict = Depends(verify_token),
    _feat: dict = Depends(require_feature("quantities")),
):
    _validate_invoice_required_fields(req)
    svc = get_services()
    items = [
        InvoiceItem(
            item_name=i.item_name,
            price=i.price,
            quantity=i.quantity,
            barcode=i.barcode,
            vat_rate=i.vat_rate,
            purchase_price=i.purchase_price,
        )
        for i in req.items
    ]
    success, message, invoice_id = svc["pos"].create_invoice_from_items(
        req.invoice_number, items, req.supplier, req.date, req.due_date, user_id=token_data.get("user_id"),
    )
    if not success:
        raise HTTPException(status_code=400, detail=message)
    return {"success": True, "message": message, "invoice_id": invoice_id}


@app.get("/api/invoices/{invoice_id}")
def get_invoice(
    invoice_id: int,
    token_data: dict = Depends(verify_token),
    _feat: dict = Depends(require_feature("quantities")),
):
    svc = get_services()
    invoice = svc["invoice"].get_invoice_details(invoice_id)
    if not invoice:
        raise HTTPException(status_code=404, detail="Invoice not found")
    return invoice


def _change_invoice(change):
    """Runs one InvoiceChangeService call, turning its errors into responses."""
    try:
        return change(get_services()["invoice_changes"])
    except InvoiceNotFoundError:
        raise HTTPException(status_code=404, detail="Faktura ne postoji")
    except InvoiceConflictError as e:
        raise HTTPException(status_code=409, detail=str(e))


@app.put("/api/invoices/{invoice_id}")
def update_invoice(
    invoice_id: int,
    req: UpdateInvoice,
    token_data: dict = Depends(require_admin),
    _feat: dict = Depends(require_feature("quantities")),
):
    """Admin-only: correct a received invoice; stock follows the difference."""
    _validate_invoice_required_fields(req)
    if not req.items or any(not i.item_name.strip() for i in req.items):
        raise HTTPException(status_code=400, detail="Svaka stavka mora imati naziv, a faktura bar jednu stavku")
    header = InvoiceHeader(req.invoice_number.strip(), req.supplier.strip(), req.date, req.due_date)
    lines = [InvoiceLine(**i.dict()) for i in req.items]
    kept = _change_invoice(lambda s: s.update(invoice_id, header, lines, token_data.get("user_id")))
    return {"success": True, "price_not_applied": kept}


@app.get("/api/invoices/{invoice_id}/delete-preview")
def preview_delete_invoice(
    invoice_id: int,
    token_data: dict = Depends(require_admin),
    _feat: dict = Depends(require_feature("quantities")),
):
    """Stock and price of each item before and after deleting this invoice."""
    return _change_invoice(lambda s: s.preview_delete(invoice_id))


@app.delete("/api/invoices/{invoice_id}")
def delete_invoice(
    invoice_id: int,
    token_data: dict = Depends(require_admin),
    _feat: dict = Depends(require_feature("quantities")),
):
    """Admin-only: delete a received invoice and take its goods off stock."""
    return _change_invoice(lambda s: s.delete(invoice_id, token_data.get("user_id")))


@app.get("/api/invoices/{invoice_id}/pdf")
def get_invoice_kalkulacija_pdf(
    invoice_id: int,
    token_data: dict = Depends(verify_token),
    _feat: dict = Depends(require_feature("quantities")),
):
    """The printable A4 "Kalkulacija cena" document for a receiving - the
    purchase-side breakdown (Nabavna/Prodajna vrednost, PDV) per article."""
    svc = get_services()
    invoice = svc["invoice"].get_invoice_details(invoice_id)
    if not invoice:
        raise HTTPException(status_code=404, detail="Invoice not found")
    pdf_bytes = generate_kalkulacija(invoice["header"], invoice["items"], store_settings.store_details(svc["settings"]))
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="kalkulacija_{invoice_id}.pdf"'},
    )


# ============================================================
# Users (admin only)
# ============================================================

_PIN_RE = re.compile(r'^\d{1,8}$')


def _validate_pin(pin: Optional[str], role: str) -> None:
    """Raises if the given pin can't be set for an account with this role.
    An empty/None pin is always fine - it means "leave unset"/"clear"."""
    if not pin:
        return
    if role == "admin":
        raise HTTPException(status_code=400, detail="Administratorski nalozi ne mogu imati PIN")
    if not _PIN_RE.match(pin):
        raise HTTPException(status_code=400, detail="PIN mora imati 1-8 cifara")


@app.get("/api/users")
def list_users(token_data: dict = Depends(require_admin)):
    svc = get_services()
    users = svc["user"].get_all_users()
    result = []
    for u in users:
        row = {k: v for k, v in u.items() if k not in ("password_hash", "pin_hash")}
        row["has_pin"] = bool(u.get("pin_hash"))
        result.append(row)
    return result


@app.post("/api/users", status_code=201)
def create_user(
    req: CreateUser,
    token_data: dict = Depends(require_admin),
):
    svc = get_services()
    _validate_pin(req.pin, req.role)
    # No exception for a first/only cashier - a license without multi_cashier
    # is a genuinely single-user (admin-only) install; see kiosk_login above.
    if req.role != "admin" and not svc["license"].has_feature("multi_cashier"):
        raise HTTPException(status_code=403, detail="Dodatak \"multi_cashier\" nije aktivan za ovu licencu")
    try:
        user_id = svc["user_repo"].create_user(
            username=svc["user"].check_username(req.username),
            password=req.password,
            full_name=req.full_name,
            role=req.role,
        )
        if req.pin:
            svc["user_repo"].set_pin(user_id, req.pin)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return {"success": True, "user_id": user_id}


@app.put("/api/users/{user_id}")
def update_user(
    user_id: int,
    req: UpdateUser,
    token_data: dict = Depends(require_admin),
):
    svc = get_services()
    repo = svc["user_repo"]
    all_users = repo.get_all_users()
    user = next((u for u in all_users if u["id"] == user_id), None)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    effective_role = req.role if req.role is not None else user["role"]
    _validate_pin(req.pin, effective_role)

    # First, so that a refused username leaves everything else unchanged too.
    if req.username is not None and req.username != user["username"]:
        try:
            repo.update_username(user_id, svc["user"].check_username(req.username, user_id))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    if req.password is not None:
        repo.update_password(user_id, req.password)

    if req.is_active is not None:
        repo.de_activate_user(user_id, 1 if req.is_active else 0)

    if req.full_name is not None or req.role is not None:
        repo.update_user_info(
            user_id=user_id,
            full_name=req.full_name if req.full_name is not None else user["full_name"],
            role=req.role     if req.role     is not None else user["role"],
        )

    if req.pin is not None:
        repo.set_pin(user_id, req.pin)

    return {"success": True}


@app.delete("/api/users/{user_id}")
def delete_user(
    user_id: int,
    token_data: dict = Depends(require_admin),
):
    if user_id == token_data.get("user_id"):
        raise HTTPException(status_code=400, detail="Cannot delete your own account")
    svc = get_services()
    success, message = svc["user"].delete_user(user_id)
    if not success:
        raise HTTPException(status_code=400, detail=message)
    return {"success": True, "message": message}


# ============================================================
# Settings
# ============================================================

@app.get("/api/settings")
def get_settings(token_data: dict = Depends(verify_token)):
    svc = get_services()
    # Which product this store bought (shop vs. restaurant) is decided by the
    # license, not locally - otherwise anyone could unlock restaurant mode
    # for free by editing config.py themselves. config.py's own store_type
    # is only the fallback for before this ever checks in (new install,
    # DEMO, offline) or an old schema/RPC that doesn't return one yet.
    license_store_type = svc["license"].get_status().get("store_type")
    result = {
        "store_type": license_store_type if license_store_type in ("shop", "restaurant")
        else STORE_CONFIG.get("store_type", "shop"),
        **store_settings.store_details(svc["settings"]),
    }
    # The PIN itself is never returned (it's a device credential) - only
    # whether one has been saved, so the admin UI can show its state.
    result["pin_configured"] = bool(svc["settings"].get("store_pin"))
    printers = store_settings.printer_config(svc["settings"])
    result["fiscal_device_ip"] = svc["settings"].get("store_fiscal_device_ip") or ""
    result["fiscal_printer_width"] = svc["settings"].get_int("store_fiscal_printer_width", 40)
    result["printer_mode"] = store_settings.printer_mode(svc["settings"])
    result["bill_printer"] = store_settings.bill_printer(svc["settings"])
    for name, printer in printers.items():
        for field in ("ip", "connection", "usb_path", "width"):
            result[f"printer_{name}_{field}"] = printer[field]
    result["drink_tickets"] = store_settings.drink_tickets_enabled(svc["settings"])
    result["touch_screen_mode"] = store_settings.get_flag(svc["settings"], "touch_screen_mode")
    result["use_categories"] = store_settings.get_flag(svc["settings"], "use_categories")
    result["on_screen_keyboard"] = store_settings.on_screen_keyboard(svc["settings"])
    result["allow_negative_stock"] = store_settings.get_flag(svc["settings"], "allow_negative_stock")
    result["auto_logout_seconds"] = svc["settings"].get_int("store_auto_logout_seconds", DEFAULT_AUTO_LOGOUT_SECONDS)
    return result


@app.put("/api/settings")
def update_settings(
    req: StoreSettingsUpdate,
    token_data: dict = Depends(require_admin),
):
    global _services
    svc = get_services()
    fields = {k: v for k, v in req.dict().items() if v is not None}
    # Blank/omitted PIN means "leave it unchanged" (like a password field) -
    # it's never echoed back by GET /api/settings, so the form always starts
    # blank regardless of whether one is already saved.
    pin = fields.pop("pin", None)
    for key, value in fields.items():
        if isinstance(value, bool):
            value = "1" if value else "0"
        svc["settings"].set(f"store_{key}", value)
    if pin:
        pin = pin.strip()
        if not re.fullmatch(r"\d{4}", pin):
            raise HTTPException(
                status_code=400,
                detail="PIN fiskalnog uređaja mora sadržati tačno 4 cifre (0-9).",
            )
        svc["settings"].set("store_pin", pin)

    # fiscal_device/printer/license_service are built once from these very
    # settings (see get_services) and cached for the process's lifetime -
    # without this they'd keep using the old PIN/PFR/IP/printer_mode until
    # the next restart, even though the new values are already saved.
    _services = None
    return {"success": True}


@app.post("/api/settings/fiscal-device/test-connection")
def test_fiscal_device_connection(
    req: FiscalConnectionTestRequest,
    token_data: dict = Depends(require_admin),
):
    """Tests the typed-but-not-necessarily-saved IP/PIN directly against the
    device, without touching the live FiscalDeviceService singleton (a
    throwaway client, so a wrong IP/PIN here never affects real checkouts).
    GET /status first (is the device even reachable at this IP), then only
    if that succeeds, POST /pin (is this PIN actually correct for the
    inserted card) - matches the manual's own sequence."""
    ip = (req.ip or "").strip()
    if not ip:
        raise HTTPException(status_code=400, detail="Unesite IP adresu uređaja.")

    pin = (req.pin or "").strip()
    if not pin:
        svc = get_services()
        pin = svc["settings"].get("store_pin") or ""
    if not re.fullmatch(r"\d{4}", pin):
        raise HTTPException(
            status_code=400,
            detail="PIN mora sadržati tačno 4 cifre (0-9), ili ostavite prazno da se koristi već sačuvani PIN.",
        )

    client = FiscalDeviceClient(f"http://{ip}:8086", timeout=5.0)
    try:
        status = client.get_status()
    except FiscalDeviceError as exc:
        return {"reachable": False, "pin_ok": False, "message": str(exc)}

    try:
        pin_code = client.verify_pin(pin)
    except FiscalDeviceError as exc:
        return {"reachable": True, "pin_ok": False, "message": f"Greška pri proveri PIN-a: {exc}"}

    return {
        "reachable": True,
        "pin_ok": pin_code == "0100",
        "message": describe_status_code(pin_code),
        "device": {
            "make": status.get("make"),
            "model": status.get("model"),
            "deviceSerialNumber": status.get("deviceSerialNumber"),
        },
    }


@app.get("/api/settings/theme")
def get_theme(token_data: dict = Depends(verify_token)):
    svc = get_services()
    user_id = token_data.get("user_id")
    theme_id = (
        svc["settings"].get(f"user_theme_{user_id}")
        or svc["settings"].get("theme_default")
        or "olive-garden-feast"
    )
    return {"theme_id": theme_id}


@app.put("/api/settings/theme")
def set_theme(
    req: ThemePreference,
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    svc["settings"].set(f"user_theme_{token_data.get('user_id')}", req.theme_id)
    return {"success": True, "theme_id": req.theme_id}


@app.get("/api/settings/system-printers")
def list_system_printers(token_data: dict = Depends(require_admin)):
    """Printers installed in Windows on the PC running this server, for the
    "USB" picker. Elsewhere USB printers are entered as a device path."""
    if sys.platform != "win32":
        return {"windows": False, "printers": []}
    import windows_printer

    try:
        return {"windows": True, "printers": windows_printer.list_printers()}
    except OSError as e:
        raise HTTPException(status_code=500, detail=f"Листа штампача није доступна: {e}")


@app.post("/api/settings/test-printer")
def test_printer(req: PrinterTestRequest, token_data: dict = Depends(require_admin)):
    """Prints a short ticket using the values currently in the form, saved or
    not. Deliberately ignores demo mode and store_printer_mode, so it tests
    the printer itself. The full-width line shows whether the chosen paper
    width fits: it must fill exactly one row."""
    printer = ThermalPrinter(
        ip=req.ip.strip(), width=req.width, connection=req.connection, usb_path=req.usb_path.strip(),
    )
    success, message = printer.print_ticket(f"MinimalPOS\nTest štampe: č ć š ž đ\n{'=' * req.width}\n")
    return {"success": success, "message": message}


@app.get("/api/settings/pos-preferences")
def get_pos_preferences(token_data: dict = Depends(verify_token)):
    """Per-cashier POS preferences (receipt auto-close, quick cash amounts,
    top-sellers count) - follow the cashier to any terminal, same pattern
    as the per-user theme above."""
    svc = get_services()
    raw = svc["settings"].get(f"user_pos_prefs_{token_data.get('user_id')}")
    try:
        saved = json.loads(raw) if raw else {}
    except (json.JSONDecodeError, TypeError):
        saved = {}
    prefs = {**PosPreferences().dict(), **saved}
    if prefs["on_screen_keyboard"] is None:
        prefs["on_screen_keyboard"] = store_settings.on_screen_keyboard(svc["settings"])
    return prefs


@app.put("/api/settings/pos-preferences")
def set_pos_preferences(
    req: PosPreferences,
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    svc["settings"].set(f"user_pos_prefs_{token_data.get('user_id')}", json.dumps(req.dict()))
    return {"success": True, **req.dict()}


@app.get("/api/settings/shortcuts")
def get_shortcuts(token_data: dict = Depends(verify_token)):
    """Per-cashier keyboard-shortcut bindings - same per-user,
    follow-to-any-terminal pattern as POS preferences above."""
    svc = get_services()
    raw = svc["settings"].get(f"user_shortcuts_{token_data.get('user_id')}")
    defaults = ShortcutBindings()
    if not raw:
        return defaults.dict()
    try:
        saved = json.loads(raw)
    except (json.JSONDecodeError, TypeError):
        saved = {}
    return {**defaults.dict(), **saved}


@app.put("/api/settings/shortcuts")
def set_shortcuts(req: ShortcutBindings, token_data: dict = Depends(verify_token)):
    svc = get_services()
    svc["settings"].set(f"user_shortcuts_{token_data.get('user_id')}", json.dumps(req.dict()))
    return {"success": True, **req.dict()}


@app.get("/api/settings/payment-type-edit-permission")
def get_payment_type_edit_permission(token_data: dict = Depends(verify_token)):
    """Who may change a completed sale's payment type (cash/card) after the
    fact - readable by any logged-in user, since a cashier needs to know
    whether the edit control should show up for them."""
    svc = get_services()
    return {"value": svc["settings"].get("payment_type_edit_permission", "admin")}


@app.put("/api/settings/payment-type-edit-permission")
def set_payment_type_edit_permission(
    req: PaymentTypeEditPermission,
    token_data: dict = Depends(require_admin),
):
    svc = get_services()
    svc["settings"].set("payment_type_edit_permission", req.value)
    return {"success": True, "value": req.value}


@app.get("/api/settings/order-edit-permission")
def get_order_edit_permission(token_data: dict = Depends(verify_token)):
    """Whether cashiers may decrease/remove a restaurant table order line
    that's locked - either because it was already placed in a previous
    visit to the table, or because it's already been sent to the
    kitchen/bar - readable by any logged-in user, a cashier needs to know
    whether to show the edit UI / reason prompt, or block it outright. One
    setting covers both lock reasons - see TableService._order_edit_permission
    and TablePrintService._order_edit_permission."""
    svc = get_services()
    return {"value": svc["settings"].get("restaurant_order_edit_permission", "forbidden")}


@app.put("/api/settings/order-edit-permission")
def set_order_edit_permission(
    req: OrderEditPermission,
    token_data: dict = Depends(require_admin),
):
    svc = get_services()
    svc["settings"].set("restaurant_order_edit_permission", req.value)
    return {"success": True, "value": req.value}


@app.get("/api/settings/reports-internal-reveal-permission")
def get_reports_internal_reveal_permission(token_data: dict = Depends(verify_token)):
    """Whether a cashier (not just an admin) may use the hidden Ctrl+F12
    reveal on the Reports page to see the internal/non-fiscal sales section
    - readable by any logged-in user, since a cashier needs to know whether
    pressing it should show anything for them."""
    svc = get_services()
    return {"value": svc["settings"].get("reports_internal_reveal_permission", "everyone")}


@app.put("/api/settings/reports-internal-reveal-permission")
def set_reports_internal_reveal_permission(
    req: ReportsInternalRevealPermission,
    token_data: dict = Depends(require_admin),
):
    svc = get_services()
    svc["settings"].set("reports_internal_reveal_permission", req.value)
    return {"success": True, "value": req.value}


@app.get("/api/settings/force-demo-mode")
def get_force_demo_mode(token_data: dict = Depends(require_admin)):
    """Admin-only override: run in DEMO mode (synthetic "Obuka Prodaja"
    receipts, no real device call) even with a valid license - lets an
    admin print training receipts on demand without burning the real
    fiscal sequence. See LicenseService.is_demo_mode."""
    svc = get_services()
    return {"value": svc["settings"].get("store_force_demo_mode") == "1"}


@app.put("/api/settings/force-demo-mode")
def set_force_demo_mode(
    req: ForceDemoMode,
    token_data: dict = Depends(require_admin),
):
    svc = get_services()
    # LicenseService.is_demo_mode() re-reads this setting on every call
    # rather than caching it at construction time, so this takes effect
    # immediately - no need to rebuild the cached _services (which would
    # also needlessly re-verify the fiscal device's PIN/PFR).
    svc["settings"].set("store_force_demo_mode", "1" if req.value else "0")
    return {"success": True, "value": req.value}


# ============================================================
# Restaurant Tables — floor plan setup
# ============================================================

@app.get("/api/restaurant/grid")
def get_restaurant_grid(token_data: dict = Depends(verify_token)):
    svc = get_services()
    rows, cols = svc["table"].get_grid_size()
    return {"rows": rows, "cols": cols}


@app.put("/api/restaurant/grid")
def set_restaurant_grid(req: GridSizeRequest, token_data: dict = Depends(require_admin)):
    svc = get_services()
    success, message = svc["table"].set_grid_size(req.rows, req.cols)
    if not success:
        raise HTTPException(status_code=400, detail=message)
    return {"success": True, "message": message}


@app.get("/api/tables")
def list_tables(token_data: dict = Depends(verify_token)):
    svc = get_services()
    return svc["table"].get_all_tables()


@app.get("/api/tables/default")
def get_default_table(token_data: dict = Depends(verify_token)):
    """The one permanent table used when the Tables add-on isn't licensed -
    the no-floor-plan restaurant mode routes straight into it."""
    svc = get_services()
    return svc["table"].get_or_create_default_table()


@app.post("/api/tables", status_code=201)
def create_table(
    req: TableRequest,
    token_data: dict = Depends(require_admin),
    _feat: dict = Depends(require_feature("tables")),
):
    svc = get_services()
    success, message, table_id = svc["table"].create_table(
        req.name, req.row, req.col, req.capacity, req.shape
    )
    if not success:
        raise HTTPException(status_code=400, detail=message)
    return {"success": True, "message": message, "id": table_id}


@app.put("/api/tables/{table_id}")
def update_table(
    table_id: int,
    req: TableRequest,
    token_data: dict = Depends(require_admin),
    _feat: dict = Depends(require_feature("tables")),
):
    svc = get_services()
    success, message = svc["table"].update_table(
        table_id, req.name, req.row, req.col, req.capacity, req.shape
    )
    if not success:
        raise HTTPException(status_code=400, detail=message)
    return {"success": True, "message": message}


@app.put("/api/tables/{table_id}/toggle-active")
def toggle_table_active(
    table_id: int,
    token_data: dict = Depends(require_admin),
    _feat: dict = Depends(require_feature("tables")),
):
    svc = get_services()
    success, message = svc["table"].toggle_table_active(table_id)
    if not success:
        raise HTTPException(status_code=400, detail=message)
    return {"success": True, "message": message}


@app.delete("/api/tables/{table_id}", status_code=204)
def delete_table(
    table_id: int,
    token_data: dict = Depends(require_admin),
    _feat: dict = Depends(require_feature("tables")),
):
    svc = get_services()
    success, message = svc["table"].delete_table(table_id)
    if not success:
        raise HTTPException(status_code=400, detail=message)


# ============================================================
# Restaurant Tables — operation (floor plan, orders, close)
# ============================================================

@app.get("/api/tables/status")
def get_tables_status(token_data: dict = Depends(verify_token)):
    """Tables with live occupancy/total, for the restaurant-mode home screen."""
    svc = get_services()
    return svc["table"].get_tables_with_status()


@app.post("/api/tables/{table_id}/merge")
def merge_tables(table_id: int, req: TableMergeRequest, token_data: dict = Depends(verify_token)):
    """Drag-to-merge on the floor plan - table_id is the table dragged onto
    req.target_id's table/merged group. Any logged-in staff, not just
    admin - this is an everyday operational action, same as opening/closing
    a table."""
    svc = get_services()
    success, message = svc["table"].merge_tables(table_id, req.target_id)
    if not success:
        raise HTTPException(status_code=400, detail=message)
    return {"success": True, "message": message}


@app.post("/api/tables/{table_id}/unmerge")
def unmerge_table(table_id: int, token_data: dict = Depends(verify_token)):
    """Splits table_id's whole merge group back into standalone tables."""
    svc = get_services()
    success, message = svc["table"].unmerge_table(table_id)
    if not success:
        raise HTTPException(status_code=400, detail=message)
    return {"success": True, "message": message}


@app.get("/api/tables/{table_id}/order")
def get_table_order(table_id: int, token_data: dict = Depends(verify_token)):
    """Current (auto-opened if needed) order for a table. Opening a session
    with no items yet doesn't mark the table occupied - see get_tables_with_status."""
    svc = get_services()
    success, message, session_id = svc["table"].open_table(table_id, token_data.get("user_id"))
    if not success:
        raise HTTPException(status_code=400, detail=message)
    return {
        "session_id": session_id,
        "items": svc["table"].get_orders_for_print(session_id),
        "total": svc["table"].get_table_total(session_id),
    }


@app.post("/api/tables/{table_id}/open-visit")
def open_table_visit(table_id: int, token_data: dict = Depends(verify_token)):
    """Call once when the table screen mounts (not on every background poll)
    to mark the start of a new "visit" - orders already on the table become
    locked against decrease/removal unless the admin setting allows it."""
    svc = get_services()
    success, message, session_id = svc["table"].mark_visit_opened(table_id, token_data.get("user_id"))
    if not success:
        raise HTTPException(status_code=400, detail=message)
    return {"success": True, "session_id": session_id}


@app.post("/api/tables/{table_id}/order-items", status_code=201)
def add_table_order_item(table_id: int, req: TableOrderAddRequest, token_data: dict = Depends(verify_token)):
    svc = get_services()
    success, message, session_id = svc["table"].open_table(table_id, token_data.get("user_id"))
    if not success:
        raise HTTPException(status_code=400, detail=message)
    success, message = svc["table"].add_order(session_id, req.item_id, req.quantity, req.notes, waiter_id=token_data.get("user_id"))
    if not success:
        raise HTTPException(status_code=400, detail=message)
    return {
        "success": True,
        "message": message,
        "items": svc["table"].get_orders_for_print(session_id),
        "total": svc["table"].get_table_total(session_id),
    }


@app.put("/api/table-order-items/{order_id}")
def update_table_order_item(order_id: int, req: TableOrderQuantityRequest, token_data: dict = Depends(verify_token)):
    svc = get_services()
    is_admin = token_data.get("role") == "admin"
    success, message, storno = svc["table_print"].update_order_quantity(
        order_id, req.quantity, is_admin=is_admin, reason=req.reason, changed_by=token_data.get("user_id"),
        waiter_name=token_data.get("username"),
    )
    if not success:
        raise HTTPException(status_code=400, detail=message)
    return {"success": True, "message": message, "storno": storno}


@app.delete("/api/table-order-items/{order_id}")
def delete_table_order_item(order_id: int, req: TableOrderRemoveRequest = TableOrderRemoveRequest(),
                             token_data: dict = Depends(verify_token)):
    svc = get_services()
    is_admin = token_data.get("role") == "admin"
    success, message, storno = svc["table_print"].remove_order(
        order_id, is_admin=is_admin, reason=req.reason, changed_by=token_data.get("user_id"),
        waiter_name=token_data.get("username"),
    )
    if not success:
        raise HTTPException(status_code=400, detail=message)
    return {"success": True, "message": message, "storno": storno}


@app.post("/api/tables/{table_id}/close", status_code=201)
def close_table(table_id: int, req: PaymentRequest, token_data: dict = Depends(verify_token)):
    """Finalize a table: turns its current orders into a real sale (fiscal
    receipt, inventory decrement - same path as a retail checkout), then
    frees the table. Orders are never lost before this point - a table stays
    open, with its orders intact, across navigation, PC reboots, or network
    drops, since they only ever live as DB rows, never in browser state."""
    svc = get_services()
    if req.customer_id is not None and not svc["customer"].get_by_id(req.customer_id):
        raise HTTPException(status_code=400, detail="Купац не постоји")

    payment = PaymentInfo(
        payment_type=req.payment_type,
        cash_amount=req.cash_amount,
        card_amount=req.card_amount,
        amount_tendered=req.amount_tendered,
        change_given=req.change_given,
        customer_id=req.customer_id,
        buyer_pib=req.buyer_pib,
        sponsor_buyer_id=req.sponsor_buyer_id,
        cashier_id=token_data.get("user_id"),
    )
    result = svc["table_print"].settle_table(table_id, payment, fiscal=True, print_bill=False)
    if not result["success"]:
        raise HTTPException(status_code=400, detail=result["message"])
    return {
        "success": True,
        "sale_id": result["sale_id"],
        "message": result["message"],
        "journal": result.get("journal"),
        # Taken at the moment of sale, so the GUI never decides from a
        # cached license status whether to show the mock-up receipt.
        "demo_mode": svc["license"].is_demo_mode(),
    }


@app.post("/api/tables/{table_id}/print-kitchen")
def print_kitchen(table_id: int, token_data: dict = Depends(verify_token)):
    """Send only not-yet-printed food items to the kitchen printer
    (incremental - already-sent items are never re-sent)."""
    svc = get_services()
    return svc["table_print"].print_new_orders(
        table_id, "food", waiter_name=token_data.get("username"), user_id=token_data.get("user_id")
    )


@app.post("/api/tables/{table_id}/print-bar")
def print_bar(table_id: int, token_data: dict = Depends(verify_token)):
    """Same as print_kitchen, for drinks."""
    svc = get_services()
    return svc["table_print"].print_new_orders(
        table_id, "drink", waiter_name=token_data.get("username"), user_id=token_data.get("user_id")
    )


@app.post("/api/tables/{table_id}/print-bill")
def print_bill(table_id: int, token_data: dict = Depends(verify_token)):
    """Print, with prices, everything no earlier bill has printed yet -
    never marks anything as sent to the kitchen or bar."""
    svc = get_services()
    return svc["table_print"].print_new_bill(table_id, waiter_name=token_data.get("username"))


@app.post("/api/tables/{table_id}/settle-internal")
def settle_internal(
    table_id: int,
    req: PaymentRequest,
    token_data: dict = Depends(verify_token),
    _licensed: None = Depends(require_hidden_mode),
):
    """Hidden action: settle a table WITHOUT a fiscal receipt -
    prints the full bill, decrements inventory, frees the table, but never
    touches the fiscal receipt-number sequence. Recorded as sale_type
    'non_fiscal', only visible in the admin-only internal report."""
    svc = get_services()
    payment = PaymentInfo(
        payment_type=req.payment_type,
        cash_amount=req.cash_amount,
        card_amount=req.card_amount,
        amount_tendered=req.amount_tendered,
        change_given=req.change_given,
        sponsor_buyer_id=req.sponsor_buyer_id,
        cashier_id=token_data.get("user_id"),
    )
    result = svc["table_print"].settle_table(
        table_id, payment, fiscal=False, print_bill=True, waiter_name=token_data.get("username")
    )
    if not result["success"]:
        raise HTTPException(status_code=400, detail=result["message"])
    return {**result, "demo_mode": svc["license"].is_demo_mode()}


# ============================================================
# Static Files — React build at pos_gui/dist/
# ============================================================

_SCRIPT_DIR = app_paths.bundle_dir()
_GUI_DIST   = os.path.join(_SCRIPT_DIR, "pos_gui", "dist")

# index.html (and any other un-hashed file) must always be revalidated:
# with no Cache-Control at all, browsers fall back to heuristic caching off
# Last-Modified and can silently keep serving a stale build for a long time
# after a redeploy, with no way to tell without a hard refresh - different
# devices/browsers end up on different builds even against the same server.
# Vite's hashed /assets/* files are the opposite: a new build gives them a
# new filename, so the old ones are safe to cache forever.
_NO_CACHE_HEADERS = {"Cache-Control": "no-cache, must-revalidate"}
_IMMUTABLE_HEADERS = {"Cache-Control": "public, max-age=31536000, immutable"}


class _ImmutableStaticFiles(StaticFiles):
    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        response.headers["Cache-Control"] = _IMMUTABLE_HEADERS["Cache-Control"]
        return response


if os.path.exists(_GUI_DIST):
    _assets_dir = os.path.join(_GUI_DIST, "assets")
    if os.path.exists(_assets_dir):
        app.mount("/assets", _ImmutableStaticFiles(directory=_assets_dir), name="assets")

    @app.get("/")
    async def serve_root():
        return FileResponse(os.path.join(_GUI_DIST, "index.html"), headers=_NO_CACHE_HEADERS)

    @app.get("/{path:path}")
    async def spa_fallback(path: str):
        """Return a static file if it exists, otherwise serve index.html (SPA routing)."""
        if path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not found")
        # `path` comes from the network: "../" or an absolute path in it must
        # never reach files outside the built frontend (data.db, config.py...).
        root = os.path.realpath(_GUI_DIST)
        file_path = os.path.realpath(os.path.join(root, path))
        if file_path.startswith(root + os.sep) and os.path.isfile(file_path):
            return FileResponse(file_path, headers=_NO_CACHE_HEADERS)
        return FileResponse(os.path.join(_GUI_DIST, "index.html"), headers=_NO_CACHE_HEADERS)


# ============================================================
# Entry point
# ============================================================

def run_server():
    import uvicorn
    host = POS_API_CONFIG.get("host", "0.0.0.0")
    port = POS_API_CONFIG.get("port", 8001)
    print(f"Starting MinimalPOS API on http://{host}:{port}")
    print(f"API docs:   http://{host}:{port}/docs")
    uvicorn.run(app, host=host, port=port)


if __name__ == "__main__":
    run_server()
