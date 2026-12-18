import { useEffect } from "react";

// preventDefault (not just handling the key) matters here: Layout.tsx's own
// Escape listener (jump home / double-Escape logout) checks e.defaultPrevented
// before acting, so a single Escape press only ever does one thing even
// though both listeners sit on window. That only works if this one runs
// first - same-phase listeners on the same target fire in registration
// order, and Layout's mounts once at app start, long before a popup opens
// and registers this one, so without the capture flag below Layout's
// handler would always see defaultPrevented still false and navigate home
// (or log out) a tick before this handler got the chance to set it.
// Capture-phase listeners always run before bubble-phase ones regardless
// of registration order, so this one goes first no matter when it mounted.
export function useEscapeToClose(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    function handler(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.preventDefault();
      onClose();
    }
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [open, onClose]);
}
