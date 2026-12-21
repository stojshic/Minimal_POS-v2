import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";

interface QuantityPromptDialogProps {
  /** Name of the item the quantity is for, or null when the dialog
   * should be closed. */
  label: string | null;
  /** Pre-fills the input with an existing quantity (e.g. editing a cart
   * line) instead of always starting from 1 (adding a new item). */
  initialQuantity?: number;
  onConfirm: (quantity: number) => void;
  onCancel: () => void;
}

// Keyboard-mode-only: Enter adds the top match/selected tile, then this
// asks "how many" instead of silently assuming 1. Also reused for editing
// an existing cart/order line's quantity by number tap, with
// initialQuantity set. Supports fractional quantities (e.g. 0.5 - selling
// half a portion) since quantities are floats end to end. The input starts
// selected (not just focused) so the first digit typed overwrites the
// default instead of appending to it ("51" instead of "5").
export function QuantityPromptDialog({ label, initialQuantity, onConfirm, onCancel }: QuantityPromptDialogProps) {
  const [value, setValue] = useState("1");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!label) return;
    setValue(String(initialQuantity ?? 1));
    // Deferred to the next frame: select() right here would run before
    // React has painted the "1" we just set (both happen in the same
    // commit), so it'd select whatever stale text was left over from the
    // last time this dialog was open instead - which the browser then
    // silently drops the moment the "1" actually lands, leaving the
    // cursor merely placed (not selecting anything) and digits appending.
    const id = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => cancelAnimationFrame(id);
  }, [label]);

  if (!label) return null;

  function submit() {
    const qty = parseFloat(value);
    if (!qty || qty <= 0) return;
    onConfirm(qty);
  }

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm p-4"
        onClick={onCancel}
      >
        <motion.div
          initial={{ scale: 0.95, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.95, opacity: 0 }}
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-xs rounded-2xl border border-border bg-card shadow-card p-6 space-y-4"
        >
          <div>
            <p className="text-sm text-muted-foreground">Количина за</p>
            <p className="font-display font-semibold text-foreground truncate">{label}</p>
          </div>
          <input
            ref={inputRef}
            type="text"
            inputMode="decimal"
            value={value}
            onChange={(e) => {
              const cleaned = e.target.value.replace(/[^0-9.]/g, "");
              // Only the first "." counts as the decimal point - strip the rest.
              const firstDot = cleaned.indexOf(".");
              setValue(
                firstDot === -1
                  ? cleaned
                  : cleaned.slice(0, firstDot + 1) + cleaned.slice(firstDot + 1).replace(/\./g, "")
              );
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                submit();
              } else if (e.key === "Escape") {
                e.preventDefault();
                onCancel();
              }
            }}
            className="w-full touch-target rounded-lg border border-border bg-secondary px-4 py-3 text-center font-mono text-2xl text-foreground focus:outline-none focus:border-primary transition-all"
          />
          <div className="flex gap-3">
            <button
              onClick={onCancel}
              className="flex-1 rounded-lg border border-border py-2.5 text-sm font-medium text-muted-foreground hover:bg-muted transition-colors touch-target"
            >
              Откажи
            </button>
            <button
              onClick={submit}
              className="flex-1 rounded-lg gradient-primary py-2.5 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all touch-target glow-primary"
            >
              {initialQuantity !== undefined ? "Потврди" : "Додај"}
            </button>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
