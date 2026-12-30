"""
FastAPI server for waiter mobile app.
Exposes REST API endpoints for table management, ordering, and printing.
"""

import os
import app_paths
from datetime import datetime, timedelta
from typing import Optional, List
from fastapi import FastAPI, HTTPException, Depends, status, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel
from jose import JWTError, jwt

from config import API_CONFIG, LICENSE_CONFIG
import network_access
import store_settings
from pos_db_layer import (
    Database,
    UserRepository,
    InventoryRepository,
    CategoryRepository,
    TableRepository,
    TableSessionRepository,
    TableOrderRepository,
    SettingsRepository,
)
from pos_business_logic import LicenseService, UserService, TableService
from thermal_printer import KitchenBarPrinter

# ============================================================
# App Setup
# ============================================================

app = FastAPI(
    title="Waiter API",
    description="REST API for waiter mobile app",
    version="1.0.0"
)

# CORS - allow all origins for development (restrict in production)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

network_access.restrict_single_user_version(
    app, lambda: network_access.is_single_pc_version(get_services()['license'], get_services()['user_repo'])
)

# Security
security = HTTPBearer()

# ============================================================
# Database & Services (singleton pattern)
# ============================================================

_db = None
_services = None


def get_db() -> Database:
    global _db
    if _db is None:
        _db = Database()
    return _db


def get_services():
    """Get or create service instances"""
    global _services
    if _services is None:
        db = get_db()
        settings_repo = SettingsRepository(db)
        store_settings.import_config_settings(settings_repo)
        _services = {
            'user': UserService(UserRepository(db)),
            'table': TableService(
                TableRepository(db),
                TableSessionRepository(db),
                TableOrderRepository(db),
                InventoryRepository(db),
                settings_repo
            ),
            'category': CategoryRepository(db),
            'inventory': InventoryRepository(db),
            'settings': settings_repo,
            'user_repo': UserRepository(db),
            'license': LicenseService(
                settings_repo, supabase_url=LICENSE_CONFIG["supabase_url"], supabase_key=LICENSE_CONFIG["supabase_key"]
            ),
            'auth_secret': store_settings.auth_secret(settings_repo),
        }
    return _services


def get_printer() -> KitchenBarPrinter:
    """Built per use, so a change in Podesavanja (saved by the other server,
    pos_api.py) works without a restart."""
    settings = get_services()['settings']
    printers = store_settings.printer_config(settings)
    if store_settings.printer_mode(settings) == "single":
        printers = {**printers, "bar": printers["kitchen"]}  # one printer for both
    return KitchenBarPrinter(printers)


# ============================================================
# JWT Authentication
# ============================================================

ALGORITHM = "HS256"
TOKEN_EXPIRY_HOURS = API_CONFIG.get('token_expiry_hours', 12)


def create_access_token(data: dict) -> str:
    """Create JWT token"""
    to_encode = data.copy()
    expire = datetime.utcnow() + timedelta(hours=TOKEN_EXPIRY_HOURS)
    to_encode.update({"exp": expire})
    return jwt.encode(to_encode, get_services()['auth_secret'], algorithm=ALGORITHM)


def verify_token(credentials: HTTPAuthorizationCredentials = Depends(security)) -> dict:
    """Verify JWT token and return user data"""
    token = credentials.credentials
    try:
        payload = jwt.decode(token, get_services()['auth_secret'], algorithms=[ALGORITHM])
        user_id = payload.get("user_id")
        if user_id is None:
            raise HTTPException(status_code=401, detail="Invalid token")
        return {**payload, "username": get_services()['user'].current_username(payload)}
    except JWTError:
        raise HTTPException(status_code=401, detail="Invalid or expired token")


# ============================================================
# Request/Response Models
# ============================================================

class LoginRequest(BaseModel):
    username: str
    password: str


class LoginResponse(BaseModel):
    success: bool
    token: Optional[str] = None
    user: Optional[dict] = None
    message: str


