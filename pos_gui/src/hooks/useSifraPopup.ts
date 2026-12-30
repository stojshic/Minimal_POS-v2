import { useCallback, useEffect, useState } from "react";

/** Opens the "Шифра артикла" popup on Enter when nothing has the focus - the
 * search box calls show() itself for an Enter while it is empty. Never opens
 * over another dialog. */
export function useSifraPopup(search: string) {
  const [open, setOpen] = useState(false);
  const show = useCallback(() => {
    if (!document.querySelector(".fixed.inset-0")) setOpen(true);
  }, []);
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    function handler(e: KeyboardEvent) {
      if (e.key !== "Enter" || e.repeat || e.defaultPrevented) return;
      if (e.target === document.body && !search.trim()) {
        e.preventDefault();
        show();
      }
    }
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [search, show]);

  return { open, show, close };
}
