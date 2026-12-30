import { useState } from "react";
import { inventoryApi, InventoryItem } from "@/api/inventory";
import { OnScreenKeyboard } from "@/components/pos/OnScreenKeyboard";

interface SifraDialogProps {
  onFound: (item: InventoryItem) => void;
  onCancel: () => void;
  showKeyboard: boolean;
}

/** Asks for an item's šifra and hands over the item that has it. Render it
 * only while open. Stays open, with a message, when there is no such item. */
export function SifraDialog({ onFound, onCancel, showKeyboard }: SifraDialogProps) {
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  function change(next: string) {
    setValue(next);
    setError("");
  }

  async function submit() {
    const code = value.trim();
    if (!code || loading) return;
    setLoading(true);
    try {
      const item = await inventoryApi.getBySifra(code);
      if (item) onFound(item);
      else setError(`Нема артикла са шифром ${code}`);
    } catch {
      setError("Грешка при претрази");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm p-4"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-label="Шифра артикла"
        onClick={(e) => e.stopPropagation()}
        className={`w-full rounded-2xl border border-border bg-card shadow-card p-6 space-y-4 ${showKeyboard ? "max-w-xl" : "max-w-xs"}`}
      >
        <label htmlFor="sifra" className="block font-display font-semibold text-foreground">Шифра артикла</label>
        <input
          id="sifra"
          autoFocus
          autoComplete="off"
          value={value}
          onChange={(e) => change(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (!e.repeat) submit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              onCancel();
            }
          }}
          className="w-full touch-target rounded-lg border border-border bg-secondary px-4 py-3 text-center font-mono text-2xl text-foreground focus:outline-none focus:border-primary transition-all"
        />
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {showKeyboard && <OnScreenKeyboard value={value} onChange={change} onEnter={submit} />}
        <div className="flex gap-3">
          <button
            onClick={onCancel}
            className="flex-1 rounded-lg border border-border py-2.5 text-sm font-medium text-muted-foreground hover:bg-muted transition-colors touch-target"
          >
            Откажи
          </button>
          <button
            onClick={submit}
            disabled={!value.trim() || loading}
            className="flex-1 rounded-lg gradient-primary py-2.5 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all disabled:opacity-50 touch-target glow-primary"
          >
            Пронађи
          </button>
        </div>
      </div>
    </div>
  );
}
