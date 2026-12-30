# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Minimal POS v2 is a Point-of-Sale system with a Python/FastAPI backend, SQLite, and a React GUI. It provides inventory management, sales processing, fiscal receipts (Serbian localization), invoices, reports, and refunds for small retail stores.

## Running the Application

```bash
# API + built GUI on http://localhost:8001 (build first: cd pos_gui && npm run build)
python pos_api.py

# Waiter app API (port 8000)
python api_server.py

# GUI dev server (port 8080)
cd pos_gui && npm run dev
```

Default login: `admin` / `admin123`

## Development Setup

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

## Architecture

The codebase follows a three-layer architecture with strict separation of concerns:

### 1. Database Layer (`pos_db_layer.py`)
Repository pattern implementation with SQLite. Contains:
- `InventoryRepository`, `SalesRepository`, `PaymentRepository`, `ReceiptRepository`
- `UserRepository`, `InvoiceRepository`, `RefundRepository`, `CustomerRepository`, `CustomerInvoiceRepository`

All repositories use context managers for connection handling.

### 2. Business Logic Layer (`pos_business_logic.py`)
Pure business logic with no UI dependencies:
- `POSService`: Sales operations, cart management, barcode lookup
- `ReportService`: Inventory and sales reports
- `DailyReportService`: Daily summaries, VAT breakdown, payment reconciliation
- `UserService`: Authentication, user CRUD
- `RefundService`: Refund processing

Services receive repositories via constructor injection.

### 3. API and UI
- `pos_api.py`: FastAPI REST API for the till (port 8001), also serves `pos_gui/dist`
- `api_server.py`: API for the waiter app (port 8000)
- `pos_gui/`: React + TypeScript GUI (pages in `src/pages`, API clients in `src/api`)

The old terminal UI lives outside this repository, in `../Minimal_POS-TUI`.

### Supporting Modules
- `config.py`: Technical configuration only (ports, license server, default categories); never written by the app
- `store_settings.py`: Store settings (name, PIB, printers, fiscal device) read from the database `settings` table
- `receipt_printer.py`: Fiscal receipt generation with QR codes
- `pdf_utils.py`: PDF generation with Serbian font support

## Key Patterns

- **Dependency Injection**: Services instantiated with repository dependencies
- **Dataclasses**: `PaymentInfo`, `SaleResult`, `InvoiceItem` for structured data
- **Type Hints**: Extensive use of `Optional`, `List`, `Dict`, `Tuple`

## Database Schema

SQLite tables: `users`, `inventory`, `sold_items`, `payments`, `receipts`, `invoices`, `refunds`, `customers`

## Branch Structure

- `main`: Stable releases
- `claude`: Active development branch
- `cursor`: Alternative development branch

## Coding Conventions (from CONTRIBUTING.md)

- Follow PEP 8 style guidelines
- Use type hints for function parameters and return values
- Use docstrings for classes and functions
- Commit messages: `feat:`, `fix:`, `docs:`, `style:`, `refactor:`, `test:`, `chore:`
- Branch naming: `feature/<description>`, `bugfix/<description>`, `hotfix/<description>`
