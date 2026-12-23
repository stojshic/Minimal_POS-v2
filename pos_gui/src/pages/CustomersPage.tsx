import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { UserPlus, Edit2, Trash2, X, Check, Users, Search, Building2, User, Crown, CreditCard, Printer } from "lucide-react";
import { customersApi, Customer, SponsorPurchase } from "@/api/customers";
import { useToast } from "@/hooks/use-toast";
import { isBudgetUser, isLoyaltyBuyer } from "@/lib/customer";
import { useHiddenMode } from "@/contexts/HiddenModeContext";
import { DatePicker } from "@/components/ui/date-picker";
import { openPdfBlob } from "@/lib/openPdfBlob";
import { DeletePaymentButton } from "@/components/partners/DeletePaymentButton";
import { PartnerBalancesButtons } from "@/components/partners/PartnerBalancesButtons";
import { fmtDate } from "@/lib/format";

interface CustomerForm {
  name: string;
  company_name: string;
  pib: string;
  mb: string;
  jmbg: string;
  jbkjs: string;
  address: string;
  city: string;
  postal_code: string;
  phone: string;
  email: string;
  is_company: boolean;
  notes: string;
}

const emptyForm: CustomerForm = {
  name: "", company_name: "", pib: "", mb: "", jmbg: "", jbkjs: "",
  address: "", city: "", postal_code: "",
  phone: "", email: "", is_company: false, notes: "",
};

function CustomerDialog({
  open, onClose, onSave, initial,
}: {
  open: boolean;
  onClose: () => void;
  onSave: (data: Omit<Customer, "id" | "created_at">) => Promise<void>;
  initial?: Customer | null;
}) {
  // While the global hidden switch is on, this dialog is a "Лојалити" form
  // (name only, no fiscal receipt, free consumption) instead of a regular
  // customer form - for both new and existing customers.
  const { revealed, hide } = useHiddenMode();
  const [form, setForm] = useState<CustomerForm>(
    initial
      ? {
          name: initial.name,
          company_name: initial.company_name || "",
          pib: initial.pib || "",
          mb: initial.mb || "",
          jmbg: initial.jmbg || "",
          jbkjs: initial.jbkjs || "",
          address: initial.address || "",
          city: initial.city || "",
          postal_code: initial.postal_code || "",
          phone: initial.phone || "",
          email: initial.email || "",
          is_company: initial.is_company || false,
          notes: initial.notes || "",
        }
      : emptyForm
  );
  const [loading, setLoading] = useState(false);

  function set<K extends keyof CustomerForm>(field: K, value: CustomerForm[K]) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const payload = revealed
        ? {
            name: form.name, company_name: "", pib: "", mb: "", jmbg: "", jbkjs: "", address: "",
            city: "", postal_code: "", phone: "", email: "", notes: "",
            is_company: false, is_budget_user: false, is_loyalty_buyer: true,
          }
        : { ...form, is_budget_user: form.is_company && !!form.jbkjs.trim(), is_loyalty_buyer: false };
      await onSave(payload);
      hide();
      onClose();
    } finally {
      setLoading(false);
    }
  }

  if (!open) return null;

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
          className="w-full max-w-lg rounded-2xl border border-border bg-card shadow-card overflow-hidden max-h-[90vh] flex flex-col"
        >
          <div className="flex items-center justify-between border-b border-border px-6 py-4 shrink-0">
            <h2 className="text-lg font-bold text-foreground font-display">
              {revealed ? "Лојалити" : initial ? "Измени купца" : "Нови купац"}
            </h2>
            <button onClick={onClose} className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
              <X className="h-5 w-5" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-auto flex-1">
            {!revealed && (
            <div className="flex items-center gap-3 p-3 rounded-lg bg-secondary/50">
              <button
                type="button"
                onClick={() => set("is_company", false)}
                className={`flex-1 flex items-center justify-center gap-2 rounded-lg py-2 text-sm font-medium transition-all ${!form.is_company ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
              >
                <User className="h-4 w-4" /> Физичко лице
              </button>
              <button
                type="button"
                onClick={() => set("is_company", true)}
                className={`flex-1 flex items-center justify-center gap-2 rounded-lg py-2 text-sm font-medium transition-all ${form.is_company ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
              >
                <Building2 className="h-4 w-4" /> Правно лице
              </button>
            </div>
            )}

            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Назив / Пуно ime *</label>
              <input value={form.name} onChange={(e) => set("name", e.target.value)} required autoFocus
                className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors" />
            </div>

            {!revealed && form.is_company && (
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Назив фирме</label>
                <input value={form.company_name} onChange={(e) => set("company_name", e.target.value)}
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors" />
              </div>
            )}

            {!revealed && form.is_company && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-muted-foreground mb-1 block">ПИБ *</label>
                  <input value={form.pib} onChange={(e) => set("pib", e.target.value)} required
                    className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors font-mono" />
                </div>
                <div>
                  <label className="text-xs text-muted-foreground mb-1 block">МБ *</label>
                  <input value={form.mb} onChange={(e) => set("mb", e.target.value)} required
                    className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors font-mono" />
                </div>
              </div>
            )}

            {!revealed && form.is_company && (
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Буџетски корисник (ЈБКЈС)</label>
                <input value={form.jbkjs} onChange={(e) => set("jbkjs", e.target.value)} placeholder="Попуните само ако је буџетски корисник"
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors font-mono placeholder:font-sans" />
              </div>
            )}

            {!revealed && !form.is_company && (
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">ЈМБГ</label>
                <input value={form.jmbg} onChange={(e) => set("jmbg", e.target.value)}
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors font-mono" />
              </div>
            )}

            {!revealed && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Телефон</label>
                <input value={form.phone} onChange={(e) => set("phone", e.target.value)}
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors" />
              </div>
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">E-mail</label>
                <input type="email" value={form.email} onChange={(e) => set("email", e.target.value)}
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors" />
              </div>
            </div>
            )}

            {!revealed && (
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Адреса</label>
              <input value={form.address} onChange={(e) => set("address", e.target.value)}
                className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors" />
            </div>
            )}

            {!revealed && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Место</label>
                <input value={form.city} onChange={(e) => set("city", e.target.value)}
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors" />
              </div>
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">ПТТ</label>
                <input value={form.postal_code} onChange={(e) => set("postal_code", e.target.value)}
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors font-mono" />
              </div>
            </div>
            )}

            {!revealed && (
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Напомена</label>
              <textarea value={form.notes} onChange={(e) => set("notes", e.target.value)} rows={2}
                className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors resize-none" />
            </div>
            )}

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

