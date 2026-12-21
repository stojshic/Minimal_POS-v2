import { useEffect } from "react";

function isTextEntryTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target.isContentEditable;
}

// Blocks a curated set of browser-native shortcuts that would otherwise
// interrupt a kiosk POS mid-transaction (reloading, opening Print/Find) or
// collide with this app's own function-key bindings (see useShortcuts/
// ShortcutBindings - F5-F8 are payment methods here, not "reload"/etc.).
// Mounted once near the app root, on the capture phase so it sees the key
// before any other listener - calling preventDefault() here only stops
// the browser's own default action, it never stops the app's own bound
// handlers (Index.tsx, PaymentDialog.tsx, ...) from still running too.
//
// Only shortcuts a web page is actually allowed to intercept are covered
// here. Ctrl+T/W/N (tabs/windows), F11 (fullscreen) and devtools shortcuts
// are reserved by the browser itself and can't be prevented from page JS
// at all - locking those down needs a kiosk-mode browser launch (e.g.
// Chrome --kiosk), not application code.
export function BrowserShortcutGuard() {
  useEffect(() => {
    function handler(e: KeyboardEvent) {
      const ctrlOrCmd = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      const blocked =
        key === "f5" ||
        key === "f1" ||
        key === "f3" ||
        (ctrlOrCmd && key === "p") ||
        (ctrlOrCmd && key === "r") ||
        (ctrlOrCmd && key === "f") ||
        (ctrlOrCmd && key === "g") ||
        // Old browsers treat Backspace outside a text field as "back".
        (key === "backspace" && !isTextEntryTarget(e.target));
      if (blocked) e.preventDefault();
    }
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, []);

  return null;
}
