"""
MinimalPOS API — FastAPI server on port 8001.

Provides REST endpoints for the React GUI (pos_gui/).
Shares the same SQLite database and all business-logic services as the TUI.
Port 8000 is reserved for the Waiter API (api_server.py).
"""

import json
import os
from datetime import datetime, timedelta
from typing import Optional, List

from fastapi import FastAPI, HTTPException, Depends, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel
from jose import JWTError, jwt

from config import API_CONFIG, POS_API_CONFIG, STORE_CONFIG, CONFIG, LICENSE_CONFIG
from pos_db_layer import (
    Database,
    UserRepository,
    InventoryRepository,
    CategoryRepository,
    SalesRepository,
    UnifiedSalesRepository,
    InvoiceRepository,
    RefundRepository,
    CustomerRepository,
    StockAdjustmentRepository,
    SettingsRepository,
    TableRepository,
    TableSessionRepository,
    TableOrderRepository,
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
)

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
        adj_repo      = StockAdjustmentRepository(db)
        settings_repo = SettingsRepository(db)
        user_repo     = UserRepository(db)
        table_repo    = TableRepository(db)
        session_repo  = TableSessionRepository(db)
        order_repo    = TableOrderRepository(db)

        license_service = LicenseService(
            settings_repo,
            pib=STORE_CONFIG["pib"],
            supabase_url=LICENSE_CONFIG["supabase_url"],
            supabase_key=LICENSE_CONFIG["supabase_key"],
            warning_days=LICENSE_CONFIG["warning_days"],
        )

        _services = {
            "pos": POSService(
                inventory_repo=inv_repo,
                sales_repo=sales_repo,
                invoice_repo=invoice_repo,
                customer_repo=customer_repo,
                unified_sales_repo=unified_repo,
                settings_repo=settings_repo,
                license_service=license_service,
            ),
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
            "table":         TableService(table_repo, session_repo, order_repo, inv_repo, settings_repo),
            "table_sessions": session_repo,
            "refund":        RefundService(sales_repo, inv_repo, refund_repo, unified_repo),
            "inventory":     inv_repo,
            "unified_sales": unified_repo,
            "invoice":       invoice_repo,
            "refund_repo":   refund_repo,
            "user_repo":     user_repo,
            "settings":      settings_repo,
            "customer":      customer_repo,
            "adj_repo":      adj_repo,
            "stock_adjust":  StockAdjustmentService(inv_repo, adj_repo),
        }
    return _services


# ============================================================
# JWT Authentication
# ============================================================

_SECRET_KEY = API_CONFIG.get("secret_key", "change-this-secret-key-in-production")
_ALGORITHM  = "HS256"
_TOKEN_TTL  = int(API_CONFIG.get("token_expiry_hours", 12))


def _create_token(data: dict) -> str:
    payload = data.copy()
    payload["exp"] = datetime.utcnow() + timedelta(hours=_TOKEN_TTL)
    return jwt.encode(payload, _SECRET_KEY, algorithm=_ALGORITHM)


def verify_token(
    credentials: HTTPAuthorizationCredentials = Depends(security),
) -> dict:
    try:
        payload = jwt.decode(
            credentials.credentials, _SECRET_KEY, algorithms=[_ALGORITHM]
        )
        if payload.get("user_id") is None:
            raise HTTPException(status_code=401, detail="Invalid token")
        return payload
    except JWTError:
        raise HTTPException(status_code=401, detail="Invalid or expired token")


def require_admin(token_data: dict = Depends(verify_token)) -> dict:
    if token_data.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    return token_data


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


class SaleRequest(BaseModel):
    items: List[SaleItemRequest]
    payment: PaymentRequest


class AddInventoryItem(BaseModel):
    name: str
    price: float
    quantity: float
    barcode: Optional[str] = None
    category_id: Optional[int] = 1
    vat_rate: float = 0.20
    item_type: str = "other"


