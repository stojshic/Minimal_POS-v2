import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { ShoppingBag, X, CreditCard, Banknote, ChevronRight, RefreshCw } from "lucide-react";
import { salesApi } from "@/api/sales";

function fmt(n: number) {
  return (n || 0).toLocaleString("sr-RS", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtDate(ts: string) {
  if (!ts) return "—";
  try {
    return new Date(ts).toLocaleString("sr-RS", {
      day: "2-digit", month: "2-digit", year: "numeric",
      hour: "2-digit", minute: "2-digit",
    });
  } catch {
    return ts;
  }
}

function paymentLabel(type: string) {
  if (type === "cash") return "Готовина";
  if (type === "card") return "Картица";
  if (type === "split") return "Мешовито";
  return type;
}

function SaleDetailDrawer({ saleId, onClose }: { saleId: number; onClose: () => void }) {
  const navigate = useNavigate();
  const { data, isLoading } = useQuery({
    queryKey: ["sale-detail", saleId],
    queryFn: () => salesApi.get(saleId),
    enabled: !!saleId,
  });

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-background/80 backdrop-blur-sm p-4"
        onClick={onClose}
      >
        <motion.div
          initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }}
          transition={{ type: "spring", bounce: 0.2 }}
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-lg rounded-2xl border border-border bg-card shadow-card overflow-hidden max-h-[80vh] flex flex-col"
        >
          <div className="flex items-center justify-between border-b border-border px-6 py-4 shrink-0">
            <h2 className="text-lg font-bold text-foreground font-display">Детаљи продаје #{saleId}</h2>
            <button onClick={onClose} className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="overflow-auto flex-1 p-6 space-y-4">
            {isLoading && <p className="text-muted-foreground text-sm">Учитавање...</p>}
            {data && (
              <>
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <p className="text-xs text-muted-foreground mb-0.5">Датум</p>
                    <p className="font-medium text-foreground">{fmtDate(data.sale?.created_at || data.created_at)}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground mb-0.5">Начин плаћања</p>
                    <p className="font-medium text-foreground">{paymentLabel(data.sale?.payment_type || data.payment_type)}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground mb-0.5">Укупно</p>
                    <p className="font-mono font-bold text-primary text-lg">{fmt(data.sale?.total_amount || data.total_amount)} РСД</p>
                  </div>
                  {(data.sale?.change_given || data.change_given) > 0 && (
                    <div>
                      <p className="text-xs text-muted-foreground mb-0.5">Кусур</p>
                      <p className="font-mono font-medium text-foreground">{fmt(data.sale?.change_given || data.change_given)} РСД</p>
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-border overflow-hidden">
                  <table className="w-full text-sm">
                    <thead className="bg-secondary/50">
                      <tr>
                        <th className="text-left px-3 py-2.5 text-xs font-medium text-muted-foreground">Артикал</th>
                        <th className="text-right px-3 py-2.5 text-xs font-medium text-muted-foreground">Кол.</th>
                        <th className="text-right px-3 py-2.5 text-xs font-medium text-muted-foreground">Цена</th>
                        <th className="text-right px-3 py-2.5 text-xs font-medium text-muted-foreground">Укупно</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(data.items || []).map((item: any, idx: number) => (
                        <tr key={idx} className="border-t border-border">
                          <td className="px-3 py-2.5 text-foreground">{item.item || item.item_name}</td>
                          <td className="px-3 py-2.5 text-right font-mono text-muted-foreground">{item.quantity}</td>
                          <td className="px-3 py-2.5 text-right font-mono text-muted-foreground">{fmt(item.item_price || item.price)}</td>
                          <td className="px-3 py-2.5 text-right font-mono font-medium text-foreground">{fmt(item.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>

          <div className="shrink-0 border-t border-border px-6 py-4">
            <button
              onClick={() => { onClose(); navigate(`/refunds?sale_id=${saleId}`); }}
              className="w-full flex items-center justify-center gap-2 rounded-lg border border-border bg-secondary px-4 py-2.5 text-sm font-medium text-foreground hover:bg-destructive/10 hover:text-destructive hover:border-destructive/40 transition-colors"
            >
              <RefreshCw className="h-4 w-4" />
              Повраћај за ову продају
            </button>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

const SalesHistoryPage = () => {
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [limit, setLimit] = useState(100);

  const { data: sales = [], isLoading } = useQuery({
    queryKey: ["sales-history", limit],
    queryFn: () => salesApi.recent(limit),
  });

  return (
    <div className="flex flex-col h-[calc(100vh-48px)] overflow-hidden p-4 lg:p-6 gap-4">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground font-display">Историја продаје</h1>
          <p className="text-sm text-muted-foreground">{sales.length} трансакција</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-sm text-muted-foreground">Прикажи:</span>
          {[50, 100, 200, 500].map((n) => (
            <button
              key={n}
              onClick={() => setLimit(n)}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-all ${
                limit === n ? "bg-primary text-primary-foreground" : "bg-card border border-border text-muted-foreground hover:text-foreground"
              }`}
            >
              {n}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-auto rounded-xl border border-border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-secondary/50 sticky top-0">
            <tr>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground">#</th>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground">Датум</th>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground hidden sm:table-cell">Начин плаћања</th>
              <th className="text-right px-4 py-3 text-xs font-medium text-muted-foreground hidden md:table-cell">Артикала</th>
              <th className="text-right px-4 py-3 text-xs font-medium text-muted-foreground">Укупно</th>
              <th className="px-4 py-3 w-8"></th>
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr><td colSpan={6} className="text-center py-8 text-muted-foreground text-sm">Учитавање...</td></tr>
            )}
            {!isLoading && sales.length === 0 && (
              <tr>
                <td colSpan={6}>
                  <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
                    <ShoppingBag className="h-12 w-12 mb-3 opacity-30" />
                    <p className="text-sm">Нема продаје</p>
                  </div>
                </td>
              </tr>
            )}
            {(sales as any[]).map((sale, idx) => (
              <motion.tr
                key={sale.id}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: Math.min(idx * 0.01, 0.3) }}
                onClick={() => setSelectedId(sale.id)}
                className="border-t border-border hover:bg-secondary/30 transition-colors cursor-pointer"
              >
                <td className="px-4 py-3 font-mono text-muted-foreground text-xs">{sale.id}</td>
                <td className="px-4 py-3 text-foreground">{fmtDate(sale.created_at)}</td>
                <td className="px-4 py-3 hidden sm:table-cell">
                  <span className={`flex items-center gap-1.5 w-fit rounded-full px-2.5 py-0.5 text-xs font-medium ${
                    sale.payment_type === "cash" ? "bg-success/20 text-success" :
                    sale.payment_type === "card" ? "bg-primary/20 text-primary" :
                    "bg-secondary text-muted-foreground"
                  }`}>
                    {sale.payment_type === "cash" ? <Banknote className="h-3 w-3" /> : <CreditCard className="h-3 w-3" />}
                    {paymentLabel(sale.payment_type)}
                  </span>
                </td>
                <td className="px-4 py-3 text-right text-muted-foreground font-mono hidden md:table-cell">
                  {sale.item_count ?? "—"}
                </td>
                <td className="px-4 py-3 text-right font-mono font-bold text-primary">{fmt(sale.total_amount)} РСД</td>
                <td className="px-4 py-3">
                  <ChevronRight className="h-4 w-4 text-muted-foreground" />
                </td>
              </motion.tr>
            ))}
          </tbody>
        </table>
      </div>

      {selectedId !== null && (
        <SaleDetailDrawer saleId={selectedId} onClose={() => setSelectedId(null)} />
      )}
    </div>
  );
};

export default SalesHistoryPage;