class TableResponse(BaseModel):
    id: int
    name: str
    capacity: int
    occupied: bool
    total: float
    session_id: Optional[int] = None
    waiter_id: Optional[int] = None
    position_row: int = 0
    position_col: int = 0
    shape: str = "rectangle"


class CategoryResponse(BaseModel):
    id: int
    name: str
    icon: str
    display_order: int


class ItemResponse(BaseModel):
    id: int
    item: str
    price: float
    item_type: str
    category_id: Optional[int] = None
    category_name: Optional[str] = None


class AddOrderRequest(BaseModel):
    item_id: int
    quantity: float = 1.0
    notes: str = ""


class UpdateQuantityRequest(BaseModel):
    quantity: float


class CloseTableRequest(BaseModel):
    payment_type: str = "cash"  # cash, card


class SendToKitchenRequest(BaseModel):
    session_id: int


class ApiResponse(BaseModel):
    success: bool
    message: str
    data: Optional[dict] = None


# ============================================================
# Auth Endpoints
# ============================================================

@app.post("/api/auth/login", response_model=LoginResponse)
def login(request: LoginRequest):
    """Login and get JWT token"""
    services = get_services()
    success, user, message = services['user'].login(request.username, request.password)

    if not success:
        return LoginResponse(success=False, message=message)

    # Create token
    token = create_access_token({
        "user_id": user['id'],
        "username": user['username'],
        "role": user['role']
    })

    return LoginResponse(
        success=True,
        token=token,
        user={
            "id": user['id'],
            "username": user['username'],
            "role": user['role'],
            "full_name": user.get('full_name', user['username'])
        },
        message="Login successful"
    )


@app.get("/api/auth/me")
def get_current_user(token_data: dict = Depends(verify_token)):
    """Get current user info from token"""
    return {
        "user_id": token_data.get("user_id"),
        "username": token_data.get("username"),
        "role": token_data.get("role")
    }


# ============================================================
# Table Endpoints
# ============================================================

@app.get("/api/tables", response_model=List[TableResponse])
def get_tables(token_data: dict = Depends(verify_token)):
    """Get all tables with current status"""
    services = get_services()
    tables = services['table'].get_tables_with_status()

    return [
        TableResponse(
            id=t['id'],
            name=t['name'],
            capacity=t.get('capacity', 4),
            occupied=t.get('occupied', False),
            total=t.get('total', 0.0),
            session_id=t.get('session_id'),
            waiter_id=t.get('waiter_id'),
            position_row=t.get('position_row', 0),
            position_col=t.get('position_col', 0),
            shape=t.get('shape') or 'rectangle',
        )
        for t in tables
    ]


@app.get("/api/restaurant/grid")
def get_restaurant_grid(token_data: dict = Depends(verify_token)):
    """Floor-plan grid dimensions, same one configured from the PC's Столови setup screen."""
    services = get_services()
    rows, cols = services['table'].get_grid_size()
    return {"rows": rows, "cols": cols}


@app.post("/api/tables/{table_id}/open", response_model=ApiResponse)
def open_table(table_id: int, token_data: dict = Depends(verify_token)):
    """Open a table (start new session)"""
    services = get_services()
    waiter_id = token_data.get("user_id")

    success, message, session_id = services['table'].open_table(table_id, waiter_id)

    return ApiResponse(
        success=success,
        message=message,
        data={"session_id": session_id} if session_id else None
    )


@app.post("/api/tables/{table_id}/close", response_model=ApiResponse)
def close_table(table_id: int, request: CloseTableRequest, token_data: dict = Depends(verify_token)):
    """Close a table and process payment"""
    services = get_services()
    db = get_db()

    # Get the open session for this table
    session_repo = TableSessionRepository(db)
    session = session_repo.get_open_session(table_id)

    if not session:
        raise HTTPException(status_code=404, detail="No open session for this table")

    success, message = services['table'].close_table(session['id'], request.payment_type)

    return ApiResponse(success=success, message=message)


