#!/usr/bin/env python3
"""
Launch script for the Waiter API server.

Usage:
    python run_waiter_api.py

The server will be available at:
    - Waiter App: http://localhost:8000/
    - API Docs:   http://localhost:8000/docs

To access from phones on the same network, use your PC's IP address instead of localhost.
Find your IP with: hostname -I (Linux) or ipconfig (Windows)
"""

from api_server import run_server

if __name__ == "__main__":
    print("=" * 50)
    print("  WAITER API SERVER")
    print("=" * 50)
    print()
    print("To access from phones, use your PC's IP address.")
    print("Find your IP: hostname -I")
    print()
    run_server()
