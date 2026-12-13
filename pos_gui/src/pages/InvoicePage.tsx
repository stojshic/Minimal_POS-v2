import { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Plus, Trash2, FileText, Search, History, X } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invoicesApi, InvoiceHeader } from "@/api/invoices";
import { inventoryApi, InventoryItem as InventoryApiItem } from "@/api/inventory";
import { suppliersApi, Supplier } from "@/api/suppliers";
import { useToast } from "@/hooks/use-toast";
import { DatePicker } from "@/components/ui/date-picker";

function InvoiceDetailsDialog({ invoiceId, onClose }: { invoiceId: number | null; onClose: () => void }) {
  const { data, isLoading } = useQuery({
    queryKey: ["invoice-details", invoiceId],
    queryFn: () => invoicesApi.get(invoiceId!),
    enabled: invoiceId !== null,
  });

  if (invoiceId === null) return null;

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
          className="w-full max-w-lg rounded-2xl border border-border bg-card shadow-card overflow-hidden"
        >
          <div className="flex items-center justify-between border-b border-border px-6 py-4">
            <h2 className="text-lg font-bold text-foreground font-display">
              Фактура {data?.header.invoice ?? ""}
            </h2>
            <button onClick={onClose} className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
              <X className="h-5 w-5" />
            </button>
          </div>
          <div className="p-6">
            {isLoading && <p className="text-sm text-muted-foreground text-center py-8">Учитавање...</p>}
            {data && (
              <>
                <p className="text-xs text-muted-foreground mb-4">
                  {data.header.date} {data.header.time}
                  {data.header.supplier && <> &middot; Добављач: {data.header.supplier}</>}
                </p>
                <div className="rounded-lg border border-border overflow-hidden">
                  <table className="w-full text-sm">
                    <thead className="bg-secondary/50">
                      <tr>
                        <th className="text-left px-3 py-2 text-xs font-medium text-muted-foreground">Назив</th>
                        <th className="text-right px-3 py-2 text-xs font-medium text-muted-foreground">Кол.</th>
                        <th className="text-right px-3 py-2 text-xs font-medium text-muted-foreground">Цена</th>
                        <th className="text-right px-3 py-2 text-xs font-medium text-muted-foreground">Укупно</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.items.map((it) => (
                        <tr key={it.id} className="border-t border-border">
                          <td className="px-3 py-2">{it.item}</td>
                          <td className="px-3 py-2 text-right font-mono">{it.quantity}</td>
                          <td className="px-3 py-2 text-right font-mono">{it.price.toLocaleString("sr-RS")}</td>
                          <td className="px-3 py-2 text-right font-mono font-medium text-primary">{it.total.toLocaleString("sr-RS")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex justify-end mt-4">
                  <p className="font-mono text-lg font-bold text-foreground">
                    {data.total.toLocaleString("sr-RS")} <span className="text-sm text-muted-foreground">РСД</span>
                  </p>
                </div>
              </>
            )}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

function InvoiceHistoryTab() {
  const [openId, setOpenId] = useState<number | null>(null);
  const { data: invoices = [], isLoading } = useQuery({
    queryKey: ["invoices"],
    queryFn: () => invoicesApi.list(),
  });

  const sorted = [...invoices].sort((a, b) => b.id - a.id);

  return (
    <div className="flex-1 overflow-auto rounded-xl border border-border bg-card">
      <table className="w-full text-sm">
        <thead className="bg-secondary/50 sticky top-0">
          <tr>
            <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground">Број фактуре</th>
            <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground">Добављач</th>
            <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground">Датум</th>
            <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground">Време</th>
          </tr>
        </thead>
        <tbody>
          {isLoading && (
            <tr><td colSpan={4} className="text-center py-8 text-muted-foreground text-sm">Учитавање...</td></tr>
          )}
          {!isLoading && sorted.length === 0 && (
            <tr>
              <td colSpan={4}>
                <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
                  <History className="h-12 w-12 mb-3 opacity-30" />
                  <p className="text-sm">Нема сачуваних фактура</p>
                </div>
              </td>
            </tr>
          )}
          {sorted.map((inv: InvoiceHeader, idx: number) => (
            <motion.tr
              key={inv.id}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: idx * 0.02 }}
              onClick={() => setOpenId(inv.id)}
              className="border-t border-border hover:bg-secondary/30 transition-colors cursor-pointer"
            >
              <td className="px-4 py-3 font-mono font-medium text-foreground">{inv.invoice}</td>
              <td className="px-4 py-3 text-muted-foreground">{inv.supplier || "—"}</td>
              <td className="px-4 py-3 text-muted-foreground">{inv.date}</td>
              <td className="px-4 py-3 text-muted-foreground">{inv.time}</td>
            </motion.tr>
          ))}
        </tbody>
      </table>
      <InvoiceDetailsDialog invoiceId={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}

interface InvoiceItem {
  id: string;
  barcode: string;
  name: string;
  quantity: number;
  purchasePrice: number;
  vatRate: number;
  rabat: number;
  sellingPrice: number;
}

function computeSellingPrice(purchasePrice: number, rabat: number, vatRate: number): number {
  return purchasePrice * (1 + rabat / 100) * (1 + vatRate / 100);
}

function computeRabatFromSellingPrice(sellingPrice: number, purchasePrice: number, vatRate: number): number {
  if (!purchasePrice) return 0;
  return (sellingPrice / (1 + vatRate / 100) / purchasePrice - 1) * 100;
}

// Plain number field with no spinner arrows (ПДВ keeps its normal <select>).
const NUMBER_INPUT_CLASS =
  "w-full bg-transparent text-right text-foreground focus:outline-none font-mono " +
  "[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none";

const InvoicePage = () => {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [tab, setTab] = useState<"new" | "history">("new");
  const [items, setItems] = useState<InvoiceItem[]>([]);
  const [supplier, setSupplier] = useState("");
  const [supplierResults, setSupplierResults] = useState<Supplier[] | null>(null);
  const [newSupplierForm, setNewSupplierForm] = useState<{ name: string; phone: string; notes: string } | null>(null);
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().split("T")[0]);
  const [searchTerm, setSearchTerm] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<InventoryApiItem[] | null>(null);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [pendingFocusItemId, setPendingFocusItemId] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  type RowField = "qty" | "purchase" | "vat" | "rabat" | "sell";
  const ROW_FIELD_ORDER: RowField[] = ["qty", "purchase", "vat", "rabat", "sell"];
  const fieldRefs = useRef<Record<string, HTMLInputElement | HTMLSelectElement | null>>({});

  function setFieldRef(itemId: string, field: RowField) {
    return (el: HTMLInputElement | HTMLSelectElement | null) => {
      fieldRefs.current[`${itemId}:${field}`] = el;
    };
  }

  function focusField(itemId: string, field: RowField) {
    const el = fieldRefs.current[`${itemId}:${field}`];
    el?.focus();
    if (el instanceof HTMLInputElement) el.select();
  }

  // Keyboard-only row flow: after adding an item, focus its Количина field;
  // Enter there walks Набавна -> ПДВ -> Рабат -> Продајна, then back to
  // search so the next item can be added without ever touching the mouse.
  useEffect(() => {
    if (!pendingFocusItemId) return;
    focusField(pendingFocusItemId, "qty");
    setPendingFocusItemId(null);
  }, [pendingFocusItemId]);

  function handleRowFieldEnter(e: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement>, itemId: string, field: RowField) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const next = ROW_FIELD_ORDER[ROW_FIELD_ORDER.indexOf(field) + 1];
    if (next) focusField(itemId, next);
    else searchInputRef.current?.focus();
  }

  const saveMutation = useMutation({
    mutationFn: () =>
      invoicesApi.create({
        invoice_number: invoiceNumber || `FAK-${Date.now()}`,
        supplier: supplier || undefined,
        items: items.map((i) => ({
          item_name: i.name,
          price: i.sellingPrice || i.purchasePrice,
          quantity: i.quantity,
          barcode: i.barcode || undefined,
          vat_rate: i.vatRate / 100,
        })),
      }),
    onSuccess: () => {
      toast({ description: "Фактура сачувана и залихе ажуриране" });
      setItems([]); setSupplier(""); setSupplierResults(null); setInvoiceNumber("");
      qc.invalidateQueries({ queryKey: ["invoices"] });
    },
    onError: (e: any) =>
      toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка при чувању" }),
  });

  const createSupplierMutation = useMutation({
    mutationFn: (d: { name: string; phone: string; notes: string }) => suppliersApi.create(d),
    onSuccess: (created) => {
      qc.invalidateQueries({ queryKey: ["suppliers"] });
      setSupplier(created.name);
      setSupplierResults(null);
      setNewSupplierForm(null);
      toast({ description: "Добављач додат" });
    },
    onError: (e: any) =>
      toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка при додавању добављача" }),
  });

  // Live search-as-you-type for the supplier field, same pattern as article
  // search below - shows matches, and offers "add new" when nothing matches.
  useEffect(() => {
    const term = supplier.trim();
    if (!term) {
      setSupplierResults(null);
      return;
    }
    let cancelled = false;
    const handle = setTimeout(async () => {
      try {
        const results = await suppliersApi.list(term);
        if (!cancelled) setSupplierResults(results ?? []);
      } catch {
        // silent - the field still works as plain free text if the lookup fails
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [supplier]);

  const supplierExactMatch = (supplierResults ?? []).some(
    (s) => s.name.toLowerCase() === supplier.trim().toLowerCase()
  );

  const addItem = () => {
    setItems((prev) => [
      ...prev,
      { id: Date.now().toString(), barcode: "", name: "", quantity: 1, purchasePrice: 0, vatRate: 20, rabat: 0, sellingPrice: 0 },
    ]);
  };

  const updateItem = (id: string, field: keyof InvoiceItem, value: string | number) => {
    setItems((prev) => prev.map((item) => (item.id === id ? { ...item, [field]: value } : item)));
  };

  const setPurchasePrice = (id: string, value: number) => {
    setItems((prev) => prev.map((item) =>
      item.id === id ? { ...item, purchasePrice: value, sellingPrice: computeSellingPrice(value, item.rabat, item.vatRate) } : item
    ));
  };

  const setRabat = (id: string, value: number) => {
    setItems((prev) => prev.map((item) =>
      item.id === id ? { ...item, rabat: value, sellingPrice: computeSellingPrice(item.purchasePrice, value, item.vatRate) } : item
    ));
  };

  const setVatRate = (id: string, value: number) => {
    setItems((prev) => prev.map((item) =>
      item.id === id ? { ...item, vatRate: value, sellingPrice: computeSellingPrice(item.purchasePrice, item.rabat, value) } : item
    ));
  };

  const setSellingPrice = (id: string, value: number) => {
    setItems((prev) => prev.map((item) =>
      item.id === id ? { ...item, sellingPrice: value, rabat: computeRabatFromSellingPrice(value, item.purchasePrice, item.vatRate) } : item
    ));
  };

  const removeItem = (id: string) => {
    setItems((prev) => prev.filter((i) => i.id !== id));
  };

  function addFromSearchResult(found: InventoryApiItem) {
    const vatRate = found.vat_rate != null ? found.vat_rate * 100 : 20;
    const newId = Date.now().toString();
    setItems((prev) => [
      ...prev,
      {
        id: newId,
        barcode: found.barcode || "",
        name: found.item,
        quantity: 1,
        purchasePrice: 0,
        vatRate,
        rabat: 0,
        sellingPrice: found.price,
      },
    ]);
    setSearchTerm("");
    setSearchResults(null);
    setHighlightedIndex(0);
    setPendingFocusItemId(newId);
  }

  // Live search-as-you-type: a scanned/typed exact barcode auto-adds right
  // away (unambiguous - no need to show a picker for it); otherwise the
  // dropdown fills in with name matches as the user types.
  useEffect(() => {
    const term = searchTerm.trim();
    if (!term) {
      setSearchResults(null);
      setHighlightedIndex(0);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const handle = setTimeout(async () => {
      try {
        const [barcodeMatch, results] = await Promise.all([
          inventoryApi.getByBarcode(term),
          inventoryApi.search(term),
        ]);
        if (cancelled) return;
        if (barcodeMatch) {
          addFromSearchResult(barcodeMatch);
          return;
        }
        setSearchResults(results ?? []);
        setHighlightedIndex(0);
      } catch {
        if (!cancelled) toast({ variant: "destructive", description: "Грешка при претрази" });
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchTerm]);

  async function handleSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      if (!searchResults || searchResults.length === 0) return;
      e.preventDefault();
      setHighlightedIndex((i) => Math.min(i + 1, searchResults.length - 1));
      return;
    }
    if (e.key === "ArrowUp") {
      if (!searchResults || searchResults.length === 0) return;
      e.preventDefault();
      setHighlightedIndex((i) => Math.max(i - 1, 0));
      return;
    }
    if (e.key !== "Enter") return;
    e.preventDefault();
    const term = searchTerm.trim();
    if (!term) return;

    if (searchResults && searchResults.length > 0) {
      addFromSearchResult(searchResults[highlightedIndex]);
      return;
    }
    // Live search hasn't settled yet (e.g. a fast barcode scanner's Enter
    // arriving before the debounce fires) - check immediately instead.
    try {
      const barcodeMatch = await inventoryApi.getByBarcode(term);
      if (barcodeMatch) {
        addFromSearchResult(barcodeMatch);
        return;
      }
      const results = await inventoryApi.search(term);
      if (results && results.length > 0) {
        addFromSearchResult(results[0]);
      } else {
        setSearchResults([]);
      }
    } catch {
      toast({ variant: "destructive", description: "Грешка при претрази" });
    }
  }

  const total = items.reduce((sum, i) => sum + i.purchasePrice * i.quantity, 0);

  return (
    <div className="flex flex-col h-[calc(100vh-var(--topbar-h,48px))] overflow-hidden p-4 lg:p-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-foreground font-display">Пријем робе</h1>
          <p className="text-sm text-muted-foreground">Унос фактуре од добављача</p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => setTab("new")}
            className={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium transition-colors touch-target ${
              tab === "new" ? "bg-primary text-primary-foreground" : "border border-border text-muted-foreground hover:bg-muted"
            }`}
          >
            <FileText className="h-4 w-4" />
            Нова
          </button>
          <button
            onClick={() => setTab("history")}
            className={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium transition-colors touch-target ${
              tab === "history" ? "bg-primary text-primary-foreground" : "border border-border text-muted-foreground hover:bg-muted"
            }`}
          >
            <History className="h-4 w-4" />
            Историја
          </button>
          {tab === "new" && (
            <button
              onClick={() => saveMutation.mutate()}
              disabled={saveMutation.isPending || items.length === 0}
              className="flex items-center gap-2 rounded-lg gradient-primary px-4 py-2.5 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all touch-target glow-primary disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <FileText className="h-4 w-4" />
              {saveMutation.isPending ? "Чување..." : "Сачувај"}
            </button>
          )}
        </div>
      </div>

      {tab === "history" ? (
        <InvoiceHistoryTab />
      ) : (
      <>
      {/* Invoice details */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
        <div>
          <label className="text-xs text-muted-foreground mb-1 block">Број фактуре</label>
          <input
            type="text"
            value={invoiceNumber}
            onChange={(e) => setInvoiceNumber(e.target.value)}
            placeholder="ФАК-001"
            className="w-full rounded-lg border border-border bg-card px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors touch-target"
          />
        </div>
        <div className="relative">
          <label className="text-xs text-muted-foreground mb-1 block">Добављач</label>
          <input
            type="text"
            value={supplier}
            onChange={(e) => setSupplier(e.target.value)}
            placeholder="Назив добављача"
            className="w-full rounded-lg border border-border bg-card px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors touch-target"
          />
          {supplierResults !== null && (
            <div className="absolute z-20 mt-1 w-full max-h-60 overflow-auto rounded-lg border border-border bg-card shadow-card py-1">
              {supplierResults.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => { setSupplier(s.name); setSupplierResults(null); }}
                  className="w-full flex items-center justify-between gap-3 px-3 py-2 text-sm text-left text-foreground hover:bg-secondary/50 transition-colors"
                >
                  <span className="flex-1 min-w-0 truncate">{s.name}</span>
                  {s.phone && <span className="shrink-0 font-mono text-xs text-muted-foreground">{s.phone}</span>}
                </button>
              ))}
              {!supplierExactMatch && supplier.trim() && (
                <button
                  type="button"
                  onClick={() => setNewSupplierForm({ name: supplier.trim(), phone: "", notes: "" })}
                  className="w-full flex items-center gap-2 px-3 py-2 text-sm text-left text-primary hover:bg-secondary/50 transition-colors"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Додај добављача "{supplier.trim()}"
                </button>
              )}
            </div>
          )}
        </div>
        <div>
          <label className="text-xs text-muted-foreground mb-1 block">Датум</label>
          <DatePicker value={invoiceDate} onChange={setInvoiceDate} className="w-full" />
        </div>
      </div>

      {/* Search product - live results as you type; ↑/↓ moves the highlight,
          Enter adds the highlighted (or first) match, an exact barcode adds instantly. */}
      <div className="relative mb-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            onKeyDown={handleSearchKeyDown}
            placeholder="Претрага артикла или баркод..."
            className="w-full rounded-lg border border-border bg-card pl-10 pr-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors touch-target"
          />
          {searchResults !== null && (
            <div className="absolute z-20 mt-1 w-full max-h-80 overflow-auto rounded-lg border border-border bg-card shadow-card py-1">
              {searchResults.length === 0 && !searching && (
                <p className="px-3 py-2 text-sm text-muted-foreground">Артикал није пронађен</p>
              )}
              {searchResults.map((r, idx) => (
                <button
                  key={r.id}
                  onClick={() => addFromSearchResult(r)}
                  onMouseEnter={() => setHighlightedIndex(idx)}
                  className={`w-full flex items-center justify-between gap-3 px-3 py-2 text-sm text-left transition-colors ${
                    idx === highlightedIndex ? "bg-primary/15 text-foreground" : "text-foreground hover:bg-secondary/50"
                  }`}
                >
                  <span className="flex-1 min-w-0 truncate">{r.item}</span>
                  {r.barcode && <span className="shrink-0 font-mono text-xs text-muted-foreground">{r.barcode}</span>}
                  <span className="shrink-0 font-mono text-xs text-primary">{r.price.toLocaleString("sr-RS")} РСД</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Items table */}
      <div className="flex-1 overflow-auto rounded-xl border border-border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-secondary/50 sticky top-0">
            <tr>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground">Баркод</th>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground">Назив</th>
              <th className="text-right px-4 py-3 text-xs font-medium text-muted-foreground">Кол.</th>
              <th className="text-right px-4 py-3 text-xs font-medium text-muted-foreground">Набавна</th>
              <th className="text-right px-4 py-3 text-xs font-medium text-muted-foreground">ПДВ</th>
              <th className="text-right px-4 py-3 text-xs font-medium text-muted-foreground">Рабат %</th>
              <th className="text-right px-4 py-3 text-xs font-medium text-muted-foreground">Продајна</th>
              <th className="text-right px-4 py-3 text-xs font-medium text-muted-foreground">Укупно</th>
              <th className="px-4 py-3 w-10"></th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, idx) => (
              <motion.tr
                key={item.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: idx * 0.05 }}
                className="border-t border-border hover:bg-secondary/30 transition-colors"
              >
                <td className="px-4 py-2">
                  <input type="text" value={item.barcode}
                    onChange={(e) => updateItem(item.id, "barcode", e.target.value)}
                    placeholder="Баркод"
                    className="w-full bg-transparent text-foreground focus:outline-none font-mono text-xs" />
                </td>
                <td className="px-4 py-2">
                  <input type="text" value={item.name}
                    onChange={(e) => updateItem(item.id, "name", e.target.value)}
                    placeholder="Назив артикла"
                    className="w-full bg-transparent text-foreground focus:outline-none" />
                </td>
                <td className="px-4 py-2 text-right">
                  <input type="number" value={item.quantity}
                    ref={setFieldRef(item.id, "qty")}
                    onChange={(e) => updateItem(item.id, "quantity", parseInt(e.target.value) || 0)}
                    onKeyDown={(e) => handleRowFieldEnter(e, item.id, "qty")}
                    className={NUMBER_INPUT_CLASS} />
                </td>
                <td className="px-4 py-2 text-right">
                  <input type="number" value={item.purchasePrice || ""}
                    ref={setFieldRef(item.id, "purchase")}
                    onChange={(e) => setPurchasePrice(item.id, parseFloat(e.target.value) || 0)}
                    onKeyDown={(e) => handleRowFieldEnter(e, item.id, "purchase")}
                    placeholder="0"
                    className={NUMBER_INPUT_CLASS} />
                </td>
                <td className="px-4 py-2 text-right">
                  <select value={item.vatRate}
                    ref={setFieldRef(item.id, "vat")}
                    onChange={(e) => setVatRate(item.id, parseFloat(e.target.value))}
                    onKeyDown={(e) => handleRowFieldEnter(e, item.id, "vat")}
                    className="w-full bg-transparent text-right text-foreground focus:outline-none font-mono">
                    <option value={20}>20%</option>
                    <option value={10}>10%</option>
                    <option value={0}>0%</option>
                  </select>
                </td>
                <td className="px-4 py-2 text-right">
                  <input type="number" value={item.rabat || ""}
                    ref={setFieldRef(item.id, "rabat")}
                    onChange={(e) => setRabat(item.id, parseFloat(e.target.value) || 0)}
                    onKeyDown={(e) => handleRowFieldEnter(e, item.id, "rabat")}
                    placeholder="0"
                    className={NUMBER_INPUT_CLASS} />
                </td>
                <td className="px-4 py-2 text-right">
                  <input type="number" value={item.sellingPrice || ""}
                    ref={setFieldRef(item.id, "sell")}
                    onChange={(e) => setSellingPrice(item.id, parseFloat(e.target.value) || 0)}
                    onKeyDown={(e) => handleRowFieldEnter(e, item.id, "sell")}
                    placeholder="0"
                    className={NUMBER_INPUT_CLASS} />
                </td>
                <td className="px-4 py-2 text-right font-mono font-medium text-primary">
                  {(item.purchasePrice * item.quantity).toLocaleString("sr-RS")}
                </td>
                <td className="px-4 py-2">
                  <button onClick={() => removeItem(item.id)}
                    className="rounded-md p-1.5 text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </td>
              </motion.tr>
            ))}
          </tbody>
        </table>

        {items.length === 0 && (
          <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
            <FileText className="h-12 w-12 mb-3 opacity-30" />
            <p className="text-sm">Додајте артикле на фактуру</p>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between mt-4 pt-4 border-t border-border">
        <button
          onClick={addItem}
          className="flex items-center gap-2 rounded-lg bg-secondary px-4 py-3 text-sm font-medium text-secondary-foreground hover:bg-muted transition-colors touch-target"
        >
          <Plus className="h-4 w-4" />
          Додај артикал
        </button>
        <div className="text-right">
          <p className="text-xs text-muted-foreground">Укупна набавна вредност</p>
          <p className="font-mono text-2xl font-bold text-foreground">
            {total.toLocaleString("sr-RS")} <span className="text-sm text-muted-foreground">РСД</span>
          </p>
        </div>
      </div>
      </>
      )}

      <AnimatePresence>
        {newSupplierForm && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm p-4"
            onClick={() => setNewSupplierForm(null)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-2xl border border-border bg-card shadow-card overflow-hidden"
            >
              <div className="flex items-center justify-between border-b border-border px-6 py-4">
                <h2 className="text-lg font-bold text-foreground font-display">Нови добављач</h2>
                <button onClick={() => setNewSupplierForm(null)} className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
                  <X className="h-5 w-5" />
                </button>
              </div>
              <form
                onSubmit={(e) => { e.preventDefault(); if (newSupplierForm) createSupplierMutation.mutate(newSupplierForm); }}
                className="p-6 space-y-4"
              >
                <div>
                  <label className="text-xs text-muted-foreground mb-1 block">Назив *</label>
                  <input
                    value={newSupplierForm.name}
                    onChange={(e) => setNewSupplierForm({ ...newSupplierForm, name: e.target.value })}
                    required autoFocus
                    className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors"
                  />
                </div>
                <div>
                  <label className="text-xs text-muted-foreground mb-1 block">Телефон</label>
                  <input
                    value={newSupplierForm.phone}
                    onChange={(e) => setNewSupplierForm({ ...newSupplierForm, phone: e.target.value })}
                    className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors"
                  />
                </div>
                <div>
                  <label className="text-xs text-muted-foreground mb-1 block">Напомена</label>
                  <textarea
                    value={newSupplierForm.notes}
                    onChange={(e) => setNewSupplierForm({ ...newSupplierForm, notes: e.target.value })}
                    rows={2}
                    className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors resize-none"
                  />
                </div>
                <div className="flex gap-3 pt-2">
                  <button type="button" onClick={() => setNewSupplierForm(null)}
                    className="flex-1 rounded-lg border border-border py-2.5 text-sm font-medium text-muted-foreground hover:bg-muted transition-colors touch-target">
                    Откажи
                  </button>
                  <button type="submit" disabled={createSupplierMutation.isPending}
                    className="flex-1 rounded-lg gradient-primary py-2.5 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all disabled:opacity-50 glow-primary touch-target">
                    {createSupplierMutation.isPending ? "Чување..." : "Сачувај"}
                  </button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default InvoicePage;