class UpdateInventoryItem(BaseModel):
    name: Optional[str] = None
    price: Optional[float] = None
    quantity: Optional[float] = None
    barcode: Optional[str] = None
    category_id: Optional[int] = None
    vat_rate: Optional[float] = None
    item_type: Optional[str] = None


class CategoryCreate(BaseModel):
    name: str
    display_order: int = 0
    icon: str = ""


class CategoryUpdate(BaseModel):
    name: str
    display_order: int = 0
    icon: str = ""


class RefundRequest(BaseModel):
    sale_id: int
    item_name: Optional[str] = None   # required when whole_receipt=False
    quantity: float = 1
    refund_method: str                 # 'cash' | 'card'
    reason: str = ""
    whole_receipt: bool = False


class InvoiceItemModel(BaseModel):
    item_name: str
    price: float
    quantity: float
    barcode: Optional[str] = None


class CreateInvoice(BaseModel):
    invoice_number: str
    items: List[InvoiceItemModel]
    supplier: str = ""


class CreateUser(BaseModel):
    username: str
    password: str
    full_name: str
    role: str = "cashier"


class UpdateUser(BaseModel):
    full_name: Optional[str] = None
    role: Optional[str] = None
    password: Optional[str] = None
    is_active: Optional[bool] = None


class StoreSettingsUpdate(BaseModel):
    name: Optional[str] = None
    address: Optional[str] = None
    pib: Optional[str] = None
    pfr_number: Optional[str] = None
    cashier: Optional[str] = None


class ThemePreference(BaseModel):
    theme_id: str


class CustomerCreate(BaseModel):
    name: str
    company_name: str = ""
    pib: str = ""
    jmbg: str = ""
    address: str = ""
    city: str = ""
    postal_code: str = ""
    phone: str = ""
    email: str = ""
    is_company: bool = False
    notes: str = ""


class CustomerUpdate(BaseModel):
    name: str
    company_name: str = ""
    pib: str = ""
    jmbg: str = ""
    address: str = ""
    city: str = ""
    postal_code: str = ""
    phone: str = ""
    email: str = ""
    is_company: bool = False
    notes: str = ""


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


class TableOrderAddRequest(BaseModel):
    item_id: int
    quantity: float = 1.0
    notes: str = ""


class TableOrderQuantityRequest(BaseModel):
    quantity: float


# ============================================================
# Health
# ============================================================

@app.get("/api/health")
def health():
    return {"status": "ok", "timestamp": datetime.now().isoformat()}


# ============================================================
# Auth
# ============================================================

@app.post("/api/auth/login")
def login(req: LoginRequest):
    svc = get_services()
    success, user, message = svc["user"].login(req.username, req.password)
    if not success:
        return {"success": False, "message": message}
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


@app.post("/api/auth/logout")
def logout(token_data: dict = Depends(verify_token)):
    # Stateless JWT – client discards the token
    return {"success": True, "message": "Logged out"}


@app.get("/api/auth/me")
def get_me(token_data: dict = Depends(verify_token)):
    return {
        "id":       token_data.get("user_id"),
        "username": token_data.get("username"),
        "role":     token_data.get("role"),
    }


@app.get("/api/license/status")
def get_license_status(token_data: dict = Depends(verify_token)):
    """Cached subscription status (refreshed at most once/day) and an
    expiry-reminder message, for the GUI to show as a banner."""
    svc = get_services()
    license_service: LicenseService = svc["license"]
    status = license_service.get_status()
    return {
        "fiscal_mode": license_service.is_fiscal_mode(),
        "warning": license_service.get_expiry_warning(),
        "expires_at": status.get("expires_at"),
    }


# ============================================================
# Inventory — static sub-paths declared before /{item_id}
# ============================================================

