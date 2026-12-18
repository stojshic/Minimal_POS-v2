import { useEffect } from "react";

// preventDefault (not just handling the key) matters here: Layout.tsx's own
// Escape listener (jump home / double-Escape logout) checks e.defaultPrevented
// before acting, so a single Escape press only ever does one thing even
// though both listeners sit on window.
export function useEscapeToClose(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    function handler(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.preventDefault();
      onClose();
    }
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, onClose]);
}