@app.get("/api/tables/{table_id}/orders")
def get_table_orders(table_id: int, token_data: dict = Depends(verify_token)):
    """Get orders for a table"""
    services = get_services()
    db = get_db()

    # Get the open session for this table
    session_repo = TableSessionRepository(db)
    session = session_repo.get_open_session(table_id)

    if not session:
        return {"orders": [], "total": 0.0, "session_id": None}

    orders = services['table'].get_table_orders(session['id'])
    total = services['table'].get_table_total(session['id'])

    return {
        "orders": orders,
        "total": total,
        "session_id": session['id']
    }


# ============================================================
# Menu Endpoints
# ============================================================

@app.get("/api/menu/categories", response_model=List[CategoryResponse])
def get_menu_categories(token_data: dict = Depends(verify_token)):
    """Get categories visible in restaurant app"""
    services = get_services()
    categories = services['category'].get_restaurant_categories()

    return [
        CategoryResponse(
            id=c['id'],
            name=c['name'],
            icon=c.get('icon', ''),
            display_order=c.get('display_order', 0)
        )
        for c in categories
    ]


@app.get("/api/menu/items/{category_id}", response_model=List[ItemResponse])
def get_category_items(category_id: int, token_data: dict = Depends(verify_token)):
    """Get items in a category"""
    services = get_services()
    items = services['inventory'].get_by_category(category_id)

    return [
        ItemResponse(
            id=i['id'],
            item=i['item'],
            price=i['price'],
            item_type=i.get('item_type', 'other'),
            category_id=i.get('category_id'),
            category_name=i.get('category_name')
        )
        for i in items
    ]


@app.get("/api/menu/search", response_model=List[ItemResponse])
def search_menu_items(q: str = Query("", description="Search term"), token_data: dict = Depends(verify_token)):
    """Fuzzy-search items by name across all categories, for adding to a table order"""
    services = get_services()
    items = services['inventory'].search(q)

    return [
        ItemResponse(
            id=i['id'],
            item=i['item'],
            price=i['price'],
            item_type=i.get('item_type', 'other'),
            category_id=i.get('category_id'),
            category_name=i.get('category_name')
        )
        for i in items
    ]


# ============================================================
# Order Endpoints
# ============================================================

@app.post("/api/tables/{table_id}/orders", response_model=ApiResponse)
def add_order(table_id: int, request: AddOrderRequest, token_data: dict = Depends(verify_token)):
    """Add an item to a table's order"""
    services = get_services()
    db = get_db()
    waiter_id = token_data.get("user_id")

    # Get or create session
    session_repo = TableSessionRepository(db)
    session = session_repo.get_open_session(table_id)

    if not session:
        # Auto-open the table
        success, msg, session_id = services['table'].open_table(table_id, waiter_id)
        if not success:
            return ApiResponse(success=False, message=msg)
    else:
        session_id = session['id']

    # Add the order
    success, message = services['table'].add_order(
        session_id=session_id,
        item_id=request.item_id,
        quantity=request.quantity,
        notes=request.notes
    )

    # Get updated total
    total = services['table'].get_table_total(session_id)

    return ApiResponse(
        success=success,
        message=message,
        data={"session_id": session_id, "total": total}
    )


@app.delete("/api/orders/{order_id}", response_model=ApiResponse)
def remove_order(order_id: int, token_data: dict = Depends(verify_token)):
    """Remove an order"""
    services = get_services()
    success, message = services['table'].remove_order(order_id)
    return ApiResponse(success=success, message=message)


@app.put("/api/orders/{order_id}/quantity", response_model=ApiResponse)
def update_order_quantity(order_id: int, request: UpdateQuantityRequest, token_data: dict = Depends(verify_token)):
    """Update order quantity"""
    services = get_services()
    success, message = services['table'].update_order_quantity(order_id, request.quantity)
    return ApiResponse(success=success, message=message)


# ============================================================
# Kitchen/Print Endpoints
# ============================================================

