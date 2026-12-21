"""
Runs both the retail POS API (port 8001, serving pos_gui/dist) and the
waiter API (port 8000, serving waiter_app) in the background, with a system
tray icon as the only visible UI - no console windows.

Unlike the PyInstaller-bundled .exe (run_bundled.py/run_bundled.spec), this
is NOT frozen - it runs directly against this project's own .venv, exactly
like run_all.bat does. That sidesteps PyInstaller's native-extension
bundling issues entirely (bcrypt etc. work exactly as they already do under
run_all.bat, because this literally is the same interpreter and the same
installed packages).

Launch this with pythonw.exe, not python.exe - pythonw has no console
subsystem at all, so nothing is shown, not even a brief flash. See
"Start MinimalPOS.vbs" for a double-clickable launcher that does this.
"""
import os
import subprocess
import sys
import threading
import traceback
import webbrowser

import pystray
from PIL import Image

import pos_api
import api_server

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
APP_URL = "http://localhost:8001"


def _fix_streams_for_windowed_build() -> None:
    """pythonw.exe leaves sys.stdout/stderr as None. uvicorn's own logging
    setup calls .isatty() on stderr while deciding whether to colorize
    output, which crashes instantly on None - give them a real, writable log
    file instead, which doubles as a place to see what's going on."""
    if sys.stdout is not None and sys.stderr is not None:
        return
    log_file = open(os.path.join(SCRIPT_DIR, "app.log"), "a", encoding="utf-8", buffering=1)
    if sys.stdout is None:
        sys.stdout = log_file
    if sys.stderr is None:
        sys.stderr = log_file


_fix_streams_for_windowed_build()


def run_server_safely(name: str, target) -> None:
    """Runs a server's entry point and logs any crash instead of letting it
    vanish - a daemon thread's uncaught exception normally goes to stderr,
    which has nowhere to go with no console window."""
    try:
        target()
    except Exception:
        tb = traceback.format_exc()
        try:
            with open(os.path.join(SCRIPT_DIR, "app.log"), "a", encoding="utf-8") as f:
                f.write(f"\n--- {name} crashed ---\n{tb}")
        except Exception:
            pass


def open_app(icon=None, item=None):
    try:
        webbrowser.open(APP_URL)
    except Exception:
        pass


def quit_app(icon, item):
    icon.stop()
    os._exit(0)


def check_for_updates(icon, item):
    def worker():
        import updater

        try:
            is_newer, local, remote = updater.check()
        except Exception as e:
            icon.notify(f"Провера ажурирања није успела: {e}", "MinimalPOS")
            return

        if not is_newer:
            icon.notify(f"Имате најновију верзију ({local}).", "MinimalPOS")
            return

        icon.notify(f"Преузимам ажурирање {remote}...", "MinimalPOS")
        # updater.py overwrites this installation's own .py files, including
        # the ones this process is currently running - start it as a separate
        # process, then exit this one so nothing holds those files open.
        subprocess.Popen(
            [sys.executable, os.path.join(SCRIPT_DIR, "updater.py"), "--apply"],
            cwd=SCRIPT_DIR,
            creationflags=subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0,
        )
        icon.stop()
        os._exit(0)

    threading.Thread(target=worker, daemon=True).start()


def main():
    threading.Thread(
        target=lambda: run_server_safely("Retail API (8001)", pos_api.run_server), daemon=True
    ).start()
    threading.Thread(
        target=lambda: run_server_safely("Waiter API (8000)", api_server.run_server), daemon=True
    ).start()

    icon_path = os.path.join(SCRIPT_DIR, "pos_gui", "dist", "favicon.ico")
    image = Image.open(icon_path)
    menu = pystray.Menu(
        pystray.MenuItem("Отвори MinimalPOS", open_app, default=True),
        pystray.MenuItem("Провери ажурирања", check_for_updates),
        pystray.MenuItem("Излаз", quit_app),
    )
    pystray.Icon("MinimalPOS", image, "MinimalPOS", menu).run()


if __name__ == "__main__":
    main()