@app.get("/api/inventory/top-sellers-items")
def top_sellers_items(
    days: int = Query(30, ge=1, le=365),
    limit: int = Query(30, ge=1, le=100),
    token_data: dict = Depends(verify_token),
):
    """Return top-selling inventory items with pinned items first."""
    svc = get_services()
    db = get_db()
    settings_repo: SettingsRepository = svc["settings"]

    start_date = (datetime.now() - timedelta(days=days)).strftime("%Y-%m-%d")

    # Load pinned IDs
    pinned_json = settings_repo.get("top_sellers_pinned", "[]")
    try:
        pinned_ids: List[int] = json.loads(pinned_json)
    except (json.JSONDecodeError, TypeError):
        pinned_ids = []

    # Top sellers by quantity sold
    with db.get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT si.item_id,
                   i.item, i.price, i.quantity, i.barcode,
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
            GROUP BY si.item_id
            ORDER BY qty_sold DESC
            LIMIT ?
            """,
            (start_date, limit),
        )
        top_rows = [dict(row) for row in cursor.fetchall()]

    top_by_id = {row["item_id"]: row for row in top_rows}
    top_ids_set = set(top_by_id)

    # Fetch pinned items that didn't appear in top sellers
    pinned_missing = [pid for pid in pinned_ids if pid not in top_ids_set]
    if pinned_missing:
        with db.get_connection() as conn:
            cursor = conn.cursor()
            placeholders = ",".join("?" * len(pinned_missing))
            cursor.execute(
                f"""
                SELECT i.id AS item_id,
                       i.item, i.price, i.quantity, i.barcode,
                       i.category_id, i.vat_rate, i.item_type,
                       c.name AS category_name,
                       c.icon AS category_icon,
                       0 AS qty_sold
                FROM inventory i
                LEFT JOIN categories c ON i.category_id = c.id
                WHERE i.id IN ({placeholders})
                """,
                pinned_missing,
            )
            for row in cursor.fetchall():
                r = dict(row)
                top_by_id[r["item_id"]] = r

    pinned_ids_set = set(pinned_ids)

    # Build result: pinned items first (preserving pin order), then unpinned top sellers
    result = []
    for pid in pinned_ids:
        if pid in top_by_id:
            item = top_by_id[pid].copy()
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
    pinned_json = svc["settings"].get("top_sellers_pinned", "[]")
    try:
        pinned_ids = json.loads(pinned_json)
    except (json.JSONDecodeError, TypeError):
        pinned_ids = []
    return {"pinned_ids": pinned_ids}


@app.put("/api/settings/top-sellers-pinned")
def set_top_sellers_pinned(
    body: PinnedItemsUpdate,
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    svc["settings"].set("top_sellers_pinned", json.dumps(body.item_ids))
    return {"pinned_ids": body.item_ids}


@app.get("/api/inventory/adjustments")
def list_adjustments(
    item_id: Optional[int] = Query(None),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    return svc["stock_adjust"].get_adjustment_history(item_id=item_id)


@app.get("/api/inventory/search")
def search_inventory(
    q: str = Query(..., description="Search term or barcode"),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    return svc["inventory"].search(q)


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
        body.name, body.display_order, body.icon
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
        cat_id, body.name, body.display_order, body.icon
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
    per_page: int = Query(50, ge=1, le=200),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    items = svc["inventory"].get_by_category(category_id, q)
    total = len(items)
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
    item_id = svc["inventory"].add(
        item=body.name,
        price=body.price,
        quantity=body.quantity,
        barcode=body.barcode,
        vat_rate=body.vat_rate,
        item_type=body.item_type,
        category_id=body.category_id or 1,
    )
    return svc["inventory"].get_by_id(item_id)


@app.put("/api/inventory/{item_id}")
def update_inventory_item(
    item_id: int,
    body: UpdateInventoryItem,
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    existing = svc["inventory"].get_by_id(item_id)
    if not existing:
        raise HTTPException(status_code=404, detail="Item not found")
    svc["inventory"].update_item(
        item_id=item_id,
        name=body.name         if body.name         is not None else existing["item"],
        barcode=body.barcode   if body.barcode       is not None else existing.get("barcode"),
        price=body.price       if body.price         is not None else existing["price"],
        quantity=body.quantity if body.quantity       is not None else existing["quantity"],
        vat_rate=body.vat_rate if body.vat_rate       is not None else existing.get("vat_rate", 0.20),
        item_type=body.item_type if body.item_type    is not None else existing.get("item_type", "other"),
        category_id=body.category_id if body.category_id is not None else existing.get("category_id", 1),
    )
    return svc["inventory"].get_by_id(item_id)


@app.delete("/api/inventory/{item_id}", status_code=204)
def delete_inventory_item(
    item_id: int,
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    if not svc["inventory"].get_by_id(item_id):
        raise HTTPException(status_code=404, detail="Item not found")
    svc["inventory"].delete_item(item_id)


@app.post("/api/inventory/{item_id}/adjust")
def adjust_stock(
    item_id: int,
    body: StockAdjustRequest,
    token_data: dict = Depends(verify_token),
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


# ============================================================
# Sales — /recent before /{sale_id}
# ============================================================

@app.get("/api/sales/recent")
def recent_sales(
    limit: int = Query(50, ge=1, le=500),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    return svc["unified_sales"].get_recent_sales(limit)


@app.post("/api/sales", status_code=201)
def process_sale(
    req: SaleRequest,
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    payment = PaymentInfo(
        payment_type=req.payment.payment_type,
        cash_amount=req.payment.cash_amount,
        card_amount=req.payment.card_amount,
        amount_tendered=req.payment.amount_tendered,
        change_given=req.payment.change_given,
        customer_id=req.payment.customer_id,
    )
    items = [{"id": i.id, "quantity": i.quantity} for i in req.items]
    result = svc["pos"].sell_items(
        items, payment,
        allow_oversell=CONFIG.get("allow_oversell", True)
    )
    if not result.success:
        raise HTTPException(status_code=400, detail=result.message)
    return {
        "success": True,
        "sale_id": result.sale_id,
        "message": result.message,
    }


@app.get("/api/sales/{sale_id}")
def get_sale(sale_id: int, token_data: dict = Depends(verify_token)):
    svc = get_services()
    sale = svc["unified_sales"].get_sale_with_items(sale_id)
    if not sale:
        raise HTTPException(status_code=404, detail="Sale not found")
    return sale


# ============================================================
# Reports
# ============================================================

@app.get("/api/reports/daily")
def daily_report(
    date: str = Query(..., description="Date in YYYY-MM-DD format"),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    return svc["report"].generate_daily_report(date)


@app.get("/api/reports/weekly")
def weekly_report(
    year: int = Query(...),
    week: int = Query(..., ge=1, le=53),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    return svc["report"].generate_weekly_report(year, week)


@app.get("/api/reports/monthly")
def monthly_report(
    year: int = Query(...),
    month: int = Query(..., ge=1, le=12),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    return svc["report"].generate_monthly_report(year, month)


@app.get("/api/reports/top-sellers")
def top_sellers(
    days: int = Query(30, ge=1, le=365),
    limit: int = Query(20, ge=1, le=100),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    return svc["report_service"].top_sellers_report(days=days, limit=limit)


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


# ============================================================
# Customers
# ============================================================

@app.get("/api/customers")
def list_customers(
    q: str = Query("", description="Search term"),
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    if q:
        return svc["customer"].search(q)
    return svc["customer"].get_all()


@app.post("/api/customers", status_code=201)
def create_customer(
    body: CustomerCreate,
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    try:
        cid = svc["customer"].create(
            name=body.name,
            company_name=body.company_name,
            pib=body.pib,
            jmbg=body.jmbg,
            address=body.address,
            city=body.city,
            postal_code=body.postal_code,
            phone=body.phone,
            email=body.email,
            is_company=body.is_company,
            notes=body.notes,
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
    svc["customer"].update(
        customer_id=customer_id,
        name=body.name,
        company_name=body.company_name,
        pib=body.pib,
        jmbg=body.jmbg,
        address=body.address,
        city=body.city,
        postal_code=body.postal_code,
        phone=body.phone,
        email=body.email,
        is_company=body.is_company,
        notes=body.notes,
    )
    return svc["customer"].get_by_id(customer_id)


@app.delete("/api/customers/{customer_id}", status_code=204)
def delete_customer(
    customer_id: int,
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    if not svc["customer"].get_by_id(customer_id):
        raise HTTPException(status_code=404, detail="Customer not found")
    svc["customer"].delete(customer_id)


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
        reason=req.reason,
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
def list_invoices(token_data: dict = Depends(verify_token)):
    svc = get_services()
    return svc["pos"].get_all_invoices()


@app.post("/api/invoices", status_code=201)
def create_invoice(
    req: CreateInvoice,
    token_data: dict = Depends(verify_token),
):
    svc = get_services()
    items = [
        InvoiceItem(
            item_name=i.item_name,
            price=i.price,
            quantity=i.quantity,
            barcode=i.barcode,
        )
        for i in req.items
    ]
    success, message, invoice_id = svc["pos"].create_invoice_from_items(
        req.invoice_number, items, req.supplier
    )
    if not success:
        raise HTTPException(status_code=400, detail=message)
    return {"success": True, "message": message, "invoice_id": invoice_id}


@app.get("/api/invoices/{invoice_id}")
def get_invoice(invoice_id: int, token_data: dict = Depends(verify_token)):
    svc = get_services()
    invoice = svc["invoice"].get_invoice_details(invoice_id)
    if not invoice:
        raise HTTPException(status_code=404, detail="Invoice not found")
    return invoice


# ============================================================
# Users (admin only)
# ============================================================

@app.get("/api/users")
def list_users(token_data: dict = Depends(require_admin)):
    svc = get_services()
    users = svc["user"].get_all_users()
    return [{k: v for k, v in u.items() if k != "password_hash"} for u in users]


@app.post("/api/users", status_code=201)
def create_user(
    req: CreateUser,
    token_data: dict = Depends(require_admin),
):
    svc = get_services()
    try:
        user_id = svc["user_repo"].create_user(
            username=req.username,
            password=req.password,
            full_name=req.full_name,
            role=req.role,
        )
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
    # Merge config.py defaults with any saved overrides from settings table
    result = dict(STORE_CONFIG)
    for key in ("name", "address", "pib", "pfr_number", "cashier"):
        saved = svc["settings"].get(f"store_{key}")
        if saved is not None:
            result[key] = saved
    return result


@app.put("/api/settings")
def update_settings(
    req: StoreSettingsUpdate,
    token_data: dict = Depends(require_admin),
):
    svc = get_services()
    fields = {k: v for k, v in req.dict().items() if v is not None}
    for key, value in fields.items():
        svc["settings"].set(f"store_{key}", value)
    return {"success": True}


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


@app.post("/api/tables", status_code=201)
def create_table(req: TableRequest, token_data: dict = Depends(require_admin)):
    svc = get_services()
    success, message, table_id = svc["table"].create_table(
        req.name, req.row, req.col, req.capacity, req.shape
    )
    if not success:
        raise HTTPException(status_code=400, detail=message)
    return {"success": True, "message": message, "id": table_id}


@app.put("/api/tables/{table_id}")
def update_table(table_id: int, req: TableRequest, token_data: dict = Depends(require_admin)):
    svc = get_services()
    success, message = svc["table"].update_table(
        table_id, req.name, req.row, req.col, req.capacity, req.shape
    )
    if not success:
        raise HTTPException(status_code=400, detail=message)
    return {"success": True, "message": message}


@app.put("/api/tables/{table_id}/toggle-active")
def toggle_table_active(table_id: int, token_data: dict = Depends(require_admin)):
    svc = get_services()
    success, message = svc["table"].toggle_table_active(table_id)
    if not success:
        raise HTTPException(status_code=400, detail=message)
    return {"success": True, "message": message}


@app.delete("/api/tables/{table_id}", status_code=204)
def delete_table(table_id: int, token_data: dict = Depends(require_admin)):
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
        "items": svc["table"].get_table_orders(session_id),
        "total": svc["table"].get_table_total(session_id),
    }


@app.post("/api/tables/{table_id}/order-items", status_code=201)
def add_table_order_item(table_id: int, req: TableOrderAddRequest, token_data: dict = Depends(verify_token)):
    svc = get_services()
    success, message, session_id = svc["table"].open_table(table_id, token_data.get("user_id"))
    if not success:
        raise HTTPException(status_code=400, detail=message)
    success, message = svc["table"].add_order(session_id, req.item_id, req.quantity, req.notes)
    if not success:
        raise HTTPException(status_code=400, detail=message)
    return {
        "success": True,
        "message": message,
        "items": svc["table"].get_table_orders(session_id),
        "total": svc["table"].get_table_total(session_id),
    }


@app.put("/api/table-order-items/{order_id}")
def update_table_order_item(order_id: int, req: TableOrderQuantityRequest, token_data: dict = Depends(verify_token)):
    svc = get_services()
    success, message = svc["table"].update_order_quantity(order_id, req.quantity)
    if not success:
        raise HTTPException(status_code=400, detail=message)
    return {"success": True, "message": message}


@app.delete("/api/table-order-items/{order_id}", status_code=204)
def delete_table_order_item(order_id: int, token_data: dict = Depends(verify_token)):
    svc = get_services()
    success, message = svc["table"].remove_order(order_id)
    if not success:
        raise HTTPException(status_code=400, detail=message)


@app.post("/api/tables/{table_id}/close", status_code=201)
def close_table(table_id: int, req: PaymentRequest, token_data: dict = Depends(verify_token)):
    """Finalize a table: turns its current orders into a real sale (fiscal
    receipt, inventory decrement - same path as a retail checkout), then
    frees the table. Orders are never lost before this point - a table stays
    open, with its orders intact, across navigation, PC reboots, or network
    drops, since they only ever live as DB rows, never in browser state."""
    svc = get_services()
    session = svc["table_sessions"].get_open_session(table_id)
    if not session:
        raise HTTPException(status_code=400, detail="Sto nije otvoren")
    session_id = session["id"]

    orders = svc["table"].get_table_orders(session_id)
    if not orders:
        raise HTTPException(status_code=400, detail="Sto nema porudžbina")

    items = [{"id": o["item_id"], "quantity": o["quantity"]} for o in orders]
    payment = PaymentInfo(
        payment_type=req.payment_type,
        cash_amount=req.cash_amount,
        card_amount=req.card_amount,
        amount_tendered=req.amount_tendered,
        change_given=req.change_given,
        customer_id=req.customer_id,
    )
    result = svc["pos"].sell_items(items, payment, allow_oversell=CONFIG.get("allow_oversell", True))
    if not result.success:
        raise HTTPException(status_code=400, detail=result.message)

    svc["table"].close_table(session_id, req.payment_type)
    return {"success": True, "sale_id": result.sale_id, "message": result.message}


# ============================================================
# Static Files — React build at pos_gui/dist/
# ============================================================

_SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
_GUI_DIST   = os.path.join(_SCRIPT_DIR, "pos_gui", "dist")

if os.path.exists(_GUI_DIST):
    _assets_dir = os.path.join(_GUI_DIST, "assets")
    if os.path.exists(_assets_dir):
        app.mount("/assets", StaticFiles(directory=_assets_dir), name="assets")

    @app.get("/")
    async def serve_root():
        return FileResponse(os.path.join(_GUI_DIST, "index.html"))

    @app.get("/{path:path}")
    async def spa_fallback(path: str):
        """Return a static file if it exists, otherwise serve index.html (SPA routing)."""
        if path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not found")
        file_path = os.path.join(_GUI_DIST, path)
        if os.path.isfile(file_path):
            return FileResponse(file_path)
        return FileResponse(os.path.join(_GUI_DIST, "index.html"))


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
