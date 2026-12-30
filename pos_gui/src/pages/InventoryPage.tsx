import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { Plus, Search, Edit2, Trash2, X, Check, Package, SlidersHorizontal, History } from "lucide-react";
import { inventoryApi, InventoryItem, Category } from "@/api/inventory";
import { PriceHistoryDialog } from "@/components/PriceHistoryDialog";
import { fmtDate } from "@/lib/format";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { useFeatures } from "@/hooks/useFeatures";
import { usePagedCount } from "@/hooks/usePagedCount";
import { ShowMoreButton } from "@/components/ShowMoreButton";

function fmt(n: number) {
  return (n || 0).toLocaleString("sr-RS", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

interface ItemFormData {
  item: string;
  price: string;
  quantity: string;
  barcode: string;
  sifra: string;
  category_id: string;
  vat_rate: string;
}

const emptyForm: ItemFormData = { item: "", price: "", quantity: "", barcode: "", sifra: "", category_id: "", vat_rate: "20" };

function ItemDialog({
  open, onClose, onSave, initial, categories,
}: {
  open: boolean;
  onClose: () => void;
  onSave: (data: Partial<InventoryItem>) => Promise<void>;
  initial?: InventoryItem | null;
  categories: Category[];
}) {
  const { isAdmin } = useAuth();
  const { features } = useFeatures();
  const [form, setForm] = useState<ItemFormData>(
    initial
      ? { item: initial.item, price: String(initial.price), quantity: String(initial.quantity), barcode: initial.barcode || "", sifra: initial.sifra || "", category_id: String(initial.category_id || ""), vat_rate: String((initial.vat_rate ?? 0.20) * 100) }
      : emptyForm
  );
  const [loading, setLoading] = useState(false);

  function set(field: keyof ItemFormData, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      await onSave({
        item: form.item,
        price: parseFloat(form.price) || 0,
        quantity: parseInt(form.quantity) || 0,
        // Editing an existing item must send "" through when the field was
        // cleared, so the backend can tell "cleared" apart from "untouched"
        // (and clear it) - omitting it here would just leave the old value.
        // Adding a new item has no old value to preserve, so an empty field
        // is simply left out.
        barcode: initial ? form.barcode : (form.barcode || undefined),
        sifra: initial ? form.sifra.trim() : (form.sifra.trim() || undefined),
        category_id: form.category_id ? parseInt(form.category_id) : undefined,
        // Backend/DB store vat_rate as a fraction (0.20), but the select
        // above works in whole percent (20/10/0) for the user - convert here.
        vat_rate: (parseFloat(form.vat_rate) || 20) / 100,
      });
      onClose();
    } finally {
      setLoading(false);
    }
  }

  if (!open) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm p-4"
        onClick={onClose}
      >
        <motion.div
          initial={{ scale: 0.95, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.95, opacity: 0 }}
          transition={{ type: "spring", bounce: 0.2 }}
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-md rounded-2xl border border-border bg-card shadow-card overflow-hidden"
        >
          <div className="flex items-center justify-between border-b border-border px-6 py-4">
            <h2 className="text-lg font-bold text-foreground font-display">
              {initial ? "Измени артикал" : "Нови артикал"}
            </h2>
            <button onClick={onClose} className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
              <X className="h-5 w-5" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-6 space-y-4">
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Назив *</label>
              <input value={form.item} onChange={(e) => set("item", e.target.value)} required autoFocus
                className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors" />
            </div>
            <div className={features.quantities ? "grid grid-cols-2 gap-3" : ""}>
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Цена (РСД) *</label>
                <input type="number" step="0.01" value={form.price} onChange={(e) => set("price", e.target.value)} required
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors font-mono" />
              </div>
              {features.quantities && (
                <div>
                  <label className="text-xs text-muted-foreground mb-1 block">
                    Количина {!isAdmin && <span className="text-muted-foreground/70">(само администратор)</span>}
                  </label>
                  <input type="number" value={form.quantity} onChange={(e) => set("quantity", e.target.value)}
                    disabled={!isAdmin}
                    className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors font-mono disabled:opacity-60 disabled:cursor-not-allowed" />
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="item-sifra" className="text-xs text-muted-foreground mb-1 block">Шифра</label>
                <input id="item-sifra" value={form.sifra} onChange={(e) => set("sifra", e.target.value)}
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors font-mono" />
              </div>
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Баркод</label>
                <input value={form.barcode} onChange={(e) => set("barcode", e.target.value)}
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors font-mono" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">ПДВ %</label>
                <select value={form.vat_rate} onChange={(e) => set("vat_rate", e.target.value)}
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors">
                  <option value="20">20%</option>
                  <option value="10">10%</option>
                  <option value="0">0%</option>
                </select>
              </div>
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Категорија</label>
                <select value={form.category_id} onChange={(e) => set("category_id", e.target.value)}
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors">
                  <option value="">— Без категорије —</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>{c.icon} {c.name}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex gap-3 pt-2">
              <button type="button" onClick={onClose}
                className="flex-1 rounded-lg border border-border py-2.5 text-sm font-medium text-muted-foreground hover:bg-muted transition-colors touch-target">
                Откажи
              </button>
              <button type="submit" disabled={loading}
                className="flex-1 rounded-lg gradient-primary py-2.5 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all disabled:opacity-50 glow-primary touch-target">
                {loading ? "Чување..." : <><Check className="h-4 w-4 inline mr-1" />Сачувај</>}
              </button>
            </div>
          </form>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

const REASON_CODES: { value: string; label: string }[] = [
  { value: "correction", label: "Кореkcија грешке" },
  { value: "count", label: "Инвентура" },
  { value: "damage", label: "Оштећење" },
  { value: "theft", label: "Крађа" },
  { value: "expired", label: "Истекао рок" },
  { value: "return_supplier", label: "Повраћај добављачу" },
  { value: "sample", label: "Узорак / Дегустација" },
  { value: "internal_use", label: "Интерна употреба" },
  { value: "other", label: "Остало" },
];

function StockAdjustDialog({
  open, onClose, item,
}: {
  open: boolean;
  onClose: () => void;
  item: InventoryItem | null;
}) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [change, setChange] = useState("");
  const [reason, setReason] = useState("correction");
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(false);

  const adjustMutation = useMutation({
    mutationFn: ({ id, data }: { id: number; data: { quantity_change: number; reason: string; notes?: string } }) =>
      inventoryApi.adjustStock(id, data),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ["inventory-mgmt"] });
      toast({ description: res.message });
      onClose();
    },
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка" }),
  });

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!item) return;
    const qty = parseFloat(change);
    if (isNaN(qty) || qty === 0) {
      toast({ variant: "destructive", description: "Унесите ненулту вредност" });
      return;
    }
    setLoading(true);
    try {
      await adjustMutation.mutateAsync({ id: item.id, data: { quantity_change: qty, reason, notes } });
    } finally {
      setLoading(false);
    }
  }

  // Hooks must be called before any conditional returns
  if (!open || !item) return null;

  const newQty = item.quantity + (parseFloat(change) || 0);

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm p-4"
        onClick={onClose}
      >
        <motion.div
          initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }}
          transition={{ type: "spring", bounce: 0.2 }}
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-sm rounded-2xl border border-border bg-card shadow-card overflow-hidden"
        >
          <div className="flex items-center justify-between border-b border-border px-6 py-4">
            <h2 className="text-lg font-bold text-foreground font-display">Корекција залиха</h2>
            <button onClick={onClose} className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
              <X className="h-5 w-5" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-6 space-y-4">
            <div className="rounded-lg bg-secondary/50 p-3 text-sm">
              <p className="text-muted-foreground text-xs mb-1">Артикал</p>
              <p className="font-medium text-foreground">{item.item}</p>
              <p className="font-mono text-primary mt-1">Тренутна залиха: <strong>{item.quantity}</strong></p>
            </div>

            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Промена количине (+/-) *</label>
              <input
                type="number" step="0.01" value={change}
                onChange={(e) => setChange(e.target.value)}
                autoFocus required
                placeholder="нпр. +10 или -3"
                className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors font-mono"
              />
              {change && !isNaN(parseFloat(change)) && (
                <p className={`text-xs mt-1 font-mono ${newQty < 0 ? "text-destructive" : "text-success"}`}>
                  Нова залиха: {newQty.toFixed(2)}
                </p>
              )}
            </div>

            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Разлог</label>
              <select value={reason} onChange={(e) => setReason(e.target.value)}
                className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors">
                {REASON_CODES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
            </div>

            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Напомена</label>
              <input value={notes} onChange={(e) => setNotes(e.target.value)}
                className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors" />
            </div>

            <div className="flex gap-3 pt-2">
              <button type="button" onClick={onClose}
                className="flex-1 rounded-lg border border-border py-2.5 text-sm font-medium text-muted-foreground hover:bg-muted transition-colors touch-target">
                Откажи
              </button>
              <button type="submit" disabled={loading}
                className="flex-1 rounded-lg gradient-primary py-2.5 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all disabled:opacity-50 glow-primary touch-target">
                {loading ? "Чување..." : <><Check className="h-4 w-4 inline mr-1" />Примени</>}
              </button>
            </div>
          </form>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

function ItemInvoicesDialog({
  open, onClose, item,
}: {
  open: boolean;
  onClose: () => void;
  item: InventoryItem | null;
}) {
  const { data: rows, isLoading } = useQuery({
    queryKey: ["item-invoices", item?.id],
    queryFn: () => inventoryApi.getInvoicesForItem(item!.id),
    enabled: open && item !== null,
  });

  if (!open || !item) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm p-4"
        onClick={onClose}
      >
        <motion.div
          initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }}
          transition={{ type: "spring", bounce: 0.2 }}
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-2xl rounded-2xl border border-border bg-card shadow-card overflow-hidden max-h-[90vh] flex flex-col"
        >
          <div className="flex items-center justify-between border-b border-border px-6 py-4 shrink-0">
            <h2 className="text-lg font-bold text-foreground font-display">Пријемнице - {item.item}</h2>
            <button onClick={onClose} className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="overflow-auto flex-1 p-6">
            <table className="w-full text-sm">
              <thead className="bg-secondary/50 sticky top-0">
                <tr>
                  <th className="text-left px-3 py-2 text-xs font-medium text-muted-foreground">Датум</th>
                  <th className="text-left px-3 py-2 text-xs font-medium text-muted-foreground">Пријемница</th>
                  <th className="text-left px-3 py-2 text-xs font-medium text-muted-foreground">Добављач</th>
                  <th className="text-right px-3 py-2 text-xs font-medium text-muted-foreground">Количина</th>
                  <th className="text-right px-3 py-2 text-xs font-medium text-muted-foreground">Цена</th>
                  <th className="text-right px-3 py-2 text-xs font-medium text-muted-foreground">Укупно</th>
                </tr>
              </thead>
              <tbody>
                {isLoading && (
                  <tr><td colSpan={6} className="text-center py-8 text-muted-foreground text-sm">Учитавање...</td></tr>
                )}
                {!isLoading && (rows?.length ?? 0) === 0 && (
                  <tr><td colSpan={6} className="text-center py-8 text-muted-foreground text-sm">Овај артикал се не налази ни на једној пријемници</td></tr>
                )}
                {!isLoading && rows?.map((r) => (
                  <tr key={r.invoice_id} className="border-t border-border">
                    <td className="px-3 py-2 text-xs text-muted-foreground">{fmtDate(r.date)}</td>
                    <td className="px-3 py-2 text-xs text-foreground font-mono">{r.invoice_number}</td>
                    <td className="px-3 py-2 text-xs text-foreground">{r.supplier || "—"}</td>
                    <td className="px-3 py-2 text-right text-xs">{r.quantity}</td>
                    <td className="px-3 py-2 text-right text-xs font-mono">{fmt(r.price)}</td>
                    <td className="px-3 py-2 text-right text-xs font-mono font-medium">{fmt(r.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

const InventoryPage = () => {
  const { toast } = useToast();
  const { isAdmin } = useAuth();
  const { features } = useFeatures();
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [editItem, setEditItem] = useState<InventoryItem | null | undefined>(undefined); // undefined = closed, null = new
  const [adjustItem, setAdjustItem] = useState<InventoryItem | null>(null);
  const [priceHistoryItem, setPriceHistoryItem] = useState<InventoryItem | null>(null);
  const [invoicesItem, setInvoicesItem] = useState<InventoryItem | null>(null);

  const { data: categories = [] } = useQuery({
    queryKey: ["categories"],
    queryFn: () => inventoryApi.listCategories(),
  });

  const { count, showMore } = usePagedCount(`${categoryId}|${search}`);
  const { data, isLoading } = useQuery({
    queryKey: ["inventory-mgmt", search, categoryId, count],
    queryFn: () =>
      inventoryApi.list({ q: search, category_id: categoryId ? parseInt(categoryId) : null, per_page: count }),
    placeholderData: (prev: any) => prev,
  });

  const items = data?.items ?? [];

  const addMutation = useMutation({
    mutationFn: (d: Partial<InventoryItem>) => inventoryApi.add(d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["inventory-mgmt"] }); toast({ description: "Артикал додат" }); },
    onError: (e: any) => toast({
      variant: "destructive",
      // 409: the šifra is taken - the server says by which item.
      description: e?.response?.status === 409 ? e.response.data.detail : "Грешка при додавању",
    }),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, d }: { id: number; d: Partial<InventoryItem> & { expected_price: number } }) => inventoryApi.update(id, d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["inventory-mgmt"] }); toast({ description: "Артикал измењен" }); },
    onError: (e: any) => {
      // 409: šifra taken, or someone else changed the price - refresh, so reopening shows it.
      const conflict = e?.response?.status === 409;
      if (conflict) qc.invalidateQueries({ queryKey: ["inventory-mgmt"] });
      toast({ variant: "destructive", description: conflict ? e.response.data.detail : "Грешка при измени" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => inventoryApi.delete(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["inventory-mgmt"] }); toast({ description: "Артикал обрисан" }); },
    onError: () => toast({ variant: "destructive", description: "Грешка при брисању" }),
  });

  async function handleSave(d: Partial<InventoryItem>) {
    if (editItem === null) {
      await addMutation.mutateAsync(d);
    } else if (editItem) {
      await updateMutation.mutateAsync({ id: editItem.id, d: { ...d, expected_price: editItem.price } });
    }
  }

  function handleDelete(item: InventoryItem) {
    if (!confirm(`Обриши "${item.item}"?`)) return;
    deleteMutation.mutate(item.id);
  }

  return (
    <div className="flex flex-col h-[calc(100vh-var(--topbar-h,48px))] overflow-hidden p-4 lg:p-6 gap-4">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground font-display">Залихе</h1>
          <p className="text-sm text-muted-foreground">{data?.total ?? 0} артикала</p>
        </div>
        <button
          onClick={() => setEditItem(null)}
          className="flex items-center gap-2 rounded-lg gradient-primary px-4 py-2.5 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all touch-target glow-primary"
        >
          <Plus className="h-4 w-4" />
          Нови артикал
        </button>
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Претрага по имену, шифри или баркоду..."
            className="w-full rounded-lg border border-border bg-card pl-10 pr-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors touch-target"
          />
        </div>
        <select
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          className="rounded-lg border border-border bg-card px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors touch-target sm:w-56"
        >
          <option value="">Све категорије</option>
          {categories.map((c: Category) => (
            <option key={c.id} value={c.id}>{c.icon ? `${c.icon} ` : ""}{c.name}</option>
          ))}
        </select>
      </div>

      <div className="flex-1 overflow-auto rounded-xl border border-border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-secondary/50 sticky top-0">
            <tr>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground">Назив</th>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground hidden sm:table-cell">Шифра</th>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground hidden sm:table-cell">Баркод</th>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground hidden md:table-cell">Категорија</th>
              <th className="text-right px-4 py-3 text-xs font-medium text-muted-foreground">Цена</th>
              {features.quantities && <th className="text-right px-4 py-3 text-xs font-medium text-muted-foreground">Залиха</th>}
              <th className="px-4 py-3 w-36"></th>
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr><td colSpan={features.quantities ? 7 : 6} className="text-center py-8 text-muted-foreground text-sm">Учитавање...</td></tr>
            )}
            {!isLoading && items.length === 0 && (
              <tr>
                <td colSpan={features.quantities ? 7 : 6}>
                  <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
                    <Package className="h-12 w-12 mb-3 opacity-30" />
                    <p className="text-sm">Нема артикала</p>
                  </div>
                </td>
              </tr>
            )}
            {items.map((item) => (
              <tr
                key={item.id}
                className="border-t border-border hover:bg-secondary/30 transition-colors"
              >
                <td className="px-4 py-3 font-medium text-foreground">
                  {features.quantities ? (
                    <button
                      type="button"
                      onClick={() => setInvoicesItem(item)}
                      title="Прикажи пријемнице са овим артиклом"
                      className="hover:text-primary hover:underline transition-colors text-left"
                    >
                      {item.item}
                    </button>
                  ) : (
                    item.item
                  )}
                </td>
                <td className="px-4 py-3 text-foreground font-mono text-xs hidden sm:table-cell">{item.sifra || "—"}</td>
                <td className="px-4 py-3 text-muted-foreground font-mono text-xs hidden sm:table-cell">{item.barcode || "—"}</td>
                <td className="px-4 py-3 text-muted-foreground text-xs hidden md:table-cell">{item.category_name || "—"}</td>
                <td className="px-4 py-3 text-right font-mono font-medium text-primary">{fmt(item.price)}</td>
                {features.quantities && (
                  <td className={`px-4 py-3 text-right font-mono font-medium ${item.quantity <= 0 ? "text-destructive" : item.quantity <= 5 ? "text-warning" : "text-foreground"}`}>
                    {item.quantity}
                  </td>
                )}
                <td className="px-4 py-3">
                  <div className="flex items-center justify-end gap-1">
                    {isAdmin && (
                      <>
                        {features.quantities && (
                          <button onClick={() => setAdjustItem(item)}
                            title="Корекција залиха"
                            className="rounded-md p-1.5 text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors">
                            <SlidersHorizontal className="h-4 w-4" />
                          </button>
                        )}
                        <button onClick={() => setPriceHistoryItem(item)}
                          title="Историја цена"
                          className="rounded-md p-1.5 text-muted-foreground hover:text-foreground hover:bg-muted transition-colors">
                          <History className="h-4 w-4" />
                        </button>
                        <button onClick={() => setEditItem(item)}
                          className="rounded-md p-1.5 text-muted-foreground hover:text-foreground hover:bg-muted transition-colors">
                          <Edit2 className="h-4 w-4" />
                        </button>
                        <button onClick={() => handleDelete(item)}
                          className="rounded-md p-1.5 text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <ShowMoreButton hidden={(data?.total ?? 0) - items.length} onClick={showMore} />
      </div>

      <ItemDialog
        key={editItem?.id ?? "new"}
        open={editItem !== undefined}
        onClose={() => setEditItem(undefined)}
        onSave={handleSave}
        initial={editItem ?? undefined}
        categories={categories}
      />

      {priceHistoryItem && (
        <PriceHistoryDialog item={priceHistoryItem} onClose={() => setPriceHistoryItem(null)} />
      )}

      <StockAdjustDialog
        open={adjustItem !== null}
        onClose={() => setAdjustItem(null)}
        item={adjustItem}
      />

      <ItemInvoicesDialog
        open={invoicesItem !== null}
        onClose={() => setInvoicesItem(null)}
        item={invoicesItem}
      />
    </div>
  );
};

export default InventoryPage;
