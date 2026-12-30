import { useEffect, useMemo, useState } from "react";
import { foldedIncludes } from "@/lib/foldSerbian";
import { useShortcuts } from "@/hooks/useShortcuts";

interface NamedBuyer {
  id: number;
  name: string;
}

interface Options<T extends NamedBuyer> {
  open: boolean;
  buyers: readonly T[];
  /** Called with the buyer currently selected (null = no buyer) when the
   * Enter or the dedicated key is pressed. */
  onConfirm: (buyerId: number | null) => void;
}

/** Type-to-filter selection for a buyer list shown in a modal: "no buyer" is
 * the default, typing narrows the list and selects the first match, and Enter
 * or the secret_action key confirms with whatever is selected. Clicking a row
 * still picks it explicitly. Mark the cancel button with `data-cancel`, so
 * that Enter on it cancels. */
export function useBuyerTypeahead<T extends NamedBuyer>({ open, buyers, onConfirm }: Options<T>) {
  const { matches } = useShortcuts();
  const [filter, setFilter] = useState("");
  const [pickedId, setPickedId] = useState<number | null>(null);

  useEffect(() => {
    if (open) {
      setFilter("");
      setPickedId(null);
    }
  }, [open]);

  const visible = useMemo(() => {
    return filter.trim() ? buyers.filter((b) => foldedIncludes(b.name, filter)) : buyers;
  }, [buyers, filter]);

  const selectedId = filter.trim() ? (visible[0]?.id ?? null) : pickedId;

  useEffect(() => {
    if (!open) return;
    function handler(e: KeyboardEvent) {
      if (e.repeat) return;
      const onCancel = e.target instanceof Element && e.target.closest("[data-cancel]") !== null;
      if ((e.key === "Enter" && !onCancel) || matches(e, "secret_action")) {
        e.preventDefault();
        e.stopPropagation();
        onConfirm(selectedId);
        return;
      }
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.key === "Backspace") {
        e.preventDefault();
        setFilter((f) => f.slice(0, -1));
      } else if (e.key.length === 1) {
        e.preventDefault();
        setFilter((f) => f + e.key);
      }
    }
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [open, matches, onConfirm, selectedId]);

  function pick(id: number | null) {
    setFilter("");
    setPickedId(id);
  }

  return { filter, visible, selectedId, pick };
}
