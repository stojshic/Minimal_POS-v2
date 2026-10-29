import { useState, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";

import { motion } from "framer-motion";
import { Save, Store, Receipt } from "lucide-react";
import { settingsApi } from "@/api/settings";
import { useToast } from "@/hooks/use-toast";

const RECEIPT_CLOSE_KEY = "pos-receipt-close-ms";
export const TOP_SELLERS_LIMIT_KEY = "top-sellers-limit";
export const TOP_SELLERS_LIMIT_DEFAULT = 30;
export const QUICK_AMOUNTS_KEY = "quick-amounts";
export const ALL_BILLS = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
export const QUICK_AMOUNTS_DEFAULT = [500, 1000, 2000, 5000];
const MAX_QUICK_AMOUNTS = 8;

export function getQuickAmounts(): number[] {
  try {
    const stored = localStorage.getItem(QUICK_AMOUNTS_KEY);
    if (stored) return JSON.parse(stored);
  } catch {}
  return QUICK_AMOUNTS_DEFAULT;
}
const RECEIPT_CLOSE_OPTIONS = [
  { value: 2000, label: "2 секунде" },
  { value: 3000, label: "3 секунде" },
  { value: 5000, label: "5 секунди" },
  { value: 10000, label: "10 секунди" },
  { value: 0, label: "Не затварај" },
];

const SettingsPage = () => {
  const { toast } = useToast();
  const [form, setForm] = useState({
    name: "", address: "", pib: "", pfr_number: "", cashier: "",
  });
  const [receiptCloseMs, setReceiptCloseMs] = useState<number>(
    () => parseInt(localStorage.getItem(RECEIPT_CLOSE_KEY) || "3000", 10)
  );
  const [topSellersLimit, setTopSellersLimit] = useState<string>(
    () => localStorage.getItem(TOP_SELLERS_LIMIT_KEY) || String(TOP_SELLERS_LIMIT_DEFAULT)
  );
  const [quickAmounts, setQuickAmounts] = useState<number[]>(() => getQuickAmounts());

  const { data: serverSettings, isLoading } = useQuery({
    queryKey: ["settings"],
    queryFn: () => settingsApi.get(),
  });

  useEffect(() => {
    if (serverSettings) {
      setForm({
        name: serverSettings.name || "",
        address: serverSettings.address || "",
        pib: serverSettings.pib || "",
        pfr_number: serverSettings.pfr_number || "",
        cashier: serverSettings.cashier || "",
      });
    }
  }, [serverSettings]);

  const saveMutation = useMutation({
    mutationFn: () => settingsApi.update(form),
    onSuccess: () => toast({ description: "Подешавања сачувана" }),
    onError: () => toast({ variant: "destructive", description: "Грешка при чувању" }),
  });

  function set(field: string, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  function handleReceiptCloseChange(ms: number) {
    setReceiptCloseMs(ms);
    localStorage.setItem(RECEIPT_CLOSE_KEY, String(ms));
  }

  function handleToggleBill(bill: number) {
    const enabled = quickAmounts.includes(bill);
    let next: number[];
    if (enabled) {
      next = quickAmounts.filter((b) => b !== bill);
    } else {
      if (quickAmounts.length >= MAX_QUICK_AMOUNTS) return;
      next = [...ALL_BILLS.filter((b) => quickAmounts.includes(b) || b === bill)];
    }
    setQuickAmounts(next);
    localStorage.setItem(QUICK_AMOUNTS_KEY, JSON.stringify(next));
  }

  function handleTopSellersLimitChange(raw: string) {
    setTopSellersLimit(raw);
    const n = parseInt(raw, 10);
    if (!isNaN(n) && n >= 1 && n <= 200) {
      localStorage.setItem(TOP_SELLERS_LIMIT_KEY, String(n));
    }
  }

  return (
    <div className="flex flex-col h-[calc(100vh-48px)] overflow-auto p-4 lg:p-6 gap-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground font-display">Подешавања</h1>
        <p className="text-sm text-muted-foreground">Конфигурација продавнице</p>
      </div>

      {isLoading ? (
        <p className="text-muted-foreground text-sm">Учитавање...</p>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Store settings */}
          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}
            className="rounded-xl border border-border bg-card p-5 shadow-card">
            <div className="flex items-center gap-2 mb-5">
              <Store className="h-4 w-4 text-primary" />
              <h3 className="font-semibold text-foreground">Подаци о продавници</h3>
            </div>
            <div className="space-y-4">
              {[
                { field: "name", label: "Назив продавнице" },
                { field: "address", label: "Адреса" },
                { field: "pib", label: "ПИБ" },
                { field: "pfr_number", label: "Број ПФР" },
                { field: "cashier", label: "Подразумевани касир" },
              ].map(({ field, label }) => (
                <div key={field}>
                  <label className="text-xs text-muted-foreground mb-1 block">{label}</label>
                  <input
                    value={(form as any)[field]}
                    onChange={(e) => set(field, e.target.value)}
                    className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors touch-target"
                  />
                </div>
              ))}
            </div>
            <button
              onClick={() => saveMutation.mutate()}
              disabled={saveMutation.isPending}
              className="mt-5 w-full flex items-center justify-center gap-2 rounded-lg gradient-primary py-3 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all disabled:opacity-50 glow-primary touch-target"
            >
              <Save className="h-4 w-4" />
              {saveMutation.isPending ? "Чување..." : "Сачувај подешавања"}
            </button>
          </motion.div>

          {/* POS behaviour */}
          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}
            className="rounded-xl border border-border bg-card p-5 shadow-card">
            <div className="flex items-center gap-2 mb-5">
              <Receipt className="h-4 w-4 text-primary" />
              <h3 className="font-semibold text-foreground">POS подешавања</h3>
            </div>
            <div className="space-y-5">
              <div>
                <label className="text-xs text-muted-foreground mb-2 block">
                  Аутоматско затварање рачуна
                </label>
                <div className="grid grid-cols-1 gap-2">
                  {RECEIPT_CLOSE_OPTIONS.map(({ value, label }) => (
                    <button
                      key={value}
                      onClick={() => handleReceiptCloseChange(value)}
                      className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-sm font-medium transition-all touch-target ${
                        receiptCloseMs === value
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border bg-secondary/30 text-foreground hover:bg-secondary"
                      }`}
                    >
                      {label}
                      {receiptCloseMs === value && <span className="ml-auto text-xs text-primary font-normal">Активно</span>}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-xs text-muted-foreground mb-1 block">
                  🔥 Број артикала у „Најпродаваније"
                </label>
                <p className="text-xs text-muted-foreground/70 mb-2">
                  Закачени артикли нису укључени у овај број — увек се приказују на врху.
                </p>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={topSellersLimit}
                  onChange={(e) => handleTopSellersLimitChange(e.target.value)}
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors touch-target"
                  placeholder="30"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs text-muted-foreground">Брзи износи (новчанице)</label>
                  <span className={`text-xs font-medium ${quickAmounts.length >= MAX_QUICK_AMOUNTS ? "text-destructive" : "text-muted-foreground"}`}>
                    {quickAmounts.length}/{MAX_QUICK_AMOUNTS}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground/70 mb-2">
                  Видљиви на екрану плаћања. Максимум {MAX_QUICK_AMOUNTS}.
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {ALL_BILLS.map((bill) => {
                    const active = quickAmounts.includes(bill);
                    const disabled = !active && quickAmounts.length >= MAX_QUICK_AMOUNTS;
                    return (
                      <button
                        key={bill}
                        onClick={() => handleToggleBill(bill)}
                        disabled={disabled}
                        className={`rounded-lg border px-3 py-2.5 text-sm font-mono font-medium transition-all touch-target ${
                          active
                            ? "border-primary bg-primary/10 text-primary"
                            : disabled
                            ? "border-border bg-secondary/10 text-muted-foreground/40 cursor-not-allowed"
                            : "border-border bg-secondary/30 text-foreground hover:bg-secondary"
                        }`}
                      >
                        {bill.toLocaleString("sr-RS")}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </div>
  );
};

export default SettingsPage;
