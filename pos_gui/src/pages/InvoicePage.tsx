import { foldSerbian } from "@/lib/foldSerbian";
import { marzaFromProdajnaVrednost, prodajnaVrednostFromMarza } from "@/lib/marza";
import { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Plus, Trash2, Pencil, FileText, Search, History, X, Printer } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invoicesApi, InvoiceDetails, InvoiceHeader } from "@/api/invoices";
import { DeleteInvoiceDialog } from "@/components/DeleteInvoiceDialog";
import { inventoryApi, InventoryItem as InventoryApiItem } from "@/api/inventory";
import { suppliersApi, Supplier } from "@/api/suppliers";
import { useToast } from "@/hooks/use-toast";
import { DatePicker } from "@/components/ui/date-picker";
import { openPdfBlob } from "@/lib/openPdfBlob";

// Opens the printable A4 "Kalkulacija cena" for a saved receiving.
function viewKalkulacijaPdf(invoiceId: number): Promise<void> {
  return openPdfBlob(() => invoicesApi.getPdfBlob(invoiceId));
}

function InvoiceDetailsDialog({ invoiceId, onClose }: { invoiceId: number | null; onClose: () => void }) {
  const { toast } = useToast();
  const { data, isLoading } = useQuery({
    queryKey: ["invoice-details", invoiceId],
    queryFn: () => invoicesApi.get(invoiceId!),
    enabled: invoiceId !== null,
  });

  async function handleViewPdf() {
    if (invoiceId === null) return;
    try {
      await viewKalkulacijaPdf(invoiceId);
    } catch {
      toast({ variant: "destructive", description: "Грешка при отварању PDF-а" });
    }
  }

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
          className="w-full max-w-5xl rounded-2xl border border-border bg-card shadow-card overflow-hidden"
        >
          <div className="flex items-center justify-between border-b border-border px-6 py-4">
            <h2 className="text-lg font-bold text-foreground font-display">
              Фактура {data?.header.invoice ?? ""}
            </h2>
            <div className="flex items-center gap-1">
              <button onClick={handleViewPdf} title="Прикажи калкулацију (PDF)"
                className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
                <Printer className="h-5 w-5" />
              </button>
              <button onClick={onClose} className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>
          <div className="p-6">
            {isLoading && <p className="text-sm text-muted-foreground text-center py-8">Учитавање...</p>}
            {data && (
              <>
                <p className="text-xs text-muted-foreground mb-4">
                  {data.header.date} {data.header.time}
                  {data.header.supplier && <> &middot; Добављач: {data.header.supplier}</>}
                  {data.header.due_date && <> &middot; Валута: {data.header.due_date}</>}
                </p>
                <div className="rounded-lg border border-border overflow-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-secondary/50">
                      <tr>
                        <th className="text-left px-3 py-2 text-xs font-medium text-muted-foreground">Баркод</th>
                        <th className="text-left px-3 py-2 text-xs font-medium text-muted-foreground">Назив</th>
                        <th className="text-right px-3 py-2 text-xs font-medium text-muted-foreground">Кол.</th>
                        <th className="text-right px-3 py-2 text-xs font-medium text-muted-foreground">Набавна цена</th>
                        <th className="text-right px-3 py-2 text-xs font-medium text-muted-foreground">Набавна вредност</th>
                        <th className="text-right px-3 py-2 text-xs font-medium text-muted-foreground">Маржа (%)</th>
                        <th className="text-right px-3 py-2 text-xs font-medium text-muted-foreground">ПДВ</th>
                        <th className="text-right px-3 py-2 text-xs font-medium text-muted-foreground">Продајна цена</th>
                        <th className="text-right px-3 py-2 text-xs font-medium text-muted-foreground">Продајна вредност</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.items.map((it) => {
                        const nabavnaCena = it.purchase_price ?? 0;
                        const nabavnaVrednost = nabavnaCena * it.quantity;
                        const vatRatePercent = (it.vat_rate ?? 0.2) * 100;
                        const marza = marzaFromProdajnaVrednost(it.total, nabavnaVrednost, vatRatePercent);
                        return (
                          <tr key={it.id} className="border-t border-border">
                            <td className="px-3 py-2 font-mono text-xs text-muted-foreground">{it.barcode || "—"}</td>
                            <td className="px-3 py-2">{it.item}</td>
                            <td className="px-3 py-2 text-right font-mono">{it.quantity}</td>
                            <td className="px-3 py-2 text-right font-mono">{round2(nabavnaCena).toLocaleString("sr-RS")}</td>
                            <td className="px-3 py-2 text-right font-mono">{round2(nabavnaVrednost).toLocaleString("sr-RS")}</td>
                            <td className="px-3 py-2 text-right font-mono">{round2(marza).toLocaleString("sr-RS")}</td>
                            <td className="px-3 py-2 text-right font-mono">{vatRatePercent.toLocaleString("sr-RS")}%</td>
                            <td className="px-3 py-2 text-right font-mono">{it.price.toLocaleString("sr-RS")}</td>
                            <td className="px-3 py-2 text-right font-mono font-medium text-primary">{it.total.toLocaleString("sr-RS")}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="flex justify-end gap-8 mt-4">
                  <div className="text-right">
                    <p className="text-xs text-muted-foreground">Укупна набавна вредност</p>
                    <p className="font-mono text-lg font-bold text-foreground">
                      {data.items.reduce((sum, it) => sum + (it.purchase_price ?? 0) * it.quantity, 0).toLocaleString("sr-RS")} <span className="text-sm text-muted-foreground">РСД</span>
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs text-muted-foreground">Укупна продајна вредност</p>
                    <p className="font-mono text-lg font-bold text-foreground">
                      {data.total.toLocaleString("sr-RS")} <span className="text-sm text-muted-foreground">РСД</span>
                    </p>
                  </div>
                </div>
              </>
            )}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

interface InvoiceHistoryTabProps {
  onEdit: (invoiceId: number) => void;
  onDeleted: (invoiceId: number) => void;
}

function InvoiceHistoryTab({ onEdit, onDeleted }: InvoiceHistoryTabProps) {
  const [openId, setOpenId] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<InvoiceHeader | null>(null);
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
            <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground">Валута</th>
            <th className="px-4 py-3 w-24"></th>
          </tr>
        </thead>
        <tbody>
          {isLoading && (
            <tr><td colSpan={6} className="text-center py-8 text-muted-foreground text-sm">Учитавање...</td></tr>
          )}
          {!isLoading && sorted.length === 0 && (
            <tr>
              <td colSpan={6}>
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
              transition={{ delay: Math.min(idx, 20) * 0.02 }}
              onClick={() => setOpenId(inv.id)}
              className="border-t border-border hover:bg-secondary/30 transition-colors cursor-pointer"
            >
              <td className="px-4 py-3 font-mono font-medium text-foreground">{inv.invoice}</td>
              <td className="px-4 py-3 text-muted-foreground">{inv.supplier || "—"}</td>
              <td className="px-4 py-3 text-muted-foreground">{inv.date}</td>
              <td className="px-4 py-3 text-muted-foreground">{inv.time}</td>
              <td className="px-4 py-3 text-muted-foreground">{inv.due_date || "—"}</td>
              <td className="px-4 py-2" onClick={(e) => e.stopPropagation()}>
                <div className="flex justify-end gap-1">
                  <button onClick={() => onEdit(inv.id)} title="Измени фактуру"
                    className="rounded-md p-2 text-muted-foreground hover:text-foreground hover:bg-muted transition-colors">
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button onClick={() => setDeleting(inv)} title="Обриши фактуру"
                    className="rounded-md p-2 text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </td>
            </motion.tr>
          ))}
        </tbody>
      </table>
      <InvoiceDetailsDialog invoiceId={openId} onClose={() => setOpenId(null)} />
      {deleting && (
        <DeleteInvoiceDialog
          invoice={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => { onDeleted(deleting.id); setDeleting(null); }}
        />
      )}
    </div>
  );
}

interface InvoiceItem {
  id: string;
  barcode: string;
  name: string;
  quantity: number;
  vatRate: number; // percent (20/10/0) - click-to-edit only, used at print time
  nabavnaVrednost: number; // Nabavna vrednost (total purchase value) - tab stop 2
  marza: number; // Marza (percent of the purchase value, before VAT - see lib/marza) - tab stop 3, drives prodajna*
  prodajnaVrednost: number; // Prodajna vrednost (total selling value) - click-to-override
  nabavnaCena: number; // derived = nabavnaVrednost / quantity, click-to-override
  prodajnaCena: number; // derived = prodajnaVrednost / quantity - tab stop 4, usually hand-rounded
  /** Picked from Zalihe: its Продајна цена only changes when the user edits
   * it or Маржа - quantity and purchase edits recompute Маржа instead. */
  existing?: boolean;
  /** Set on the rows of a saved invoice that is being changed. */
  lineId?: number;
}

function rowsFromInvoice(details: InvoiceDetails): InvoiceItem[] {
  return details.items.map((line) => {
    const nabavnaCena = line.purchase_price ?? 0;
    const nabavnaVrednost = round2(nabavnaCena * line.quantity);
    const vatRate = round2((line.vat_rate ?? 0.2) * 100);
    return {
      id: `line-${line.id}`,
      lineId: line.id,
      existing: true,
      barcode: line.barcode ?? "",
      name: line.item,
      quantity: line.quantity,
      vatRate,
      nabavnaVrednost,
      nabavnaCena,
      marza: marzaFromProdajnaVrednost(line.total, nabavnaVrednost, vatRate),
      prodajnaCena: line.price,
      prodajnaVrednost: line.total,
    };
  });
}

function cenaFromVrednost(vrednost: number, quantity: number): number {
  return quantity ? vrednost / quantity : 0;
}

// Cena fields are derived by division (vrednost/quantity) and can carry long
// float tails (e.g. 25.418846153846154) - round only for display, the
// underlying state keeps full precision so recomputation stays accurate.
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function prodajnaFromMarza(
  nabavnaVrednost: number,
  marza: number,
  vatRate: number,
  quantity: number
): { prodajnaVrednost: number; prodajnaCena: number } {
  const prodajnaVrednost = prodajnaVrednostFromMarza(nabavnaVrednost, marza, vatRate);
  return { prodajnaVrednost, prodajnaCena: cenaFromVrednost(prodajnaVrednost, quantity) };
}

/** For an existing item: hold Продајна цена, bring the total and Маржа in line. */
function withPriceKept(item: InvoiceItem): InvoiceItem {
  const prodajnaVrednost = item.prodajnaCena * item.quantity;
  return { ...item, prodajnaVrednost, marza: marzaFromProdajnaVrednost(prodajnaVrednost, item.nabavnaVrednost, item.vatRate) };
}

// "Valuta placanja" (due date) auto-populates one week after the receiving
// date - plain ISO (YYYY-MM-DD) arithmetic, matching DatePicker's format.
// Reads back the LOCAL date fields (not toISOString, which converts to UTC
// and rolls midnight-local back a day in timezones ahead of UTC).
function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00`);
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

// invoice.date/due_date are stored dd.mm.yyyy (matching every other date on
// this invoice), while the DatePicker works in ISO - convert at the boundary.
function isoToSerbianDate(isoDate: string): string {
  if (!isoDate) return "";
  const [y, m, d] = isoDate.split("-");
  return `${d}.${m}.${y}`;
}

function serbianToIsoDate(date: string): string {
  const [d, m, y] = date.split(".");
  return y ? `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}` : "";
}

// Plain number field with no spinner arrows (ПДВ keeps its normal <select>).
const NUMBER_INPUT_CLASS =
  "w-full bg-transparent text-right text-foreground focus:outline-none font-mono " +
  "[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none";

interface NewSupplierForm {
  name: string;
  pib: string;
  mb: string;
  phone: string;
  notes: string;
}

const InvoicePage = () => {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [tab, setTab] = useState<"new" | "history">("new");
  const [items, setItems] = useState<InvoiceItem[]>([]);
  // The saved invoice being changed; null while entering a new one.
  const [editing, setEditing] = useState<{ id: number; number: string } | null>(null);
  const [supplier, setSupplier] = useState("");
  const [supplierResults, setSupplierResults] = useState<Supplier[] | null>(null);
  const [newSupplierForm, setNewSupplierForm] = useState<NewSupplierForm | null>(null);
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().split("T")[0]);
  const [dueDate, setDueDate] = useState(() => addDays(new Date().toISOString().split("T")[0], 7));
  const [searchTerm, setSearchTerm] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<InventoryApiItem[] | null>(null);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [pendingFocusItemId, setPendingFocusItemId] = useState<string | null>(null);
  const [lastSavedInvoiceId, setLastSavedInvoiceId] = useState<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  type RowField = "qty" | "nabavnaVrednost" | "marza" | "prodajnaCena";
  const ROW_FIELD_ORDER: RowField[] = ["qty", "nabavnaVrednost", "marza", "prodajnaCena"];
  const fieldRefs = useRef<Record<string, HTMLInputElement | null>>({});

  // Datum drives Valuta's default (one week later); still manually
  // adjustable afterward via its own picker.
  function handleInvoiceDateChange(value: string) {
    setInvoiceDate(value);
    if (!editing) setDueDate(addDays(value, 7));
  }

  function setFieldRef(itemId: string, field: RowField) {
    return (el: HTMLInputElement | null) => {
      fieldRefs.current[`${itemId}:${field}`] = el;
    };
  }

  function focusField(itemId: string, field: RowField) {
    const el = fieldRefs.current[`${itemId}:${field}`];
    el?.focus();
    el?.select();
  }

  // Keyboard-only row flow: after adding an item, focus its Количина field;
  // Enter there walks Количина -> Набавна вредност -> Маржа -> Продајна цена,
  // then back to search so the next item can be added without ever touching
  // the mouse. Everything else (Набавна цена, ПДВ, Продајна вредност) is
  // mouse-click-only, per the real paper "Kalkulacija cena" workflow this
  // mirrors.
  useEffect(() => {
    if (!pendingFocusItemId) return;
    focusField(pendingFocusItemId, "qty");
    setPendingFocusItemId(null);
  }, [pendingFocusItemId]);

  function handleRowFieldEnter(e: React.KeyboardEvent<HTMLInputElement>, itemId: string, field: RowField) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const next = ROW_FIELD_ORDER[ROW_FIELD_ORDER.indexOf(field) + 1];
    if (next) focusField(itemId, next);
    else searchInputRef.current?.focus();
  }

  const saveMutation = useMutation({
    mutationFn: () => {
      const input = {
        invoice_number: invoiceNumber.trim(),
        supplier: supplier.trim(),
        date: isoToSerbianDate(invoiceDate),
        due_date: isoToSerbianDate(dueDate),
        items: items.map((i) => ({
          item_name: i.name,
          price: i.prodajnaCena,
          quantity: i.quantity,
          barcode: i.barcode || undefined,
          vat_rate: i.vatRate / 100,
          purchase_price: i.nabavnaCena,
          line_id: i.lineId,
        })),
      };
      return editing ? invoicesApi.update(editing.id, input) : invoicesApi.create(input);
    },
    onSuccess: (data: { invoice_id?: number; price_not_applied?: string[] }) => {
      const keptPrices = data.price_not_applied ?? [];
      toast({
        description: keptPrices.length
          ? `Фактура сачувана. Продајна цена у залихама није мењана, јер је у међувремену промењена: ${keptPrices.join(", ")}`
          : "Фактура сачувана и залихе ажуриране",
      });
      if (editing) setTab("history");
      clearForm();
      setLastSavedInvoiceId(data.invoice_id ?? null);
      // Stock, prices and the supplier's balance changed too.
      qc.invalidateQueries();
    },
    onError: (e: any) =>
      toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка при чувању" }),
  });

  function clearForm() {
    const today = new Date().toISOString().split("T")[0];
    setEditing(null);
    setItems([]); setSupplier(""); setSupplierResults(null); setInvoiceNumber("");
    if (editing) { setInvoiceDate(today); setDueDate(addDays(today, 7)); }
  }

  async function startEditing(invoiceId: number) {
    if (items.length > 0 && !confirm("Унос који није сачуван биће изгубљен. Наставити?")) return;
    try {
      const details = await invoicesApi.get(invoiceId);
      const { header } = details;
      if (header.supplier !== supplier) skipNextSupplierSearch.current = true;
      setEditing({ id: invoiceId, number: header.invoice });
      setSupplier(header.supplier);
      setSupplierResults(null);
      setInvoiceNumber(header.invoice);
      setInvoiceDate(serbianToIsoDate(header.date));
      setDueDate(serbianToIsoDate(header.due_date ?? ""));
      setItems(rowsFromInvoice(details));
      setLastSavedInvoiceId(null);
      setTab("new");
    } catch {
      toast({ variant: "destructive", description: "Грешка при учитавању фактуре" });
    }
  }

  function cancelEditing() {
    clearForm();
    setTab("history");
  }

  async function handleViewLastSavedPdf() {
    if (lastSavedInvoiceId === null) return;
    try {
      await viewKalkulacijaPdf(lastSavedInvoiceId);
    } catch {
      toast({ variant: "destructive", description: "Грешка при отварању PDF-а" });
    }
  }

  const createSupplierMutation = useMutation({
    mutationFn: (d: NewSupplierForm) => suppliersApi.create(d),
    onSuccess: (created) => {
      qc.invalidateQueries({ queryKey: ["suppliers"] });
      skipNextSupplierSearch.current = true;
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
  // Picking a result (or creating a new supplier) also writes into `supplier`
  // to hold the chosen name, which would otherwise re-trigger this same
  // effect and silently reopen the dropdown right after it was closed - this
  // ref lets those two call sites skip the next search instead.
  const skipNextSupplierSearch = useRef(false);
  useEffect(() => {
    if (skipNextSupplierSearch.current) {
      skipNextSupplierSearch.current = false;
      return;
    }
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
    (s) => foldSerbian(s.name) === foldSerbian(supplier.trim())
  );

  const addItem = () => {
    setLastSavedInvoiceId(null);
    setItems((prev) => [
      ...prev,
      { id: Date.now().toString(), barcode: "", name: "", quantity: 1, vatRate: 20, nabavnaVrednost: 0, marza: 0, prodajnaVrednost: 0, nabavnaCena: 0, prodajnaCena: 0 },
    ]);
  };

  const updateItem = (id: string, field: "barcode" | "name", value: string) => {
    setItems((prev) => prev.map((item) => (item.id === id ? { ...item, [field]: value } : item)));
  };

  // Changing Количина keeps the typed vrednosti fixed (that's what the
  // invoice actually says was paid/charged) and recomputes the cene.
  const setQuantity = (id: string, quantity: number) => {
    setItems((prev) => prev.map((item) => {
      if (item.id !== id) return item;
      const next = { ...item, quantity, nabavnaCena: cenaFromVrednost(item.nabavnaVrednost, quantity) };
      return item.existing
        ? withPriceKept(next)
        : { ...next, prodajnaCena: cenaFromVrednost(item.prodajnaVrednost, quantity) };
    }));
  };

  // Набавна вредност feeds Marza's formula - recompute the selling side from
  // the (possibly still-zero) Marza already entered, so editing this
  // afterward doesn't silently change the margin the user set.
  const setNabavnaVrednost = (id: string, value: number) => {
    setItems((prev) => prev.map((item) => {
      if (item.id !== id) return item;
      if (item.existing) {
        return withPriceKept({ ...item, nabavnaVrednost: value, nabavnaCena: cenaFromVrednost(value, item.quantity) });
      }
      const { prodajnaVrednost, prodajnaCena } = prodajnaFromMarza(value, item.marza, item.vatRate, item.quantity);
      return { ...item, nabavnaVrednost: value, nabavnaCena: cenaFromVrednost(value, item.quantity), prodajnaVrednost, prodajnaCena };
    }));
  };

  // Primary keyboard-flow input: Marza (our income on this item) derives
  // Продајна цена/вредност. Usually hand-rounded afterward via Продајна цена.
  const setMarza = (id: string, value: number) => {
    setItems((prev) => prev.map((item) => {
      if (item.id !== id) return item;
      // A margin on no purchase value would make the stored price 0.
      if (item.existing && !item.nabavnaVrednost) return { ...item, marza: value };
      const { prodajnaVrednost, prodajnaCena } = prodajnaFromMarza(item.nabavnaVrednost, value, item.vatRate, item.quantity);
      return { ...item, marza: value, prodajnaVrednost, prodajnaCena };
    }));
  };

  // Mouse-click-only overrides: editing a cena directly recomputes its
  // vrednost, and Marza is kept in sync so it still reflects the real margin.
  const setNabavnaCena = (id: string, value: number) => {
    setItems((prev) => prev.map((item) => {
      if (item.id !== id) return item;
      const nabavnaVrednost = value * item.quantity;
      if (item.existing) return withPriceKept({ ...item, nabavnaCena: value, nabavnaVrednost });
      const { prodajnaVrednost, prodajnaCena } = prodajnaFromMarza(nabavnaVrednost, item.marza, item.vatRate, item.quantity);
      return { ...item, nabavnaCena: value, nabavnaVrednost, prodajnaVrednost, prodajnaCena };
    }));
  };

  const setProdajnaVrednost = (id: string, value: number) => {
    setItems((prev) => prev.map((item) => {
      if (item.id !== id) return item;
      const prodajnaCena = cenaFromVrednost(value, item.quantity);
      const marza = marzaFromProdajnaVrednost(value, item.nabavnaVrednost, item.vatRate);
      return { ...item, prodajnaVrednost: value, prodajnaCena, marza };
    }));
  };

  // Final keyboard-flow stop - usually a manual rounding tweak on top of the
  // Marza-derived price. Recomputes Продајна вредност and keeps Marza in sync.
  const setProdajnaCena = (id: string, value: number) => {
    setItems((prev) => prev.map((item) => {
      if (item.id !== id) return item;
      const prodajnaVrednost = value * item.quantity;
      const marza = marzaFromProdajnaVrednost(prodajnaVrednost, item.nabavnaVrednost, item.vatRate);
      return { ...item, prodajnaCena: value, prodajnaVrednost, marza };
    }));
  };

  const setVatRate = (id: string, value: number) => {
    // The selling price stays as entered; Marza shows what is left of it.
    setItems((prev) => prev.map((item) => {
      if (item.id !== id) return item;
      const marza = marzaFromProdajnaVrednost(item.prodajnaVrednost, item.nabavnaVrednost, value);
      return { ...item, vatRate: value, marza };
    }));
  };

  const removeItem = (id: string) => {
    setItems((prev) => prev.filter((i) => i.id !== id));
  };

  function addFromSearchResult(found: InventoryApiItem) {
    const vatRate = found.vat_rate != null ? found.vat_rate * 100 : 20;
    const newId = Date.now().toString();
    setLastSavedInvoiceId(null);
    setItems((prev) => [
      ...prev,
      {
        id: newId,
        barcode: found.barcode || "",
        name: found.item,
        quantity: 1,
        vatRate,
        nabavnaVrednost: 0,
        marza: 0,
        prodajnaVrednost: found.price,
        nabavnaCena: 0,
        prodajnaCena: found.price,
        existing: true,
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

  const total = items.reduce((sum, i) => sum + i.nabavnaVrednost, 0);

  // Broj fakture and Dobavljac are both required to receive goods - without
  // either one, Sacuvaj stays disabled (re-checked server-side too).
  const canSave = invoiceNumber.trim() !== "" && supplier.trim() !== "" && items.length > 0
    && (!editing || items.every((i) => i.name.trim() !== ""));

  return (
    <div className="flex flex-col h-[calc(100vh-var(--topbar-h,48px))] overflow-hidden p-4 lg:p-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-foreground font-display">Пријем робе</h1>
          <p className="text-sm text-muted-foreground">
            {editing ? `Измена фактуре ${editing.number}` : "Унос фактуре од добављача"}
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => setTab("new")}
            className={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium transition-colors touch-target ${
              tab === "new" ? "bg-primary text-primary-foreground" : "border border-border text-muted-foreground hover:bg-muted"
            }`}
          >
            {editing ? <Pencil className="h-4 w-4" /> : <FileText className="h-4 w-4" />}
            {editing ? "Измена" : "Нова"}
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
          {tab === "new" && lastSavedInvoiceId !== null && (
            <button
              onClick={handleViewLastSavedPdf}
              className="flex items-center gap-2 rounded-lg border border-border px-4 py-2.5 text-sm font-medium text-foreground hover:bg-muted transition-colors touch-target"
            >
              <Printer className="h-4 w-4" />
              Калкулација (PDF)
            </button>
          )}
          {tab === "new" && editing && (
            <button
              onClick={cancelEditing}
              disabled={saveMutation.isPending}
              className="flex items-center gap-2 rounded-lg border border-border px-4 py-2.5 text-sm font-medium text-foreground hover:bg-muted transition-colors touch-target"
            >
              <X className="h-4 w-4" />
              Одустани
            </button>
          )}
          {tab === "new" && (
            <button
              onClick={() => saveMutation.mutate()}
              disabled={saveMutation.isPending || !canSave}
              title={canSave ? undefined : "Унесите број фактуре и добављача"}
              className="flex items-center gap-2 rounded-lg gradient-primary px-4 py-2.5 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all touch-target glow-primary disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <FileText className="h-4 w-4" />
              {saveMutation.isPending ? "Чување..." : "Сачувај"}
            </button>
          )}
        </div>
      </div>

      {tab === "history" ? (
        <InvoiceHistoryTab onEdit={startEditing} onDeleted={(id) => { if (editing?.id === id) clearForm(); }} />
      ) : (
      <>
      {/* Invoice details */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 mb-4">
        <div>
          <label className="text-xs text-muted-foreground mb-1 block">Број фактуре *</label>
          <input
            type="text"
            value={invoiceNumber}
            onChange={(e) => setInvoiceNumber(e.target.value)}
            placeholder="ФАК-001"
            className="w-full rounded-lg border border-border bg-card px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors touch-target"
          />
        </div>
        <div className="relative">
          <label className="text-xs text-muted-foreground mb-1 block">Добављач *</label>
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
                  onClick={() => { skipNextSupplierSearch.current = true; setSupplier(s.name); setSupplierResults(null); }}
                  className="w-full flex items-center justify-between gap-3 px-3 py-2 text-sm text-left text-foreground hover:bg-secondary/50 transition-colors"
                >
                  <span className="flex-1 min-w-0 truncate">{s.name}</span>
                  {s.phone && <span className="shrink-0 font-mono text-xs text-muted-foreground">{s.phone}</span>}
                </button>
              ))}
              {!supplierExactMatch && supplier.trim() && (
                <button
                  type="button"
                  onClick={() => setNewSupplierForm({ name: supplier.trim(), pib: "", mb: "", phone: "", notes: "" })}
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
          <DatePicker value={invoiceDate} onChange={handleInvoiceDateChange} className="w-full" />
        </div>
        <div>
          <label className="text-xs text-muted-foreground mb-1 block">Валута плаћања</label>
          <DatePicker value={dueDate} onChange={setDueDate} className="w-full" />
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

      {/* Items table. Only Кол./Набавна вредност/Маржа/Продајна цена advance
          on Enter/Tab (tabIndex=-1 on the rest) - Набавна цена/ПДВ/Продајна
          вредност are auto-computed but still reachable by a mouse click to
          manually override, matching the paper Kalkulacija workflow. */}
      <div className="flex-1 overflow-auto rounded-xl border border-border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-secondary/50 sticky top-0">
            <tr>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground">Баркод</th>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground">Назив</th>
              <th className="text-right px-4 py-3 text-xs font-medium text-muted-foreground">Кол.</th>
              <th className="text-right px-4 py-3 text-xs font-medium text-muted-foreground">Набавна цена</th>
              <th className="text-right px-4 py-3 text-xs font-medium text-muted-foreground">Набавна вредност</th>
              <th className="text-right px-4 py-3 text-xs font-medium text-muted-foreground">Маржа (%)</th>
              <th className="text-right px-4 py-3 text-xs font-medium text-muted-foreground">ПДВ</th>
              <th className="text-right px-4 py-3 text-xs font-medium text-muted-foreground">Продајна цена</th>
              <th className="text-right px-4 py-3 text-xs font-medium text-muted-foreground">Продајна вредност</th>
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
                  <input type="text" value={item.barcode} readOnly={item.lineId !== undefined}
                    onChange={(e) => updateItem(item.id, "barcode", e.target.value)}
                    placeholder="Баркод"
                    className="w-full bg-transparent text-foreground focus:outline-none font-mono text-xs" />
                </td>
                <td className="px-4 py-2">
                  <input type="text" value={item.name} readOnly={item.lineId !== undefined}
                    onChange={(e) => updateItem(item.id, "name", e.target.value)}
                    placeholder="Назив артикла"
                    className="w-full bg-transparent text-foreground focus:outline-none" />
                </td>
                <td className="px-4 py-2 text-right">
                  <input type="number" value={item.quantity}
                    ref={setFieldRef(item.id, "qty")}
                    onChange={(e) => setQuantity(item.id, parseFloat(e.target.value) || 0)}
                    onKeyDown={(e) => handleRowFieldEnter(e, item.id, "qty")}
                    className={NUMBER_INPUT_CLASS} />
                </td>
                <td className="px-4 py-2 text-right">
                  <input type="number" value={item.nabavnaCena ? round2(item.nabavnaCena) : ""}
                    tabIndex={-1}
                    onChange={(e) => setNabavnaCena(item.id, parseFloat(e.target.value) || 0)}
                    placeholder="0"
                    className={NUMBER_INPUT_CLASS} />
                </td>
                <td className="px-4 py-2 text-right">
                  <input type="number" value={item.nabavnaVrednost || ""}
                    ref={setFieldRef(item.id, "nabavnaVrednost")}
                    onChange={(e) => setNabavnaVrednost(item.id, parseFloat(e.target.value) || 0)}
                    onKeyDown={(e) => handleRowFieldEnter(e, item.id, "nabavnaVrednost")}
                    placeholder="0"
                    className={NUMBER_INPUT_CLASS} />
                </td>
                <td className="px-4 py-2 text-right">
                  <input type="number" value={item.marza ? round2(item.marza) : ""}
                    ref={setFieldRef(item.id, "marza")}
                    onChange={(e) => setMarza(item.id, parseFloat(e.target.value) || 0)}
                    onKeyDown={(e) => handleRowFieldEnter(e, item.id, "marza")}
                    placeholder="0"
                    className={NUMBER_INPUT_CLASS} />
                </td>
                <td className="px-4 py-2 text-right">
                  <select value={item.vatRate}
                    tabIndex={-1}
                    onChange={(e) => setVatRate(item.id, parseFloat(e.target.value))}
                    className="w-full bg-transparent text-right text-foreground focus:outline-none font-mono">
                    <option value={20}>20%</option>
                    <option value={10}>10%</option>
                    <option value={0}>0%</option>
                  </select>
                </td>
                <td className="px-4 py-2 text-right">
                  <input type="number" value={item.prodajnaCena ? round2(item.prodajnaCena) : ""}
                    ref={setFieldRef(item.id, "prodajnaCena")}
                    onChange={(e) => setProdajnaCena(item.id, parseFloat(e.target.value) || 0)}
                    onKeyDown={(e) => handleRowFieldEnter(e, item.id, "prodajnaCena")}
                    placeholder="0"
                    className={NUMBER_INPUT_CLASS} />
                </td>
                <td className="px-4 py-2 text-right">
                  <input type="number" value={item.prodajnaVrednost ? round2(item.prodajnaVrednost) : ""}
                    tabIndex={-1}
                    onChange={(e) => setProdajnaVrednost(item.id, parseFloat(e.target.value) || 0)}
                    placeholder="0"
                    className={NUMBER_INPUT_CLASS} />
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
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs text-muted-foreground mb-1 block">ПИБ *</label>
                    <input
                      value={newSupplierForm.pib}
                      onChange={(e) => setNewSupplierForm({ ...newSupplierForm, pib: e.target.value })}
                      required
                      className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-muted-foreground mb-1 block">МБ *</label>
                    <input
                      value={newSupplierForm.mb}
                      onChange={(e) => setNewSupplierForm({ ...newSupplierForm, mb: e.target.value })}
                      required
                      className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors font-mono"
                    />
                  </div>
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
