import { useState } from "react";
import { motion } from "framer-motion";
import { Plus, Trash2, FileText, Search } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { invoicesApi } from "@/api/invoices";
import { inventoryApi } from "@/api/inventory";
import { useToast } from "@/hooks/use-toast";

interface InvoiceItem {
  id: string;
  barcode: string;
  name: string;
  quantity: number;
  purchasePrice: number;
  sellingPrice: number;
}

const InvoicePage = () => {
  const { toast } = useToast();
  const [items, setItems] = useState<InvoiceItem[]>([]);
  const [supplier, setSupplier] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().split("T")[0]);
  const [searchTerm, setSearchTerm] = useState("");
  const [searching, setSearching] = useState(false);

  const saveMutation = useMutation({
    mutationFn: () =>
      invoicesApi.create({
        invoice_number: invoiceNumber || `FAK-${Date.now()}`,
        items: items.map((i) => ({
          item_name: i.name,
          price: i.sellingPrice || i.purchasePrice,
          quantity: i.quantity,
          barcode: i.barcode || undefined,
        })),
      }),
    onSuccess: () => {
      toast({ description: "Фактура сачувана и залихе ажуриране" });
      setItems([]); setSupplier(""); setInvoiceNumber("");
    },
    onError: (e: any) =>
      toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка при чувању" }),
  });

  const addItem = () => {
    setItems((prev) => [
      ...prev,
      { id: Date.now().toString(), barcode: "", name: "", quantity: 1, purchasePrice: 0, sellingPrice: 0 },
    ]);
  };

  const updateItem = (id: string, field: keyof InvoiceItem, value: string | number) => {
    setItems((prev) => prev.map((item) => (item.id === id ? { ...item, [field]: value } : item)));
  };

  const removeItem = (id: string) => {
    setItems((prev) => prev.filter((i) => i.id !== id));
  };

  async function handleSearch() {
    if (!searchTerm.trim()) return;
    setSearching(true);
    try {
      const results = await inventoryApi.search(searchTerm.trim());
      if (results?.length > 0) {
        const found = results[0];
        setItems((prev) => [
          ...prev,
          {
            id: Date.now().toString(),
            barcode: found.barcode || "",
            name: found.item,
            quantity: 1,
            purchasePrice: 0,
            sellingPrice: found.price,
          },
        ]);
        setSearchTerm("");
      } else {
        toast({ description: "Артикал није пронађен" });
      }
    } catch {
      toast({ variant: "destructive", description: "Грешка при претрази" });
    } finally {
      setSearching(false);
    }
  }

  const total = items.reduce((sum, i) => sum + i.purchasePrice * i.quantity, 0);

  return (
    <div className="flex flex-col h-[calc(100vh-48px)] overflow-hidden p-4 lg:p-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-foreground font-display">Пријем робе</h1>
          <p className="text-sm text-muted-foreground">Унос фактуре од добављача</p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => saveMutation.mutate()}
            disabled={saveMutation.isPending || items.length === 0}
            className="flex items-center gap-2 rounded-lg gradient-primary px-4 py-2.5 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all touch-target glow-primary disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <FileText className="h-4 w-4" />
            {saveMutation.isPending ? "Чување..." : "Сачувај"}
          </button>
        </div>
      </div>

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
        <div>
          <label className="text-xs text-muted-foreground mb-1 block">Добављач</label>
          <input
            type="text"
            value={supplier}
            onChange={(e) => setSupplier(e.target.value)}
            placeholder="Назив добављача"
            className="w-full rounded-lg border border-border bg-card px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors touch-target"
          />
        </div>
        <div>
          <label className="text-xs text-muted-foreground mb-1 block">Датум</label>
          <input
            type="date"
            value={invoiceDate}
            onChange={(e) => setInvoiceDate(e.target.value)}
            className="w-full rounded-lg border border-border bg-card px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors touch-target"
          />
        </div>
      </div>

      {/* Search product */}
      <div className="relative mb-3 flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleSearch()}
            placeholder="Претрага артикла (Enter да додате)..."
            className="w-full rounded-lg border border-border bg-card pl-10 pr-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors touch-target"
          />
        </div>
        <button onClick={handleSearch} disabled={searching}
          className="rounded-lg border border-border bg-card px-4 py-2.5 text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-muted transition-colors touch-target disabled:opacity-50">
          {searching ? "..." : "Тражи"}
        </button>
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
                <td className="px-4 py-2">
                  <input type="number" value={item.quantity}
                    onChange={(e) => updateItem(item.id, "quantity", parseInt(e.target.value) || 0)}
                    className="w-16 bg-transparent text-right text-foreground focus:outline-none font-mono" />
                </td>
                <td className="px-4 py-2">
                  <input type="number" value={item.purchasePrice || ""}
                    onChange={(e) => updateItem(item.id, "purchasePrice", parseFloat(e.target.value) || 0)}
                    placeholder="0"
                    className="w-20 bg-transparent text-right text-foreground focus:outline-none font-mono" />
                </td>
                <td className="px-4 py-2">
                  <input type="number" value={item.sellingPrice || ""}
                    onChange={(e) => updateItem(item.id, "sellingPrice", parseFloat(e.target.value) || 0)}
                    placeholder="0"
                    className="w-20 bg-transparent text-right text-foreground focus:outline-none font-mono" />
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
    </div>
  );
};

export default InvoicePage;
