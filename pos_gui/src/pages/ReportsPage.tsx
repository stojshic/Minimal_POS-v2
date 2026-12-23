import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { TrendingUp, DollarSign, ShoppingBag, BarChart3, Calendar, RefreshCw, Clock, Wallet, EyeOff, Landmark, Users, Printer, Undo2, X, ChefHat } from "lucide-react";
import { reportsApi, ReportPrintResult } from "@/api/reports";
import { KitchenReport } from "@/components/reports/KitchenReport";
import { settingsApi } from "@/api/settings";
import { licenseApi } from "@/api/license";
import { useAuth } from "@/contexts/AuthContext";
import { useFeatures } from "@/hooks/useFeatures";
import { useHiddenMode } from "@/contexts/HiddenModeContext";
import { useToast } from "@/hooks/use-toast";
import { useEscapeToClose } from "@/hooks/useEscapeToClose";
import { isoWeek, periodBounds, toISO } from "@/lib/reportPeriod";
import { fmtDate } from "@/lib/format";
import { printA4Report } from "@/lib/printA4Report";
import { InternalSalesSection } from "@/components/reports/InternalSalesSection";
import { DatePicker } from "@/components/ui/date-picker";

// The business day runs 05:00->05:00, not midnight->midnight - matches the
// shared DATE(created_at, '-5 hours') boundary the backend's reports use
// throughout (see pos_db_layer.py), so "today" still means last night's
// still-open business day until 5am.
const businessNow = () => new Date(Date.now() - 5 * 60 * 60 * 1000);
const today = () => toISO(businessNow());
const thisYear = new Date().getFullYear();
const thisMonth = new Date().getMonth() + 1;

const MONTHS = ["јануар","фебруар","март","април","мај","јун","јул","август","септембар","октобар","новембар","децембар"];

function fmt(n: number) {
  return (n || 0).toLocaleString("sr-RS", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function StatCard({ label, value, icon: Icon }: { label: string; value: string; icon: any }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="rounded-xl border border-border bg-card p-5 shadow-card"
    >
      <div className="flex items-center justify-between mb-3">
        <div className="rounded-lg bg-primary/10 p-2.5">
          <Icon className="h-5 w-5 text-primary" />
        </div>
        <TrendingUp className="h-4 w-4 text-success" />
      </div>
      <p className="text-xs text-muted-foreground mb-1">{label}</p>
      <p className="font-mono text-xl font-bold text-foreground">{value}</p>
    </motion.div>
  );
}

function TopItems({ items }: { items: any[] }) {
  const max = Math.max(...items.map((p) => p.revenue || p.total_revenue || 0), 1);
  return (
    <div className="rounded-xl border border-border bg-card p-5 shadow-card">
      <div className="flex items-center gap-2 mb-4">
        <Calendar className="h-4 w-4 text-primary" />
        <h3 className="font-semibold text-foreground">Најпродаванији артикли</h3>
      </div>
      <div className="space-y-3">
        {items.slice(0, 10).map((item, idx) => {
          const rev = item.revenue || item.total_revenue || 0;
          return (
            <motion.div
              key={idx}
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: idx * 0.05 }}
              className="flex items-center gap-4"
            >
              <span className="w-6 text-sm text-muted-foreground font-mono text-right">{idx + 1}.</span>
              <div className="flex-1">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-sm font-medium text-foreground">{item.name || item.item}</span>
                  <span className="text-sm font-mono text-primary font-medium">{fmt(rev)} РСД</span>
                </div>
                <div className="h-2 rounded-full bg-secondary overflow-hidden">
                  <motion.div
                    initial={{ width: 0 }}
                    animate={{ width: `${(rev / max) * 100}%` }}
                    transition={{ duration: 0.6, delay: idx * 0.1 }}
                    className="h-full rounded-full gradient-primary"
                  />
                </div>
                <span className="text-xs text-muted-foreground">{item.quantity || item.total_quantity || 0} ком</span>
              </div>
            </motion.div>
          );
        })}
        {items.length === 0 && <p className="text-muted-foreground text-sm text-center py-6">Нема података</p>}
      </div>
    </div>
  );
}

