import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { X, Search, Building2, User, Users } from "lucide-react";
import { customersApi, Customer } from "@/api/customers";
import { customerDisplayName, customerTaxId, isBudgetUser, SelectedBuyer } from "@/lib/customer";
import { useFeatures } from "@/hooks/useFeatures";

interface CustomerPickerDialogProps {
  open: boolean;
  selected: SelectedBuyer | null;
  onSelect: (buyer: SelectedBuyer) => void;
  onClear: () => void;
  onClose: () => void;
}

type Mode = "list" | "one_time";

export function CustomerPickerDialog({ open, selected, onSelect, onClear, onClose }: CustomerPickerDialogProps) {
  const { features } = useFeatures();
  const [mode, setMode] = useState<Mode>(features.b2b ? "list" : "one_time");
  const [search, setSearch] = useState("");
  const [highlight, setHighlight] = useState(0);
  const [pib, setPib] = useState("");

  useEffect(() => {
    if (open) {
      setMode(features.b2b ? "list" : "one_time");
      setSearch("");
      setHighlight(0);
      setPib("");
    }
  }, [open, features.b2b]);

  const { data: customers = [], isLoading } = useQuery({
    queryKey: ["customers", search],
    queryFn: () => customersApi.list(search || undefined),
    enabled: open && mode === "list" && features.b2b,
    placeholderData: (prev) => prev,
  });

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
    } else if (mode === "list" && customers.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setHighlight((h) => Math.min(h + 1, customers.length - 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setHighlight((h) => Math.max(h - 1, 0));
      } else if (e.key === "Enter") {
        e.preventDefault();
        const c = customers[highlight] ?? customers[0];
        if (c) onSelect({ kind: "customer", customer: c });
      }
    }
  }

  if (!open) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[60] flex items-center justify-center bg-background/80 backdrop-blur-sm p-4"
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
      >
        <motion.div
          initial={{ scale: 0.95, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.95, opacity: 0 }}
          transition={{ type: "spring", bounce: 0.2 }}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={handleKeyDown}
          className="w-full max-w-lg rounded-2xl border border-border bg-card shadow-card overflow-hidden max-h-[85vh] flex flex-col"
        >
          <div className="flex items-center justify-between border-b border-border px-6 py-4 shrink-0">
            <h2 className="text-lg font-bold text-foreground font-display">Изабери купца</h2>
            <button onClick={onClose} className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
              <X className="h-5 w-5" />
            </button>
          </div>

          {features.b2b && (
            <div className="flex gap-2 px-6 pt-4 shrink-0">
              <button
                onClick={() => setMode("list")}
                className={`flex-1 rounded-lg py-2 text-sm font-medium transition-all ${mode === "list" ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground hover:bg-muted"}`}
              >
                Из листе
              </button>
              <button
                onClick={() => setMode("one_time")}
                className={`flex-1 rounded-lg py-2 text-sm font-medium transition-all ${mode === "one_time" ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground hover:bg-muted"}`}
              >
                Једнократни купац
              </button>
            </div>
          )}

          {mode === "list" ? (
            <>
              <div className="relative px-6 pt-4 shrink-0">
                <Search className="absolute left-9 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <input
                  autoFocus
                  type="text"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setHighlight(0);
                  }}
                  onKeyDown={handleKeyDown}
                  placeholder="Претрага по имену или фирми..."
                  className="w-full rounded-lg border border-border bg-secondary pl-10 pr-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors touch-target"
                />
              </div>

              <div className="flex-1 overflow-auto px-6 py-4 space-y-1">
                {isLoading && <p className="text-center py-8 text-sm text-muted-foreground">Учитавање...</p>}
                {!isLoading && customers.length === 0 && (
                  <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
                    <Users className="h-10 w-10 mb-2 opacity-30" />
                    <p className="text-sm">Нема купаца</p>
                  </div>
                )}
                {customers.map((c, idx) => {
                  const taxId = customerTaxId(c);
                  const isSelected = selected?.kind === "customer" && selected.customer.id === c.id;
                  return (
                    <button
                      key={c.id}
                      onClick={() => onSelect({ kind: "customer", customer: c })}
                      onMouseEnter={() => setHighlight(idx)}
                      className={`w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors ${
                        isSelected
                          ? "bg-primary/20 border border-primary"
                          : idx === highlight
                          ? "bg-secondary/80"
                          : "hover:bg-secondary/50"
                      }`}
                    >
                      <div className={`h-7 w-7 rounded-full flex items-center justify-center shrink-0 ${c.is_company ? "bg-primary/20" : "bg-secondary"}`}>
                        {c.is_company ? <Building2 className="h-3.5 w-3.5 text-primary" /> : <User className="h-3.5 w-3.5 text-muted-foreground" />}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="font-medium text-foreground truncate">{customerDisplayName(c)}</p>
                          {isBudgetUser(c) && (
                            <span className="shrink-0 bg-primary/15 text-primary text-[10px] rounded px-1.5 py-0.5">Буџетски</span>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground font-mono">
                          {taxId.label}: {taxId.value || "—"} {c.city ? `· ${c.city}` : ""}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="px-6 py-4 space-y-3">
              <label className="text-xs text-muted-foreground mb-1 block">ПИБ купца</label>
              <input
                autoFocus
                type="text"
                value={pib}
                onChange={(e) => setPib(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && pib.trim()) onSelect({ kind: "one_time", pib: pib.trim() });
                }}
                placeholder="ПИБ број..."
                className="w-full rounded-lg border border-border bg-secondary px-4 py-3 font-mono text-lg text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-all"
              />
              <p className="text-xs text-muted-foreground">
                Нема потребе да уносите остале податке — купац се не чува у листу купаца.
              </p>
              <button
                onClick={() => pib.trim() && onSelect({ kind: "one_time", pib: pib.trim() })}
                disabled={!pib.trim()}
                className="w-full touch-target rounded-lg gradient-primary py-3 text-sm font-bold text-primary-foreground transition-all hover:opacity-90 disabled:opacity-30 disabled:cursor-not-allowed glow-primary"
              >
                Потврди
              </button>
            </div>
          )}

          <div className="flex gap-3 border-t border-border px-6 py-4 shrink-0">
            {selected && (
              <button
                onClick={onClear}
                className="flex-1 rounded-lg border border-border py-2.5 text-sm font-medium text-destructive hover:bg-destructive/10 transition-colors touch-target"
              >
                Уклони купца
              </button>
            )}
            <button
              onClick={onClose}
              className="flex-1 rounded-lg border border-border py-2.5 text-sm font-medium text-muted-foreground hover:bg-muted transition-colors touch-target"
            >
              Откажи
            </button>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