@app.post("/api/tables/{table_id}/send-to-kitchen", response_model=ApiResponse)
def send_to_kitchen(table_id: int, token_data: dict = Depends(verify_token)):
    """Send current orders to kitchen/bar printers"""
    services = get_services()
    db = get_db()

    # Get session and orders
    session_repo = TableSessionRepository(db)
    table_repo = TableRepository(db)

    session = session_repo.get_open_session(table_id)
    if not session:
        return ApiResponse(success=False, message="No open session for this table")

    table = table_repo.get_by_id(table_id)
    orders = services['table'].get_table_orders(session['id'])

    if not orders:
        return ApiResponse(success=False, message="No orders to send")

    # Prepare items for printing
    items = [
        {
            'name': o['item_name'],
            'quantity': o['quantity'],
            'notes': o.get('notes', ''),
            'item_type': o.get('item_type', 'other')
        }
        for o in orders
        if o.get('item_type') != 'drink' or services['settings'].get("store_print_bar_orders") != "0"
    ]

    # Get waiter name
    waiter_name = token_data.get("username", "Unknown")
    table_name = table['name'] if table else f"Sto {table_id}"
    timestamp = datetime.now().strftime("%H:%M")

    # Print to kitchen and bar
    printer = get_printer()
    results = printer.print_order_tickets(table_name, waiter_name, items, timestamp)

    # Build response message
    messages = []
    if results['kitchen']['items'] > 0:
        if results['kitchen']['success']:
            messages.append(f"Kuhinja: {results['kitchen']['items']} stavki")
        else:
            messages.append(f"Kuhinja greska: {results['kitchen']['message']}")

    if results['bar']['items'] > 0:
        if results['bar']['success']:
            messages.append(f"Bar: {results['bar']['items']} stavki")
        else:
            messages.append(f"Bar greska: {results['bar']['message']}")

    if not messages:
        messages.append("Nema stavki za stampu")

    # Overall success
    success = (
        (results['kitchen']['items'] == 0 or results['kitchen']['success']) and
        (results['bar']['items'] == 0 or results['bar']['success'])
    )

    return ApiResponse(
        success=success,
        message=" | ".join(messages),
        data=results
    )


@app.get("/api/printers/status")
def get_printer_status(token_data: dict = Depends(verify_token)):
    """Get status of configured printers"""
    return get_printer().test_printers()


# ============================================================
# Health Check
# ============================================================

@app.get("/api/health")
def health_check():
    """Health check endpoint (no auth required)"""
    return {"status": "ok", "timestamp": datetime.now().isoformat()}


# ============================================================
# Static Files (PWA)
# ============================================================

# Get the directory where this script is located
SCRIPT_DIR = app_paths.bundle_dir()
WAITER_APP_DIR = os.path.join(SCRIPT_DIR, "waiter_app")

# Serve static files (CSS, JS, icons)
if os.path.exists(WAITER_APP_DIR):
    app.mount("/css", StaticFiles(directory=os.path.join(WAITER_APP_DIR, "css")), name="css")
    app.mount("/js", StaticFiles(directory=os.path.join(WAITER_APP_DIR, "js")), name="js")
    app.mount("/icons", StaticFiles(directory=os.path.join(WAITER_APP_DIR, "icons")), name="icons")

    @app.get("/")
    async def serve_app():
        """Serve the waiter PWA"""
        return FileResponse(os.path.join(WAITER_APP_DIR, "index.html"))

    @app.get("/manifest.json")
    async def serve_manifest():
        """Serve PWA manifest"""
        return FileResponse(os.path.join(WAITER_APP_DIR, "manifest.json"))


# ============================================================
# Run Server
# ============================================================

def run_server():
    """Run the API server"""
    import uvicorn
    host = API_CONFIG.get('host', '0.0.0.0')
    port = API_CONFIG.get('port', 8000)
    print(f"Starting Waiter API server on http://{host}:{port}")
    print(f"Waiter app available at http://{host}:{port}/")
    print(f"API docs available at http://{host}:{port}/docs")
    uvicorn.run(app, host=host, port=port)


if __name__ == "__main__":
    run_server()