function VatBreakdown({ vat_breakdown }: { vat_breakdown: Record<string, { base: number; vat: number; total: number }> }) {
  const entries = Object.entries(vat_breakdown || {});
  if (entries.length === 0) return null;
  return (
    <div className="rounded-xl border border-border bg-card p-5 shadow-card">
      <h3 className="font-semibold text-foreground mb-4">ПДВ рекапитулација</h3>
      <div className="overflow-auto">
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className="text-left pb-2 text-xs font-medium text-muted-foreground">Стопа</th>
              <th className="text-right pb-2 text-xs font-medium text-muted-foreground">Основица</th>
              <th className="text-right pb-2 text-xs font-medium text-muted-foreground">ПДВ</th>
              <th className="text-right pb-2 text-xs font-medium text-muted-foreground">Укупно</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {entries.map(([rate, vals]) => (
              <tr key={rate}>
                <td className="py-2 font-mono text-foreground">{(parseFloat(rate) * 100).toFixed(0)}%</td>
                <td className="py-2 text-right font-mono text-muted-foreground">{fmt(vals.base)} РСД</td>
                <td className="py-2 text-right font-mono text-primary">{fmt(vals.vat)} РСД</td>
                <td className="py-2 text-right font-mono font-medium text-foreground">{fmt(vals.total)} РСД</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function HourlySales({ hourly_sales }: { hourly_sales: [string, { transactions: number; revenue: number }][] }) {
  if (!hourly_sales || hourly_sales.length === 0) return null;
  const maxRev = Math.max(...hourly_sales.map(([, v]) => v.revenue), 1);
  return (
    <div className="rounded-xl border border-border bg-card p-5 shadow-card">
      <div className="flex items-center gap-2 mb-4">
        <Clock className="h-4 w-4 text-primary" />
        <h3 className="font-semibold text-foreground">Продаја по сатима</h3>
      </div>
      <div className="flex items-end gap-1.5 h-28">
        {hourly_sales.map(([hour, data]) => (
          <div key={hour} className="flex-1 flex flex-col items-center gap-1 group">
            <div className="w-full flex flex-col justify-end h-20 relative">
              <div
                className="w-full rounded-t gradient-primary opacity-80 group-hover:opacity-100 transition-opacity"
                style={{ height: `${(data.revenue / maxRev) * 100}%`, minHeight: 2 }}
                title={`${data.transactions} трансакција, ${fmt(data.revenue)} РСД`}
              />
            </div>
            <span className="text-[10px] text-muted-foreground font-mono">{hour}h</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function RefundSummary({ refunds, total_refunds, refund_count }: { refunds: any[]; total_refunds: number; refund_count: number }) {
  if (refund_count === 0 && refunds?.length === 0) return null;
  return (
    <div className="rounded-xl border border-border bg-card p-5 shadow-card">
      <div className="flex items-center gap-2 mb-3">
        <RefreshCw className="h-4 w-4 text-destructive" />
        <h3 className="font-semibold text-foreground">Повраћаји</h3>
        <span className="ml-auto font-mono font-bold text-destructive">{fmt(total_refunds)} РСД</span>
      </div>
      <p className="text-sm text-muted-foreground mb-3">{refund_count} повраћаја</p>
      {refunds && refunds.length > 0 && (
        <div className="space-y-1 max-h-32 overflow-auto">
          {refunds.map((r: any, idx: number) => (
            <div key={idx} className="flex items-center justify-between text-sm">
              <span className="text-foreground truncate">{r.item_name || r.item}</span>
              <span className="font-mono text-destructive ml-4 shrink-0">-{fmt(r.refund_amount)} РСД</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function DailyTotalsTable({ daily_totals }: { daily_totals: any[] }) {
  if (!daily_totals || daily_totals.length === 0) return null;
  return (
    <div className="rounded-xl border border-border bg-card p-5 shadow-card">
      <h3 className="font-semibold text-foreground mb-4">Дневни промет</h3>
      <div className="overflow-auto">
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className="text-left pb-2 text-xs font-medium text-muted-foreground">Датум</th>
              <th className="text-right pb-2 text-xs font-medium text-muted-foreground hidden sm:table-cell">Трансакције</th>
              <th className="text-right pb-2 text-xs font-medium text-muted-foreground hidden md:table-cell">Готовина</th>
              <th className="text-right pb-2 text-xs font-medium text-muted-foreground hidden md:table-cell">Картица</th>
              <th className="text-right pb-2 text-xs font-medium text-muted-foreground">Промет</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {daily_totals.map((row: any, idx: number) => (
              <tr key={idx}>
                <td className="py-2 font-mono text-foreground text-xs">{row.date}</td>
                <td className="py-2 text-right text-muted-foreground hidden sm:table-cell">{row.transaction_count ?? row.transactions ?? 0}</td>
                <td className="py-2 text-right font-mono text-muted-foreground hidden md:table-cell">{fmt(row.cash)} РСД</td>
                <td className="py-2 text-right font-mono text-muted-foreground hidden md:table-cell">{fmt(row.card)} РСД</td>
                <td className="py-2 text-right font-mono font-medium text-primary">{fmt(row.total_revenue ?? row.revenue)} РСД</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CashReconciliationTab() {
  const [date, setDate] = useState(today());
  const [actualCash, setActualCash] = useState("");

  const { data, isLoading, refetch } = useQuery({
    queryKey: ["cash-reconciliation", date, actualCash],
    queryFn: () => reportsApi.cashReconciliation(date, parseFloat(actualCash) || 0),
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 flex-wrap">
        <DatePicker value={date} onChange={setDate} />
        <input
          type="number" step="0.01" value={actualCash}
          onChange={(e) => setActualCash(e.target.value)}
          placeholder="Стварна готовина у кеш-клади (опц.)"
          className="rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground focus:outline-none focus:border-primary w-60"
        />
        <button onClick={() => refetch()}
          className="rounded-lg gradient-primary px-4 py-2 text-sm font-medium text-primary-foreground">
          Освежи
        </button>
      </div>

      {isLoading && <p className="text-muted-foreground text-sm">Учитавање...</p>}

      {data && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div className="rounded-xl border border-border bg-card p-5">
            <p className="text-xs text-muted-foreground mb-1">Очекивана готовина</p>
            <p className="font-mono text-xl font-bold text-foreground">{fmt(data.expected_cash)} РСД</p>
          </div>
          <div className="rounded-xl border border-border bg-card p-5">
            <p className="text-xs text-muted-foreground mb-1">Кусур (укупно дат)</p>
            <p className="font-mono text-xl font-bold text-foreground">{fmt(data.total_change_given)} РСД</p>
          </div>
          <div className="rounded-xl border border-border bg-card p-5">
            <p className="text-xs text-muted-foreground mb-1">Трансакција</p>
            <p className="font-mono text-xl font-bold text-foreground">{data.sales_count ?? 0}</p>
          </div>
          <div className="rounded-xl border border-border bg-card p-5">
            <p className="text-xs text-muted-foreground mb-1">Повраћаји</p>
            <p className="font-mono text-xl font-bold text-destructive">{fmt(data.refunds_cash)} РСД</p>
          </div>
          {actualCash && (
            <>
              <div className="rounded-xl border border-border bg-card p-5">
                <p className="text-xs text-muted-foreground mb-1">Стварна готовина</p>
                <p className="font-mono text-xl font-bold text-foreground">{fmt(data.actual_cash)} РСД</p>
              </div>
              <div className={`rounded-xl border p-5 ${data.is_balanced ? "border-success bg-success/10" : "border-destructive bg-destructive/10"}`}>
                <p className="text-xs text-muted-foreground mb-1">Разлика</p>
                <p className={`font-mono text-xl font-bold ${data.is_balanced ? "text-success" : "text-destructive"}`}>
                  {data.difference >= 0 ? "+" : ""}{fmt(data.difference)} РСД
                </p>
                <p className="text-xs mt-1 font-medium">{data.is_balanced ? "✓ Балансирано" : "✗ Неусклађено"}</p>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

type Tab = "daily" | "weekly" | "monthly" | "period" | "top" | "cash";
const TABS: { id: Tab; label: string }[] = [
  { id: "daily", label: "Данас" },
  { id: "weekly", label: "Недеља" },
  { id: "monthly", label: "Месец" },
  { id: "period", label: "Период" },
  { id: "top", label: "Топ артикли" },
  { id: "cash", label: "Каса" },
];

function weekAgo(): string {
  const d = new Date();
  d.setDate(d.getDate() - 7);
  return d.toISOString().slice(0, 10);
}

function normalizeReport(d: any) {
  if (!d?.has_sales) return null;
  return {
    total_revenue: d.summary?.total_revenue ?? 0,
    transaction_count: d.summary?.total_transactions ?? 0,
    cash_total: d.payments?.cash ?? 0,
    card_total: d.payments?.card ?? 0,
    avg_transaction: d.summary?.avg_transaction ?? 0,
    avg_daily_revenue: d.summary?.avg_daily_revenue ?? 0,
    days_with_sales: d.summary?.days_with_sales ?? 0,
    total_refunds: d.summary?.total_refunds ?? 0,
    refund_count: d.summary?.refund_count ?? 0,
    top_items: (d.top_items ?? []).map(([name, stats]: [string, any]) => ({
      name, quantity: stats.quantity ?? 0, revenue: stats.revenue ?? 0,
    })),
    vat_breakdown: d.vat_breakdown ?? {},
    hourly_sales: d.hourly_sales ?? [],
    daily_totals: d.daily_totals ?? [],
    refunds: d.refunds ?? [],
  };
}

const ReportsPage = () => {
  const { isAdmin } = useAuth();
  const { features } = useFeatures();
  const [tab, setTab] = useState<Tab>("daily");
  const [date, setDate] = useState(today());
  const [year, setYear] = useState(thisYear);
  // Its own year, not the monthly tab's - see isoWeek.
  const [weekYear, setWeekYear] = useState(() => isoWeek(businessNow()).year);
  const [week, setWeek] = useState(() => isoWeek(businessNow()).week);
  const [month, setMonth] = useState(thisMonth);
  const [periodStart, setPeriodStart] = useState(weekAgo());
  const [periodEnd, setPeriodEnd] = useState(today());
  const [topDays, setTopDays] = useState(30);
  const { revealed } = useHiddenMode();

  // Whether a cashier (not just an admin) may use the Ctrl+F12 reveal on
  // this page to see the internal/non-fiscal sales section - admin-set
  // under Podešavanja > Dozvole, default "everyone".
  const { data: internalRevealPermission } = useQuery({
    queryKey: ["reports-internal-reveal-permission"],
    queryFn: settingsApi.getReportsInternalRevealPermission,
    staleTime: 5 * 60_000,
  });
  const canRevealInternal = isAdmin || (internalRevealPermission?.value ?? "everyone") === "everyone";

  const bounds = periodBounds(tab, { date, year: tab === "weekly" ? weekYear : year, week, month, periodStart, periodEnd });

  // Admin-only: swaps everything below the summary cards for the kitchen log.
  const [kitchenView, setKitchenView] = useState(false);
  const canShowKitchen = isAdmin && features.tables && bounds !== null;
  const showKitchen = canShowKitchen && kitchenView;

  const { data: wireTransferSummary } = useQuery({
    queryKey: ["report-wire-transfers", bounds?.start, bounds?.end],
    queryFn: () => reportsApi.wireTransferSummary(bounds!.start, bounds!.end),
    enabled: bounds !== null,
  });

  const { data: cashierSummary } = useQuery({
    queryKey: ["report-cashiers", bounds?.start, bounds?.end],
    queryFn: () => reportsApi.cashierSummary(bounds!.start, bounds!.end),
    enabled: features.multi_cashier && bounds !== null,
  });

  const { data: orderAdjustments } = useQuery({
    queryKey: ["report-order-adjustments", bounds?.start, bounds?.end],
    queryFn: () => reportsApi.orderAdjustments(bounds!.start, bounds!.end),
    enabled: isAdmin && features.tables && bounds !== null,
  });

  const { data: internal } = useQuery({
    queryKey: ["report-internal", bounds?.start, bounds?.end],
    queryFn: () => reportsApi.internal(bounds!.start, bounds!.end),
    enabled: revealed && canRevealInternal && bounds !== null,
    // Always refetch on reveal rather than serving a cached result from
    // before the most recent Ctrl+F12 settlement/sponsor sale - this data
    // is requested rarely enough that the extra request cost is negligible,
    // and showing a stale "0" right after a real settlement is worse.
    staleTime: 0,
  });

  const { data: daily, isLoading: l1 } = useQuery({
    queryKey: ["report-daily", date],
    queryFn: () => reportsApi.daily(date),
    select: normalizeReport,
    enabled: tab === "daily",
  });
  const { data: weekly, isLoading: l2 } = useQuery({
    queryKey: ["report-weekly", weekYear, week],
    queryFn: () => reportsApi.weekly(weekYear, week),
    select: normalizeReport,
    enabled: tab === "weekly",
  });
  const { data: monthly, isLoading: l3 } = useQuery({
    queryKey: ["report-monthly", year, month],
    queryFn: () => reportsApi.monthly(year, month),
    select: normalizeReport,
    enabled: tab === "monthly",
  });
  const { data: periodReport, isLoading: l5 } = useQuery({
    queryKey: ["report-period", bounds?.start, bounds?.end],
    queryFn: () => reportsApi.period(bounds!.start, bounds!.end),
    select: normalizeReport,
    enabled: tab === "period" && bounds !== null,
  });
  const { data: topRaw, isLoading: l4 } = useQuery({
    queryKey: ["report-top", topDays],
    queryFn: () => reportsApi.topSellers(topDays, 20),
    enabled: tab === "top",
  });

  const data = tab === "daily" ? daily : tab === "weekly" ? weekly : tab === "monthly" ? monthly : tab === "period" ? periodReport : null;
  const loading = l1 || l2 || l3 || l4 || l5;
  const topItems = Array.isArray(topRaw) ? topRaw : topRaw?.items ?? [];
  const isPeriod = tab === "weekly" || tab === "monthly" || tab === "period";

  const { toast } = useToast();
  const [preview, setPreview] = useState<{ text: string; title: string } | null>(null);

  const { data: licenseStatus } = useQuery({
    queryKey: ["license-status"],
    queryFn: licenseApi.getStatus,
    staleTime: 60 * 60 * 1000,
  });

  // DEMO mode never actually reaches a real printer/fiscal device (see
  // TicketPrintRouter.dispatch) - show what would have been printed instead,
  // same reasoning as TableOrderPage's kitchen/bill ticket preview and the
  // on-screen sale receipt (SaleReceiptDialog). Outside demo mode, the
  // preview is still the existing "no printer configured" fallback.
  const printMutation = useMutation({
    mutationFn: (): Promise<ReportPrintResult> => {
      // Same gate as the on-screen Интерно section above - only ask the
      // ticket to include the hidden non-fiscal/loyalty totals when the
      // Ctrl+F12 reveal is active and the viewer is allowed to see them;
      // the server re-checks the permission itself regardless.
      const includeInternal = revealed && canRevealInternal;
      if (tab === "weekly") return reportsApi.printWeekly(weekYear, week, includeInternal, bounds?.start, bounds?.end);
      if (tab === "monthly") return reportsApi.printMonthly(year, month, includeInternal, bounds?.start, bounds?.end);
      if (tab === "period") return reportsApi.printPeriod(periodStart, periodEnd, includeInternal);
      if (tab === "top") return reportsApi.printTopSellers(topDays, 20);
      return reportsApi.printDaily(date, includeInternal);
    },
    onSuccess: (result) => {
      toast({ description: result.message, variant: result.printed ? "default" : "destructive" });
      if ((!result.printed || licenseStatus?.demo_mode) && result.ticket_text) {
        setPreview({
          text: result.ticket_text,
          title: licenseStatus?.demo_mode ? "Преглед (DEMO режим)" : "Преглед (штампач није подешен)",
        });
      }
    },
    onError: () => {
      toast({ description: "Грешка при штампању извештаја", variant: "destructive" });
    },
  });

  const a4PrintMutation = useMutation({
    mutationFn: ({ start, end }: { start: string; end: string }) => reportsApi.a4(start, end),
    onSuccess: printA4Report,
    onError: () => {
      toast({ description: "Грешка при штампању извештаја", variant: "destructive" });
    },
  });

  useEscapeToClose(!!preview, () => setPreview(null));

  return (
    <div className="flex flex-col h-[calc(100vh-var(--topbar-h,48px))] overflow-auto p-4 lg:p-6 gap-6">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground font-display">Извештаји</h1>
          <p className="text-sm text-muted-foreground">Преглед продаје и статистика</p>
        </div>
        <div className="flex items-center gap-1 rounded-lg bg-card border border-border p-1 flex-wrap">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`rounded-md px-3 py-2 text-sm font-medium transition-all touch-target ${
                tab === t.id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground hover:bg-muted"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Date controls */}
      {tab !== "cash" && (
        <div className="flex items-center gap-3 flex-wrap">
          {tab === "daily" && (
            <DatePicker value={date} onChange={setDate} />
          )}
          {tab === "weekly" && (<>
            <input type="number" value={weekYear} onChange={(e) => setWeekYear(+e.target.value)} min={2020} max={2030}
              className="w-24 rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground focus:outline-none focus:border-primary" />
            <span className="text-sm text-muted-foreground">Нед.</span>
            <input type="number" value={week} onChange={(e) => setWeek(+e.target.value)} min={1} max={53}
              className="w-16 rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground focus:outline-none focus:border-primary" />
            {bounds && (
              <span className="text-sm text-muted-foreground">{fmtDate(bounds.start)} – {fmtDate(bounds.end)}</span>
            )}
          </>)}
          {tab === "monthly" && (<>
            <input type="number" value={year} onChange={(e) => setYear(+e.target.value)} min={2020} max={2030}
              className="w-24 rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground focus:outline-none focus:border-primary" />
            <select value={month} onChange={(e) => setMonth(+e.target.value)}
              className="rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground focus:outline-none focus:border-primary">
              {MONTHS.map((m, i) => <option key={i+1} value={i+1}>{m}</option>)}
            </select>
          </>)}
          {tab === "period" && (<>
            <DatePicker value={periodStart} onChange={setPeriodStart} />
            <span className="text-sm text-muted-foreground">до</span>
            <DatePicker value={periodEnd} onChange={setPeriodEnd} />
          </>)}
          {tab === "top" && (
            <div className="flex gap-2">
              {[7,30,90,365].map((d) => (
                <button key={d} onClick={() => setTopDays(d)}
                  className={`rounded-lg px-4 py-2 text-sm font-medium transition-all ${
                    topDays === d ? "bg-primary text-primary-foreground" : "bg-card border border-border text-muted-foreground hover:text-foreground"
                  }`}>
                  {d}д
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={() => printMutation.mutate()}
            disabled={printMutation.isPending}
            className="flex items-center gap-2 rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium text-foreground hover:bg-muted transition-all disabled:opacity-50 touch-target"
          >
            <Printer className="h-4 w-4" />
            Штампај
          </button>
          {isAdmin && bounds && (
            <button
              type="button"
              onClick={() => a4PrintMutation.mutate(bounds)}
              disabled={a4PrintMutation.isPending}
              className="flex items-center gap-2 rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium text-foreground hover:bg-muted transition-all disabled:opacity-50 touch-target"
            >
              <Printer className="h-4 w-4" />
              А4 штампа
            </button>
          )}
          {canShowKitchen && (
            <button
              type="button"
              onClick={() => setKitchenView((shown) => !shown)}
              aria-pressed={showKitchen}
              className={`flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium transition-all touch-target ${
                showKitchen
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-card text-foreground hover:bg-muted"
              }`}
            >
              <ChefHat className="h-4 w-4" />
              Кухиња
            </button>
          )}
        </div>
      )}

      {loading && <p className="text-muted-foreground">Учитавање...</p>}

      {/* Cash reconciliation tab */}
      {tab === "cash" && <CashReconciliationTab />}

      {/* Summary cards */}
      {data && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard label="Промет" value={`${fmt(data.total_revenue)} РСД`} icon={DollarSign} />
            <StatCard label="Трансакције" value={String(data.transaction_count ?? 0)} icon={ShoppingBag} />
            <StatCard label="Готовина / Картица"
              value={`${fmt(data.cash_total)} / ${fmt(data.card_total)}`} icon={BarChart3} />
            {isPeriod && data.avg_daily_revenue > 0 && (
              <StatCard label={`Просечан дневни промет (${data.days_with_sales} дана)`}
                value={`${fmt(data.avg_daily_revenue)} РСД`} icon={Wallet} />
            )}
            {!isPeriod && data.avg_transaction > 0 && (
              <StatCard label="Просечна трансакција" value={`${fmt(data.avg_transaction)} РСД`} icon={Wallet} />
            )}
            {wireTransferSummary && wireTransferSummary.count > 0 && (
              <StatCard
                label={`Безготовинско (${wireTransferSummary.unpaid_count} неплаћено)`}
                value={`${fmt(wireTransferSummary.paid_total)} / ${fmt(wireTransferSummary.unpaid_total)} РСД`}
                icon={Landmark}
              />
            )}
            {/* Off-the-books (Ctrl+F12) total - in the same grid, right next
                to Безготовинско, instead of its own grid below. */}
            {revealed && canRevealInternal && internal && (
              <StatCard label="Интерно (нефискално)" value={`${fmt(internal.grand_total_value)} РСД`} icon={EyeOff} />
            )}
          </div>
        </>
      )}

      {showKitchen && <KitchenReport start={bounds!.start} end={bounds!.end} />}

      {!showKitchen && revealed && canRevealInternal && internal && <InternalSalesSection data={internal} />}

      {!showKitchen && data && (
        <>
          {cashierSummary?.is_admin && cashierSummary.rows.length > 0 && (
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              className="rounded-xl border border-border bg-card p-5 shadow-card"
            >
              <div className="flex items-center gap-2 mb-4">
                <Users className="h-4 w-4 text-primary" />
                <h3 className="font-semibold text-foreground">По касиру</h3>
              </div>
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted-foreground">
                    <th className="pb-2 font-medium">Касир</th>
                    <th className="pb-2 font-medium text-right">Трансакције</th>
                    <th className="pb-2 font-medium text-right">Промет</th>
                  </tr>
                </thead>
                <tbody>
                  {cashierSummary.rows.map((row) => (
                    <tr key={row.cashier_id ?? "unknown"} className="border-t border-border">
                      <td className="py-2 text-foreground">{row.full_name}</td>
                      <td className="py-2 text-right font-mono text-muted-foreground">{row.transaction_count}</td>
                      <td className="py-2 text-right font-mono font-medium text-primary">{fmt(row.total_revenue)} РСД</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </motion.div>
          )}

          {cashierSummary?.is_admin === false && (
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              className="rounded-xl border border-border bg-card p-5 shadow-card"
            >
              <div className="flex items-center gap-2 mb-4">
                <Users className="h-4 w-4 text-primary" />
                <h3 className="font-semibold text-foreground">По касиру</h3>
              </div>
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">Укупно (сви касири)</span>
                <span className="font-mono font-medium text-foreground">{fmt(cashierSummary.grand_total.total_revenue)} РСД</span>
              </div>
              <div className="flex items-center justify-between text-sm mt-2">
                <span className="text-muted-foreground">Ваш износ</span>
                <span className="font-mono font-medium text-primary">
                  {fmt(cashierSummary.own?.total_revenue ?? 0)} РСД
                </span>
              </div>
            </motion.div>
          )}

          {/* VAT breakdown */}
          {Object.keys(data.vat_breakdown).length > 0 && (
            <VatBreakdown vat_breakdown={data.vat_breakdown} />
          )}

          {/* Hourly sales (daily only) */}
          {tab === "daily" && data.hourly_sales.length > 0 && (
            <HourlySales hourly_sales={data.hourly_sales} />
          )}

          {/* Refunds */}
          {data.refund_count > 0 && (
            <RefundSummary refunds={data.refunds} total_refunds={data.total_refunds} refund_count={data.refund_count} />
          )}

          {/* Daily totals table for period reports */}
          {isPeriod && data.daily_totals.length > 0 && (
            <DailyTotalsTable daily_totals={data.daily_totals} />
          )}

          {/* Top items */}
          {data.top_items.length > 0 && <TopItems items={data.top_items} />}
        </>
      )}

      {/* Admin-only: reductions/removals of already-sent table orders, with
          their typed reasons - see TablePrintService.update_order_quantity/
          remove_order. Independent of whether there were any fiscal sales
          that day, same reasoning as the off-the-books section above. */}
      {!showKitchen && orderAdjustments && orderAdjustments.length > 0 && (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-xl border border-border bg-card p-5 shadow-card"
        >
          <div className="flex items-center gap-2 mb-4">
            <Undo2 className="h-4 w-4 text-primary" />
            <h3 className="font-semibold text-foreground">Умањења поруџбина (кухиња/шанк)</h3>
          </div>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="pb-2 font-medium">Сто</th>
                <th className="pb-2 font-medium">Артикал</th>
                <th className="pb-2 pr-4 font-medium text-right">Количина</th>
                <th className="pb-2 font-medium">Разлог</th>
                <th className="pb-2 font-medium">Касир</th>
              </tr>
            </thead>
            <tbody>
              {orderAdjustments.map((adj) => (
                <tr key={adj.id} className="border-t border-border align-top">
                  <td className="py-2 text-foreground whitespace-nowrap">{adj.table_name ?? "-"}</td>
                  <td className="py-2 text-foreground">{adj.item}</td>
                  <td className="py-2 pr-4 text-right font-mono text-muted-foreground whitespace-nowrap">
                    {adj.old_quantity} → {adj.new_quantity}
                  </td>
                  <td className="py-2 text-muted-foreground">{adj.reason}</td>
                  <td className="py-2 text-muted-foreground whitespace-nowrap">{adj.changed_by_name ?? "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </motion.div>
      )}

      {/* Top sellers tab */}
      {tab === "top" && !l4 && <TopItems items={topItems} />}

      <AnimatePresence>
        {preview && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm p-4"
            onClick={() => setPreview(null)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-2xl border border-border bg-card shadow-card overflow-hidden max-h-[85vh] flex flex-col"
            >
              <div className="flex items-center justify-between border-b border-border px-4 py-3 shrink-0">
                <h3 className="text-sm font-bold text-foreground">{preview.title}</h3>
                <button onClick={() => setPreview(null)} className="text-muted-foreground hover:text-foreground">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <pre className="flex-1 overflow-auto p-4 text-xs font-mono text-foreground whitespace-pre-wrap">{preview.text}</pre>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default ReportsPage;