function fmtMoney(n: number) {
  return (n || 0).toLocaleString("sr-RS", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

type QuickRange = "year" | "month" | "week" | "custom";

function quickRangeBounds(range: QuickRange, customStart: string, customEnd: string): { start?: string; end?: string } {
  const now = new Date();
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  if (range === "year") return { start: `${now.getFullYear()}-01-01`, end: `${now.getFullYear()}-12-31` };
  if (range === "month") {
    return { start: iso(new Date(now.getFullYear(), now.getMonth(), 1)), end: iso(new Date(now.getFullYear(), now.getMonth() + 1, 0)) };
  }
  if (range === "week") {
    const mondayOffset = (now.getDay() + 6) % 7; // Mon=0 .. Sun=6
    const monday = new Date(now);
    monday.setDate(now.getDate() - mondayOffset);
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    return { start: iso(monday), end: iso(sunday) };
  }
  return { start: customStart || undefined, end: customEnd || undefined };
}

const QUICK_RANGE_OPTIONS: { value: QuickRange; label: string }[] = [
  { value: "year", label: "Ова година" },
  { value: "month", label: "Овај месец" },
  { value: "week", label: "Ова недеља" },
  { value: "custom", label: "Прилагођено" },
];

function CustomerCardDialog({ customer, onClose }: { customer: Customer | null; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [quickRange, setQuickRange] = useState<QuickRange>("year");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentDate, setPaymentDate] = useState(new Date().toISOString().slice(0, 10));
  const [paymentNotes, setPaymentNotes] = useState("");

  const range = quickRangeBounds(quickRange, customStart, customEnd);

  const { data, isLoading } = useQuery({
    queryKey: ["customer-card", customer?.id, range.start, range.end],
    queryFn: () => customersApi.getCard(customer!.id, range),
    enabled: customer !== null,
  });

  const addPaymentMutation = useMutation({
    mutationFn: () =>
      customersApi.addPayment(customer!.id, {
        amount: parseFloat(paymentAmount) || 0,
        payment_date: paymentDate,
        notes: paymentNotes || undefined,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["customer-card", customer?.id] });
      setPaymentAmount("");
      setPaymentNotes("");
      toast({ description: "Уплата сачувана" });
    },
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка при чувању уплате" }),
  });

  function handleAddPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!(parseFloat(paymentAmount) > 0)) return;
    addPaymentMutation.mutate();
  }

  const loyalty = customer !== null && isLoyaltyBuyer(customer);

  const { data: sponsorPurchases = [] } = useQuery({
    queryKey: ["sponsor-purchases", customer?.id],
    queryFn: () => customersApi.getSponsorPurchases(customer!.id),
    enabled: customer !== null && loyalty,
  });

  const [adjustQty, setAdjustQty] = useState<Record<string, string>>({});

  const adjustMutation = useMutation({
    mutationFn: (p: { sale_id: number; item_name: string; quantity: number; kind: "return" | "settle" }) =>
      customersApi.adjustSponsorSale(customer!.id, p),
    onSuccess: (_res, vars) => {
      qc.invalidateQueries({ queryKey: ["customer-card", customer?.id] });
      qc.invalidateQueries({ queryKey: ["sponsor-purchases", customer?.id] });
      setAdjustQty((prev) => ({ ...prev, [`${vars.sale_id}-${vars.item_name}`]: "" }));
      toast({ description: vars.kind === "return" ? "Враћено у магацин" : "Спремно за фискалну продају" });
    },
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка при обради" }),
  });

  function handleSponsorAdjust(p: SponsorPurchase, kind: "return" | "settle") {
    const key = `${p.sale_id}-${p.item}`;
    const qty = parseFloat(adjustQty[key] ?? String(p.remaining));
    if (!(qty > 0) || qty > p.remaining) return;
    adjustMutation.mutate({ sale_id: p.sale_id, item_name: p.item, quantity: qty, kind });
  }

  async function handlePrint() {
    if (!customer) return;
    try {
      await openPdfBlob(() => customersApi.getCardPdfBlob(customer.id, range));
    } catch {
      toast({ variant: "destructive", description: "Грешка при отварању PDF-а" });
    }
  }

  if (customer === null) return null;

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
            <h2 className="text-lg font-bold text-foreground font-display flex items-center gap-2">
              <CreditCard className="h-5 w-5 text-primary" />
              Картица купца - {customer.company_name || customer.name}
            </h2>
            <div className="flex items-center gap-1">
              <button onClick={handlePrint} title="Штампај (PDF)"
                className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
                <Printer className="h-5 w-5" />
              </button>
              <button onClick={onClose} className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>

          <div className="overflow-auto flex-1 p-6 space-y-4">
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-lg border border-border bg-secondary/30 p-3">
                <p className="text-xs text-muted-foreground">Дугује</p>
                <p className="font-mono text-lg font-bold text-foreground">{fmtMoney(data?.total_duguje ?? 0)} РСД</p>
              </div>
              <div className="rounded-lg border border-border bg-secondary/30 p-3">
                <p className="text-xs text-muted-foreground">Потражује</p>
                <p className="font-mono text-lg font-bold text-foreground">{fmtMoney(data?.total_potrazuje ?? 0)} РСД</p>
              </div>
              <div className="rounded-lg border border-border bg-secondary/30 p-3">
                <p className="text-xs text-muted-foreground">Салдо</p>
                <p className={`font-mono text-lg font-bold ${(data?.closing_balance ?? 0) > 0 ? "text-destructive" : "text-success"}`}>
                  {fmtMoney(data?.closing_balance ?? 0)} РСД
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {QUICK_RANGE_OPTIONS.map((opt) => (
                <button key={opt.value} type="button" onClick={() => setQuickRange(opt.value)}
                  className={`rounded-lg px-3 py-2 text-xs font-medium transition-all ${
                    quickRange === opt.value ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground hover:bg-muted"
                  }`}>
                  {opt.label}
                </button>
              ))}
            </div>
            {quickRange === "custom" && (
              <div className="grid grid-cols-2 gap-3">
                <DatePicker value={customStart} onChange={setCustomStart} className="w-full" placeholder="Од" />
                <DatePicker value={customEnd} onChange={setCustomEnd} className="w-full" placeholder="До" />
              </div>
            )}
            <form onSubmit={handleAddPayment} className="rounded-lg border border-border bg-secondary/20 p-3 space-y-2">
              <p className="text-xs font-medium text-foreground">Унеси уплату</p>
              <div className="grid grid-cols-3 gap-2">
                <div className="relative">
                  <input type="number" step="0.01" min="0" value={paymentAmount} onChange={(e) => setPaymentAmount(e.target.value)}
                    placeholder="Износ" required
                    className="w-full rounded-lg border border-border bg-card pl-3 pr-8 py-2 text-sm text-foreground focus:outline-none focus:border-primary transition-colors font-mono" />
                  {paymentAmount !== "" && (
                    <button
                      type="button"
                      onClick={() => setPaymentAmount("")}
                      className="absolute right-1 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:text-foreground"
                      aria-label="Обриши износ"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <DatePicker value={paymentDate} onChange={setPaymentDate} className="w-full" />
                <input type="text" value={paymentNotes} onChange={(e) => setPaymentNotes(e.target.value)}
                  placeholder="Напомена (опционо)"
                  className="rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground focus:outline-none focus:border-primary transition-colors" />
              </div>
              <button type="submit" disabled={addPaymentMutation.isPending}
                className="w-full rounded-lg gradient-primary py-2 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all disabled:opacity-50 touch-target">
                {addPaymentMutation.isPending ? "Чување..." : "Сачувај уплату"}
              </button>
            </form>

            {loyalty && sponsorPurchases.some((p) => p.remaining > 0) && (
              <div className="rounded-lg border border-border bg-secondary/20 p-3 space-y-2">
                <p className="text-xs font-medium text-foreground">
                  Лојалити ставке на дугу - врати неискоришћено
                </p>
                <div className="space-y-2">
                  {sponsorPurchases.filter((p) => p.remaining > 0).map((p) => {
                    const key = `${p.sale_id}-${p.item}`;
                    return (
                      <div key={key} className="flex items-center gap-2 flex-wrap text-xs">
                        <span className="text-muted-foreground whitespace-nowrap">{fmtDate(p.date)}</span>
                        <span className="text-foreground font-medium flex-1 min-w-[8rem]">{p.item}</span>
                        <span className="text-muted-foreground whitespace-nowrap">преостало: {p.remaining}</span>
                        <input type="number" step="any" min="0" max={p.remaining}
                          placeholder={String(p.remaining)}
                          value={adjustQty[key] ?? ""}
                          onChange={(e) => setAdjustQty((prev) => ({ ...prev, [key]: e.target.value }))}
                          className="w-20 rounded-lg border border-border bg-card px-2 py-1.5 text-xs text-foreground focus:outline-none focus:border-primary transition-colors font-mono" />
                        <button type="button" disabled={adjustMutation.isPending}
                          onClick={() => handleSponsorAdjust(p, "return")}
                          title="Врати у магацин, без наплате"
                          className="rounded-md px-2 py-1.5 text-xs font-medium bg-secondary text-secondary-foreground hover:bg-muted transition-colors disabled:opacity-50">
                          Врати
                        </button>
                        {/* "Намири" (settle - restock so the item can be properly
                            re-sold and fiscally paid for) is deliberately hidden
                            for now - see project memory sponsor_settle_deferred. */}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="rounded-lg border border-border overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-secondary/50">
                  <tr>
                    <th className="text-left px-3 py-2 text-xs font-medium text-muted-foreground">Датум</th>
                    <th className="text-left px-3 py-2 text-xs font-medium text-muted-foreground">Бр.</th>
                    <th className="text-left px-3 py-2 text-xs font-medium text-muted-foreground">Опис</th>
                    <th className="text-right px-3 py-2 text-xs font-medium text-muted-foreground">Дугује</th>
                    <th className="text-right px-3 py-2 text-xs font-medium text-muted-foreground">Потражује</th>
                    <th className="text-right px-3 py-2 text-xs font-medium text-muted-foreground">Салдо</th>
                  </tr>
                </thead>
                <tbody>
                  {isLoading && (
                    <tr><td colSpan={6} className="text-center py-8 text-muted-foreground text-sm">Учитавање...</td></tr>
                  )}
                  {!isLoading && data && (
                    <tr className="border-t border-border bg-secondary/20">
                      <td className="px-3 py-2 text-xs text-muted-foreground whitespace-nowrap">{range.start ? fmtDate(range.start) : "—"}</td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">0</td>
                      <td className="px-3 py-2 text-xs text-foreground font-medium">Почетно стање</td>
                      <td className="px-3 py-2"></td>
                      <td className="px-3 py-2"></td>
                      <td className="px-3 py-2 text-right font-mono text-xs text-foreground">{fmtMoney(data.opening_balance)}</td>
                    </tr>
                  )}
                  {!isLoading && data?.rows.map((e, idx) => (
                    <tr key={idx} className="border-t border-border hover:bg-secondary/20 transition-colors">
                      <td className="px-3 py-2 text-xs text-muted-foreground whitespace-nowrap">{fmtDate(e.date)}</td>
                      <td className="px-3 py-2 text-xs text-muted-foreground whitespace-nowrap">{e.ref}</td>
                      <td className="px-3 py-2 text-xs text-foreground">
                        {e.kind === "sale" || e.kind === "invoice" || e.kind === "sponsor_sale"
                          ? e.items?.map((it) => `${it.item} x${it.quantity}`).join(", ") || "—"
                          : e.kind === "settled"
                          ? "Ручно означено плаћено"
                          : e.kind === "sponsor_return"
                          ? `Враћено (лојалити, без наплате): ${e.notes || ""}`
                          : e.kind === "sponsor_settle"
                          ? `Спремно за фискалну продају: ${e.notes || ""}`
                          : e.notes || "Уплата"}
                        <DeletePaymentButton entry={e} />
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-xs text-destructive">{e.duguje ? fmtMoney(e.duguje) : ""}</td>
                      <td className="px-3 py-2 text-right font-mono text-xs text-success">{e.potrazuje ? fmtMoney(e.potrazuje) : ""}</td>
                      <td className="px-3 py-2 text-right font-mono text-xs font-medium text-foreground">{fmtMoney(e.saldo)}</td>
                    </tr>
                  ))}
                  {!isLoading && data && data.rows.length === 0 && (
                    <tr><td colSpan={6} className="text-center py-8 text-muted-foreground text-sm">Нема промета у изабраном периоду.</td></tr>
                  )}
                </tbody>
                {!isLoading && data && (
                  <tfoot>
                    <tr className="border-t-2 border-border bg-secondary/30 font-bold">
                      <td className="px-3 py-2 text-xs text-muted-foreground whitespace-nowrap"></td>
                      <td className="px-3 py-2 text-xs text-muted-foreground whitespace-nowrap"></td>
                      <td className="px-3 py-2 text-xs text-foreground">Укупно</td>
                      <td className="px-3 py-2 text-right font-mono text-xs text-foreground">{fmtMoney(data.total_duguje)}</td>
                      <td className="px-3 py-2 text-right font-mono text-xs text-foreground">{fmtMoney(data.total_potrazuje)}</td>
                      <td className="px-3 py-2 text-right font-mono text-xs text-foreground">{fmtMoney(data.closing_balance)}</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

const CustomersPage = () => {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [editCustomer, setEditCustomer] = useState<Customer | null | undefined>(undefined);
  const [cardCustomer, setCardCustomer] = useState<Customer | null>(null);
  const [search, setSearch] = useState("");
  // Reveals "Lojaliti" buyers in this list (the global hidden switch).
  const { revealed } = useHiddenMode();

  const { data: customers = [], isLoading } = useQuery({
    queryKey: ["customers", search, revealed],
    queryFn: () => customersApi.list(search || undefined, { includeLoyalty: revealed }),
    placeholderData: (prev: any) => prev,
  });

  const createMutation = useMutation({
    mutationFn: (d: Omit<Customer, "id" | "created_at">) => customersApi.create(d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["customers"] }); toast({ description: "Купац додат" }); },
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка при додавању" }),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, d }: { id: number; d: Omit<Customer, "id" | "created_at"> }) => customersApi.update(id, d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["customers"] }); toast({ description: "Купац измењен" }); },
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка при измени" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => customersApi.delete(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["customers"] }); toast({ description: "Купац обрисан" }); },
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка при брисању" }),
  });

  async function handleSave(data: Omit<Customer, "id" | "created_at">) {
    if (editCustomer === null) await createMutation.mutateAsync(data);
    else if (editCustomer) await updateMutation.mutateAsync({ id: editCustomer.id, d: data });
  }

  function handleDelete(c: Customer) {
    if (!confirm(`Обриши купца "${c.name}"?`)) return;
    deleteMutation.mutate(c.id);
  }

  return (
    <div className="flex flex-col h-[calc(100vh-var(--topbar-h,48px))] overflow-hidden p-4 lg:p-6 gap-4">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground font-display">Купци</h1>
          <p className="text-sm text-muted-foreground">{customers.length} купаца</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <PartnerBalancesButtons own="customers" />
          <button
            onClick={() => setEditCustomer(null)}
            className="flex items-center gap-2 rounded-lg gradient-primary px-4 py-2.5 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all touch-target glow-primary"
          >
            <UserPlus className="h-4 w-4" />
            Нови купац
          </button>
        </div>
      </div>

      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Претрага по имену или фирми..."
          className="w-full rounded-lg border border-border bg-card pl-10 pr-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors touch-target"
        />
      </div>

      <div className="flex-1 overflow-auto rounded-xl border border-border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-secondary/50 sticky top-0">
            <tr>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground">Назив</th>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground hidden sm:table-cell">ПИБ / ЈМБГ</th>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground hidden md:table-cell">Место</th>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground hidden lg:table-cell">Телефон</th>
              <th className="px-4 py-3 w-20"></th>
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr><td colSpan={5} className="text-center py-8 text-muted-foreground text-sm">Учитавање...</td></tr>
            )}
            {!isLoading && customers.length === 0 && (
              <tr>
                <td colSpan={5}>
                  <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
                    <Users className="h-12 w-12 mb-3 opacity-30" />
                    <p className="text-sm">Нема купаца</p>
                  </div>
                </td>
              </tr>
            )}
            {customers.map((c, idx) => (
              <motion.tr
                key={c.id}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: idx * 0.02 }}
                onClick={() => setCardCustomer(c)}
                className="border-t border-border hover:bg-secondary/30 transition-colors cursor-pointer"
              >
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <div className={`h-7 w-7 rounded-full flex items-center justify-center shrink-0 ${isLoyaltyBuyer(c) ? "bg-amber-500/15" : c.is_company ? "bg-primary/20" : "bg-secondary"}`}>
                      {isLoyaltyBuyer(c) ? (
                        <Crown className="h-3.5 w-3.5 text-amber-500" />
                      ) : c.is_company ? (
                        <Building2 className="h-3.5 w-3.5 text-primary" />
                      ) : (
                        <User className="h-3.5 w-3.5 text-muted-foreground" />
                      )}
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <p className="font-medium text-foreground">{c.name}</p>
                        {isBudgetUser(c) && (
                          <span className="bg-primary/15 text-primary text-[10px] rounded px-1.5 py-0.5">Буџетски</span>
                        )}
                        {isLoyaltyBuyer(c) && (
                          <span className="bg-amber-500/15 text-amber-500 text-[10px] rounded px-1.5 py-0.5">Лојалити</span>
                        )}
                      </div>
                      {c.company_name && <p className="text-xs text-muted-foreground">{c.company_name}</p>}
                    </div>
                  </div>
                </td>
                <td className="px-4 py-3 font-mono text-xs text-muted-foreground hidden sm:table-cell">
                  {isLoyaltyBuyer(c) ? "Лојалити" : c.pib || c.jmbg || "—"}
                </td>
                <td className="px-4 py-3 text-muted-foreground hidden md:table-cell">{isLoyaltyBuyer(c) ? "Лојалити" : c.city || "—"}</td>
                <td className="px-4 py-3 font-mono text-xs text-muted-foreground hidden lg:table-cell">{isLoyaltyBuyer(c) ? "Лојалити" : c.phone || "—"}</td>
                <td className="px-4 py-3">
                  <div className="flex items-center justify-end gap-1">
                    <button onClick={(e) => { e.stopPropagation(); setEditCustomer(c); }}
                      className="rounded-md p-1.5 text-muted-foreground hover:text-foreground hover:bg-muted transition-colors">
                      <Edit2 className="h-4 w-4" />
                    </button>
                    <button onClick={(e) => { e.stopPropagation(); handleDelete(c); }}
                      className="rounded-md p-1.5 text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </td>
              </motion.tr>
            ))}
          </tbody>
        </table>
      </div>

      <CustomerDialog
        key={editCustomer === undefined ? "closed" : editCustomer?.id ?? "new"}
        open={editCustomer !== undefined}
        onClose={() => setEditCustomer(undefined)}
        onSave={handleSave}
        initial={editCustomer ?? null}
      />

      <CustomerCardDialog key={cardCustomer?.id ?? "closed"} customer={cardCustomer} onClose={() => setCardCustomer(null)} />
    </div>
  );
};

export default CustomersPage;
