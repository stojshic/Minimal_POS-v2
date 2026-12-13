"""
Combined entry point for packaging: runs both the retail POS API (port 8001,
also serving the built pos_gui/dist/ frontend) and the waiter API (port 8000,
also serving waiter_app/) in a single process. This is what gets bundled into
a standalone executable, so an installed copy doesn't need Node.js or a
separate Python install at runtime.
"""
import threading
import time
import webbrowser

import pos_api
import api_server


def main():
    threading.Thread(target=pos_api.run_server, daemon=True).start()
    threading.Thread(target=api_server.run_server, daemon=True).start()

    time.sleep(1.5)
    try:
        webbrowser.open("http://localhost:8001")
    except Exception:
        pass

    print("\nMinimalPOS is running. Close this window to stop it.")
    try:
        while True:
            time.sleep(3600)
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
