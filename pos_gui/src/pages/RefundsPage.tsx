import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import { RefreshCw, Search, CreditCard, Banknote, Calendar, CheckSquare } from "lucide-react";
import { refundsApi } from "@/api/refunds";
import { salesApi, RefundableItem } from "@/api/sales";
import { useToast } from "@/hooks/use-toast";
import { DatePicker } from "@/components/ui/date-picker";

function fmt(n: number) {
  return (n || 0).toLocaleString("sr-RS", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const today = () => new Date().toISOString().slice(0, 10);

type ReasonCode = "error" | "budget_user";

const RefundsPage = () => {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [searchParams] = useSearchParams();
  const [date, setDate] = useState(today());
  const [saleId, setSaleId] = useState(searchParams.get("sale_id") ?? "");
  const [saleData, setSaleData] = useState<any>(null);
  const [loadingSale, setLoadingSale] = useState(false);
  const [refundableItems, setRefundableItems] = useState<RefundableItem[]>([]);
  const [wholeReceipt, setWholeReceipt] = useState(false);
  const [selectedItem, setSelectedItem] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [reasonCode, setReasonCode] = useState<ReasonCode>("error");
  const [refundMethod, setRefundMethod] = useState<"cash" | "card">("cash");

  const selectedRefundable = refundableItems.find((r) => r.item_name === selectedItem);
  const maxQty = selectedRefundable?.refundable_quantity ?? 999;

  async function fetchSale(id: number) {
    setLoadingSale(true);
    try {
      const [saleRes, refundableRes] = await Promise.all([
        salesApi.get(id),
        salesApi.getRefundable(id),
      ]);
      const normalized = {
        id: saleRes?.sale?.id,
        created_at: saleRes?.sale?.created_at,
        total_amount: saleRes?.sale?.total_amount,
        payment_type: saleRes?.sale?.payment_type,
        items: (saleRes?.items ?? []).map((i: any) => ({ ...i, item_name: i.item })),
      };
      setSaleData(normalized);
      setRefundableItems(refundableRes.items);
      const first = refundableRes.items.find((r) => r.refundable_quantity > 0);
      setSelectedItem(first?.item_name ?? refundableRes.items[0]?.item_name ?? "");
      setQuantity(1);
      setWholeReceipt(false);
      setReasonCode("error");
    } catch {
      toast({ variant: "destructive", description: "Продаја није пронађена" });
      setSaleData(null);
      setRefundableItems([]);
    } finally {
      setLoadingSale(false);
    }
  }

  useEffect(() => {
    const sid = searchParams.get("sale_id");
    if (sid) fetchSale(parseInt(sid));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const { data: refunds = [], isLoading } = useQuery({
    queryKey: ["refunds", date],
    queryFn: () => refundsApi.list({ date, limit: 50 }),
  });

  const refundMutation = useMutation({
    mutationFn: (d: Parameters<typeof refundsApi.process>[0]) => refundsApi.process(d),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["refunds"] });
      toast({ description: "Повраћај успешно обрађен" });
      // Refresh refundable quantities so the UI reflects the new state -
      // by the already-resolved internal id, not by re-parsing the typed
      // receipt number (which isn't that id at all).
      if (saleData?.id) fetchSale(saleData.id);
    },
    onError: (e: any) =>
      toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка при повраћају" }),
  });

  async function lookupSale() {
    if (!saleId.trim()) return;
    setLoadingSale(true);
    try {
      const found = await salesApi.getByInvoiceTail(saleId.trim());
      await fetchSale(found.sale.id);
    } catch {
      toast({ variant: "destructive", description: "Продаја није пронађена за овај број рачуна" });
      setSaleData(null);
      setRefundableItems([]);
      setLoadingSale(false);
    }
  }

  function handleRefund(e: React.FormEvent) {
    e.preventDefault();
    if (!saleData?.id) return;
    if (!wholeReceipt && !selectedItem) return;

    refundMutation.mutate({
      sale_id: saleData.id,
      whole_receipt: wholeReceipt,
      item_name: wholeReceipt ? undefined : selectedItem,
      quantity: wholeReceipt ? undefined : quantity,
      refund_method: refundMethod,
      reason_code: reasonCode,
    });
  }

  function handleItemChange(name: string) {
    setSelectedItem(name);
    setQuantity(1);
  }

  const allFullyRefunded =
    refundableItems.length > 0 && refundableItems.every((r) => r.refundable_quantity <= 0);

  const PaymentButtons = () => (
    <div className="flex gap-2">
      <button
        type="button"
        onClick={() => setRefundMethod("cash")}
        className={`flex-1 flex items-center justify-center gap-1 rounded-lg py-2.5 text-sm font-medium transition-all touch-target ${
          refundMethod === "cash"
            ? "bg-primary text-primary-foreground"
            : "bg-secondary text-secondary-foreground hover:bg-muted"
        }`}
      >
        <Banknote className="h-3.5 w-3.5" />
        Готовина
      </button>
      <button
        type="button"
        onClick={() => setRefundMethod("card")}
        className={`flex-1 flex items-center justify-center gap-1 rounded-lg py-2.5 text-sm font-medium transition-all touch-target ${
          refundMethod === "card"
            ? "bg-primary text-primary-foreground"
            : "bg-secondary text-secondary-foreground hover:bg-muted"
        }`}
      >
        <CreditCard className="h-3.5 w-3.5" />
        Картица
      </button>
    </div>
  );

  return (
    <div className="flex flex-col h-[calc(100vh-var(--topbar-h,48px))] overflow-auto p-4 lg:p-6 gap-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground font-display">Повраћаји</h1>
        <p className="text-sm text-muted-foreground">Обрада повраћаја робе</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Refund form */}
        <div className="rounded-xl border border-border bg-card p-5 shadow-card">
          <h3 className="font-semibold text-foreground mb-4 flex items-center gap-2">
            <RefreshCw className="h-4 w-4 text-primary" />
            Нови повраћај
          </h3>

          <form onSubmit={handleRefund} className="space-y-4">
            {/* Sale lookup */}
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Број рачуна (са рачуна купца)</label>
              <div className="flex gap-2">
                <input
                  type="number"
                  value={saleId}
                  onChange={(e) => setSaleId(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), lookupSale())}
                  placeholder="нпр. 17490"
                  className="flex-1 rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors touch-target font-mono"
                />
                <button
                  type="button"
                  onClick={lookupSale}
                  disabled={loadingSale}
                  className="rounded-lg border border-border bg-secondary px-4 py-2.5 text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-muted transition-colors touch-target"
                >
                  <Search className="h-4 w-4" />
                </button>
              </div>
            </div>

            {saleData && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                className="rounded-lg bg-secondary/50 border border-border p-3 text-xs space-y-1"
              >
                <p className="font-medium text-foreground text-sm">Продаја #{saleData.id}</p>
                <p className="text-muted-foreground">
                  Датум: {saleData.created_at?.slice(0, 16).replace("T", " ")}
                </p>
                <p className="text-muted-foreground">Укупно: {fmt(saleData.total_amount)} РСД</p>
              </motion.div>
            )}

            {/* Whole-receipt checkbox */}
            {saleData && (
              <label className="flex items-center gap-3 cursor-pointer select-none group">
                <div
                  className={`w-5 h-5 rounded flex items-center justify-center border transition-colors ${
                    wholeReceipt
                      ? "bg-primary border-primary"
                      : "border-border bg-secondary group-hover:border-primary"
                  }`}
                  onClick={() => setWholeReceipt((v) => !v)}
                >
                  {wholeReceipt && <CheckSquare className="h-3.5 w-3.5 text-primary-foreground" />}
                </div>
                <span className="text-sm text-foreground font-medium">Цео рачун</span>
                <span className="text-xs text-muted-foreground">(повраћај свих ставки)</span>
              </label>
            )}

            {/* Item selector — shown only for partial refund */}
            {saleData && !wholeReceipt && (
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Артикал</label>
                <select
                  value={selectedItem}
                  onChange={(e) => handleItemChange(e.target.value)}
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors"
                >
                  {refundableItems.map((r, idx) => (
                    <option key={idx} value={r.item_name} disabled={r.refundable_quantity <= 0}>
                      {r.item_name}
                      {r.refundable_quantity > 0
                        ? ` (до ${r.refundable_quantity})`
                        : " — враћено"}
                    </option>
                  ))}
                </select>
                {selectedRefundable && selectedRefundable.refundable_quantity <= 0 && (
                  <p className="text-xs text-destructive mt-1">
                    Овај артикал је већ у потпуности враћен.
                  </p>
                )}
              </div>
            )}

            {/* Quantity + payment method for partial refund */}
            {saleData && !wholeReceipt && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-muted-foreground mb-1 block">
                    Количина
                    {selectedRefundable
                      ? ` (макс ${selectedRefundable.refundable_quantity})`
                      : ""}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={maxQty}
                    value={quantity}
                    onChange={(e) => {
                      const v = parseInt(e.target.value) || 1;
                      setQuantity(Math.min(v, maxQty));
                    }}
                    className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors font-mono touch-target"
                  />
                </div>
                <div>
                  <label className="text-xs text-muted-foreground mb-1 block">Начин повраћаја</label>
                  <PaymentButtons />
                </div>
              </div>
            )}

            {/* Payment method alone for whole receipt */}
            {saleData && wholeReceipt && (
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Начин повраћаја</label>
                <PaymentButtons />
              </div>
            )}

            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Разлог повраћаја</label>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setReasonCode("error")}
                  className={`flex-1 rounded-lg py-2.5 text-sm font-medium transition-all touch-target ${
                    reasonCode === "error"
                      ? "bg-primary text-primary-foreground"
                      : "bg-secondary text-secondary-foreground hover:bg-muted"
                  }`}
                >
                  Грешка
                </button>
                <button
                  type="button"
                  onClick={() => setReasonCode("budget_user")}
                  className={`flex-1 rounded-lg py-2.5 text-sm font-medium transition-all touch-target ${
                    reasonCode === "budget_user"
                      ? "bg-primary text-primary-foreground"
                      : "bg-secondary text-secondary-foreground hover:bg-muted"
                  }`}
                >
                  Буџетски корисник
                </button>
              </div>
              {reasonCode === "budget_user" && (
                <p className="text-xs text-muted-foreground mt-1">
                  Залихе се неће мењати - роба је заиста продата, рачун се рефундира само ради еФактуре.
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={
                refundMutation.isPending ||
                !saleData ||
                allFullyRefunded ||
                (!wholeReceipt &&
                  (!selectedItem || (selectedRefundable?.refundable_quantity ?? 0) <= 0))
              }
              className="w-full touch-target rounded-lg gradient-primary py-3 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all disabled:opacity-40 disabled:cursor-not-allowed glow-primary"
            >
              {refundMutation.isPending
                ? "Обрада..."
                : wholeReceipt
                ? "Изврши повраћај целог рачуна"
                : "Изврши повраћај"}
            </button>

            {allFullyRefunded && (
              <p className="text-xs text-center text-muted-foreground">
                Све ставке ове продаје су већ враћене.
              </p>
            )}
          </form>
        </div>

        {/* Refunds list */}
        <div className="rounded-xl border border-border bg-card p-5 shadow-card flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-foreground flex items-center gap-2">
              <Calendar className="h-4 w-4 text-primary" />
              Повраћаји за дан
            </h3>
            <DatePicker value={date} onChange={setDate} className="bg-secondary py-1.5" />
          </div>

          <div className="flex-1 overflow-auto space-y-2">
            {isLoading && <p className="text-muted-foreground text-sm">Учитавање...</p>}
            {!isLoading && refunds.length === 0 && (
              <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
                <RefreshCw className="h-10 w-10 mb-3 opacity-30" />
                <p className="text-sm">Нема повраћаја за овај дан</p>
              </div>
            )}
            {refunds.map((r: any, idx: number) => (
              <motion.div
                key={r.id || idx}
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: idx * 0.05 }}
                className="rounded-lg border border-border bg-secondary/30 p-3"
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="font-medium text-sm text-foreground">{r.item}</span>
                  <span className="font-mono text-sm font-medium text-destructive">
                    -{fmt(r.refund_amount || r.amount)} РСД
                  </span>
                </div>
                <div className="flex items-center gap-3 text-xs text-muted-foreground flex-wrap">
                  <span>Кол: {r.quantity}</span>
                  <span>•</span>
                  <span>{r.refund_method === "cash" ? "Готовина" : "Картица"}</span>
                  {r.original_sale_id && (
                    <>
                      <span>•</span>
                      <span>Продаја #{r.original_sale_id}</span>
                    </>
                  )}
                  {r.reason && (
                    <>
                      <span>•</span>
                      <span>{r.reason}</span>
                    </>
                  )}
                  {r.restock === 0 && (
                    <span className="rounded bg-accent/20 text-accent px-1.5 py-0.5">
                      без промене залиха
                    </span>
                  )}
                </div>
              </motion.div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

export default RefundsPage;
