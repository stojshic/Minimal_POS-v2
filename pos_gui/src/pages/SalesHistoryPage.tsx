import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { ShoppingBag, X, CreditCard, Banknote, ChevronRight, RefreshCw, Search, Crown, Landmark, FileText, Printer, ExternalLink } from "lucide-react";
import { salesApi, type FiscalDocument } from "@/api/sales";
import { customersApi } from "@/api/customers";
import { settingsApi } from "@/api/settings";
import { isLoyaltyBuyer } from "@/lib/customer";
import { useHiddenMode } from "@/contexts/HiddenModeContext";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { fmtDate, paymentLabel } from "@/lib/format";

function fmt(n: number) {
  return (n || 0).toLocaleString("sr-RS", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// A real fiscal invoiceNumber looks like "WHKV8WJH-WHKV8WJH-231" - the last
// segment (the device's own running counter) is what a cashier actually
// reads off a printed receipt, so that's what Istorija's "#" column shows.
function fiscalTail(invoiceNumber?: string | null): string | null {
  if (!invoiceNumber) return null;
  const parts = invoiceNumber.split("-");
  return parts[parts.length - 1] || invoiceNumber;
}

const FISCAL_KIND_LABEL: Record<FiscalDocument["kind"], string> = {
  sale: "Оригинал",
  copy: "Копија",
  refund: "Повраћај",
};

function FiscalDocCard({ doc }: { doc: FiscalDocument }) {
  return (
    <div className="rounded-lg border border-border bg-secondary/30 p-3 space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-foreground">{FISCAL_KIND_LABEL[doc.kind]}</span>
        <span className="text-xs text-muted-foreground font-mono">{fmtDate(doc.created_at)}</span>
      </div>
      {doc.invoice_number && (
        <p className="text-xs font-mono text-muted-foreground break-all">{doc.invoice_number}</p>
      )}
      {doc.journal && (
        <pre className="text-[11px] leading-snug font-mono whitespace-pre-wrap text-foreground/90 bg-background rounded-md p-2 max-h-56 overflow-auto">
          {doc.journal}
        </pre>
      )}
      {doc.verification_url && (
        <a
          href={doc.verification_url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
        >
          <ExternalLink className="h-3 w-3" /> Провера рачуна
        </a>
      )}
    </div>
  );
}

function SaleDetailDrawer({ saleId, onClose }: { saleId: number; onClose: () => void }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { toast } = useToast();
  const { isAdmin } = useAuth();
  const [showJournal, setShowJournal] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ["sale-detail", saleId],
    queryFn: () => salesApi.get(saleId),
    enabled: !!saleId,
  });

  const { data: fiscalDocs } = useQuery({
    queryKey: ["sale-fiscal", saleId],
    queryFn: () => salesApi.getFiscal(saleId),
    enabled: !!saleId,
  });
  const saleDoc = fiscalDocs?.find((d) => d.kind === "sale");

  const reprintMutation = useMutation({
    mutationFn: () => salesApi.reprint(saleId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["sale-fiscal", saleId] });
      setShowJournal(true);
      toast({ description: "Копија фискалног рачуна одштампана" });
    },
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка" }),
  });

  // Admins can always edit the payment type; non-admins only if this
  // admin-configured setting allows it (no need to fetch it for admins).
  const { data: editPermission } = useQuery({
    queryKey: ["payment-type-edit-permission"],
    queryFn: () => settingsApi.getPaymentTypeEditPermission(),
    enabled: !isAdmin,
  });
  const canEditPaymentType = isAdmin || editPermission?.value === "everyone";

  const invalidateSale = () => {
    qc.invalidateQueries({ queryKey: ["sale-detail", saleId] });
    qc.invalidateQueries({ queryKey: ["sales-history"] });
  };

  const markPaidMutation = useMutation({
    mutationFn: () => salesApi.markPaid(saleId),
    onSuccess: () => { invalidateSale(); toast({ description: "Означено као плаћено" }); },
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка" }),
  });

  const markUnpaidMutation = useMutation({
    mutationFn: () => salesApi.markUnpaid(saleId),
    onSuccess: () => { invalidateSale(); toast({ description: "Означено као неплаћено" }); },
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка" }),
  });

  const updatePaymentTypeMutation = useMutation({
    mutationFn: (type: "cash" | "card") => salesApi.updatePaymentType(saleId, type),
    onSuccess: () => { invalidateSale(); toast({ description: "Начин плаћања измењен" }); },
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка" }),
  });

  const paymentType = data?.sale?.payment_type || data?.payment_type;
  const paid = data?.sale?.paid ?? data?.paid;
  const buyerName = data?.sale?.buyer_name || data?.buyer_name;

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
            <h2 className="text-lg font-bold text-foreground font-display">
              {/* The internal database id is meaningless to a cashier - show
                  the real fiscal receipt number (same one the list and the
                  printed receipt show), falling back to the id only for
                  non-fiscal sales that never got one. */}
              Детаљи продаје #{fiscalTail(data?.sale?.invoice_number) ?? saleId}
            </h2>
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
                    {canEditPaymentType && (paymentType === "cash" || paymentType === "card") ? (
                      <div className="flex gap-1.5">
                        {(["cash", "card"] as const).map((t) => (
                          <button
                            key={t}
                            onClick={() => updatePaymentTypeMutation.mutate(t)}
                            disabled={updatePaymentTypeMutation.isPending || paymentType === t}
                            className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors disabled:cursor-default ${
                              paymentType === t
                                ? "bg-primary text-primary-foreground"
                                : "bg-secondary text-muted-foreground hover:text-foreground hover:bg-muted"
                            }`}
                          >
                            {paymentLabel(t)}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="font-medium text-foreground">{paymentLabel(paymentType)}</p>
                    )}
                  </div>
                  {buyerName && (
                    <div>
                      <p className="text-xs text-muted-foreground mb-0.5">Купац</p>
                      <p className="font-medium text-foreground">{buyerName}</p>
                    </div>
                  )}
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
                  {paymentType === "wire_transfer" && (
                    <div>
                      <p className="text-xs text-muted-foreground mb-0.5">Статус плаћања</p>
                      {paid ? (
                        <div className="flex items-center gap-2">
                          <p className="font-medium text-success">Плаћено</p>
                          {isAdmin && (
                            <button
                              onClick={() => markUnpaidMutation.mutate()}
                              disabled={markUnpaidMutation.isPending}
                              className="text-xs font-medium text-muted-foreground hover:text-destructive transition-colors disabled:opacity-50"
                            >
                              Означи као неплаћено
                            </button>
                          )}
                        </div>
                      ) : (
                        <button
                          onClick={() => markPaidMutation.mutate()}
                          disabled={markPaidMutation.isPending}
                          className="flex items-center gap-1.5 rounded-md bg-success/15 px-2.5 py-1.5 text-xs font-medium text-success hover:bg-success/25 transition-colors disabled:opacity-50"
                        >
                          <Landmark className="h-3.5 w-3.5" />
                          Означи као плаћено
                        </button>
                      )}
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

                {fiscalDocs && fiscalDocs.length > 0 && (
                  <div className="space-y-2">
                    <button
                      onClick={() => setShowJournal((s) => !s)}
                      className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      {showJournal ? "Сакриј журнал" : `Прикажи журнал (${fiscalDocs.length})`}
                    </button>
                    {showJournal && (
                      <div className="space-y-2">
                        {fiscalDocs.map((doc) => (
                          <FiscalDocCard key={doc.id} doc={doc} />
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          <div className="shrink-0 border-t border-border px-6 py-4 space-y-2">
            {saleDoc && (
              <button
                onClick={() => reprintMutation.mutate()}
                disabled={reprintMutation.isPending}
                className="w-full flex items-center justify-center gap-2 rounded-lg border border-border bg-secondary px-4 py-2.5 text-sm font-medium text-foreground hover:bg-primary/10 hover:text-primary hover:border-primary/40 transition-colors disabled:opacity-50"
              >
                <Printer className="h-4 w-4" />
                {reprintMutation.isPending ? "Штампање..." : "Копија рачуна (фискални штампач)"}
              </button>
            )}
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
  // Also shows non-fiscal/loyalty sales (admin-only - the backend silently
  // ignores this for non-admins), and switches the "select from list" buyer
  // filter to loyalty buyers only.
  const { revealed } = useHiddenMode();
  const [buyerQuery, setBuyerQuery] = useState("");
  const [selectedBuyer, setSelectedBuyer] = useState<{ id: number; name: string } | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);

  const { data: sales = [], isLoading } = useQuery({
    queryKey: ["sales-history", limit, revealed, selectedBuyer?.id, buyerQuery],
    queryFn: () =>
      salesApi.recent(limit, {
        includeNonFiscal: revealed,
        buyerId: selectedBuyer?.id ?? null,
        buyerQ: selectedBuyer ? "" : buyerQuery,
      }),
  });

  const { data: buyerList = [] } = useQuery({
    queryKey: ["sales-history-buyer-picker", revealed],
    queryFn: () => customersApi.list(undefined, revealed ? { includeLoyalty: true } : {}),
    enabled: pickerOpen,
  });

  return (
    <div className="flex flex-col h-[calc(100vh-var(--topbar-h,48px))] overflow-hidden p-4 lg:p-6 gap-4">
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

      <div className="flex items-center gap-2 flex-wrap">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <input
            type="text"
            value={buyerQuery}
            onChange={(e) => { setBuyerQuery(e.target.value); setSelectedBuyer(null); }}
            placeholder="Претрага купца (име или ПИБ)..."
            className="w-full rounded-lg border border-border bg-card pl-10 pr-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors touch-target"
          />
        </div>

        <div className="relative">
          <button
            onClick={() => setPickerOpen((o) => !o)}
            className="rounded-lg border border-border bg-card px-4 py-2.5 text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-muted transition-colors touch-target"
          >
            Изабери из листе
          </button>
          {pickerOpen && (
            <div className="absolute z-20 mt-1 w-64 max-h-72 overflow-auto rounded-lg border border-border bg-card shadow-card py-1">
              {buyerList.length === 0 && (
                <p className="px-3 py-2 text-xs text-muted-foreground">Нема купаца</p>
              )}
              {buyerList.map((b) => (
                <button
                  key={b.id}
                  onClick={() => {
                    setSelectedBuyer({ id: b.id, name: b.company_name || b.name });
                    setBuyerQuery("");
                    setPickerOpen(false);
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2 text-sm text-left text-foreground hover:bg-secondary/50 transition-colors"
                >
                  {isLoyaltyBuyer(b) && <Crown className="h-3.5 w-3.5 text-amber-500 shrink-0" />}
                  {b.company_name || b.name}
                </button>
              ))}
            </div>
          )}
        </div>

        {selectedBuyer && (
          <span className="flex items-center gap-1.5 rounded-lg bg-primary/15 text-primary px-3 py-2 text-sm font-medium">
            {selectedBuyer.name}
            <button onClick={() => setSelectedBuyer(null)} className="hover:text-primary/70">
              <X className="h-3.5 w-3.5" />
            </button>
          </span>
        )}
      </div>

      <div className="flex-1 overflow-auto rounded-xl border border-border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-secondary/50 sticky top-0">
            <tr>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground">#</th>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground">Датум</th>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground hidden sm:table-cell">Начин плаћања</th>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground hidden md:table-cell">Купац</th>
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
            {(sales as any[]).map((sale, idx) => {
              const isUnpaidWireTransfer = sale.payment_type === "wire_transfer" && !sale.paid;
              return (
              <motion.tr
                key={sale.id}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: Math.min(idx * 0.01, 0.3) }}
                onClick={() => setSelectedId(sale.id)}
                className={`border-t border-border transition-colors cursor-pointer ${
                  isUnpaidWireTransfer ? "bg-destructive/10 hover:bg-destructive/15" : "hover:bg-secondary/30"
                }`}
              >
                <td className="px-4 py-3 font-mono text-xs" title={sale.invoice_number ? `Фискални рачун: ${sale.invoice_number}` : `Интерни број продаје: ${sale.id}`}>
                  {sale.invoice_number ? (
                    <span className="text-foreground font-semibold">{fiscalTail(sale.invoice_number)}</span>
                  ) : (
                    <span className="text-muted-foreground">{sale.id}</span>
                  )}
                </td>
                <td className="px-4 py-3 text-foreground">{fmtDate(sale.created_at)}</td>
                <td className="px-4 py-3 hidden sm:table-cell">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className={`flex items-center gap-1.5 w-fit rounded-full px-2.5 py-0.5 text-xs font-medium ${
                      sale.payment_type === "cash" ? "bg-success/20 text-success" :
                      sale.payment_type === "card" ? "bg-primary/20 text-primary" :
                      isUnpaidWireTransfer ? "bg-destructive/20 text-destructive" :
                      "bg-secondary text-muted-foreground"
                    }`}>
                      {sale.payment_type === "cash" ? <Banknote className="h-3 w-3" /> : <CreditCard className="h-3 w-3" />}
                      {paymentLabel(sale.payment_type)}
                    </span>
                    {sale.sale_type && sale.sale_type !== "fiscal" && (
                      <span className="w-fit rounded-full bg-amber-500/15 text-amber-500 px-2 py-0.5 text-xs font-medium">
                        Интерно
                      </span>
                    )}
                  </div>
                </td>
                <td className="px-4 py-3 text-muted-foreground hidden md:table-cell">
                  {sale.sale_type === "sponsor" && <Crown className="h-3 w-3 text-amber-500 inline mr-1 align-[-1px]" />}
                  {sale.buyer_name || "—"}
                </td>
                <td className="px-4 py-3 text-right font-mono font-bold text-primary">{fmt(sale.total_amount)} РСД</td>
                <td className="px-4 py-3">
                  <ChevronRight className="h-4 w-4 text-muted-foreground" />
                </td>
              </motion.tr>
              );
            })}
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
