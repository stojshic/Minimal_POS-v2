import api from "./api";

export const reportsApi = {
  daily: (date: string) =>
    api.get("/reports/daily", { params: { date } }).then((r) => r.data),

  printDaily: (date: string, includeInternal = false): Promise<ReportPrintResult> =>
    api.post("/reports/daily/print", null, { params: { date, include_internal: includeInternal } }).then((r) => r.data),

  weekly: (year: number, week: number) =>
    api.get("/reports/weekly", { params: { year, week } }).then((r) => r.data),

  printWeekly: (year: number, week: number, includeInternal = false, internalStart?: string, internalEnd?: string): Promise<ReportPrintResult> =>
    api.post("/reports/weekly/print", null, {
      params: { year, week, include_internal: includeInternal, internal_start: internalStart, internal_end: internalEnd },
    }).then((r) => r.data),

  monthly: (year: number, month: number) =>
    api.get("/reports/monthly", { params: { year, month } }).then((r) => r.data),

  printMonthly: (year: number, month: number, includeInternal = false, internalStart?: string, internalEnd?: string): Promise<ReportPrintResult> =>
    api.post("/reports/monthly/print", null, {
      params: { year, month, include_internal: includeInternal, internal_start: internalStart, internal_end: internalEnd },
    }).then((r) => r.data),

  topSellers: (days = 30, limit = 20) =>
    api.get("/reports/top-sellers", { params: { days, limit } }).then((r) => r.data),

  printTopSellers: (days = 30, limit = 20): Promise<ReportPrintResult> =>
    api.post("/reports/top-sellers/print", null, { params: { days, limit } }).then((r) => r.data),

  cashReconciliation: (date: string, actual_cash = 0) =>
    api
      .get("/reports/cash-reconciliation", { params: { date, actual_cash } })
      .then((r) => r.data),

  internal: (start: string, end: string): Promise<InternalReport> =>
    api.get("/reports/internal", { params: { start, end } }).then((r) => r.data),

  period: (start: string, end: string) =>
    api.get("/reports/period", { params: { start, end } }).then((r) => r.data),

  printPeriod: (start: string, end: string, includeInternal = false): Promise<ReportPrintResult> =>
    api.post("/reports/period/print", null, { params: { start, end, include_internal: includeInternal } }).then((r) => r.data),

  a4: (start: string, end: string): Promise<A4Report> =>
    api.get("/reports/a4", { params: { start, end } }).then((r) => r.data),

  wireTransferSummary: (start: string, end: string): Promise<WireTransferSummary> =>
    api.get("/reports/wire-transfers", { params: { start, end } }).then((r) => r.data),

  cashierSummary: (start: string, end: string): Promise<CashierSummaryResponse> =>
    api.get("/reports/cashiers", { params: { start, end } }).then((r) => r.data),

  orderAdjustments: (start: string, end: string): Promise<OrderAdjustment[]> =>
    api.get("/reports/order-adjustments", { params: { start, end } }).then((r) => r.data),

  kitchen: (start: string, end: string): Promise<KitchenReport> =>
    api.get("/reports/kitchen", { params: { start, end } }).then((r) => r.data),
};

export interface A4VatRow {
  rate: number;
  base: number;
  vat: number;
  total: number;
}

export interface A4PaymentTotals {
  cash: number;
  card: number;
  other: number;
  total: number;
}

export interface A4Report {
  store_name: string;
  start_date: string;
  end_date: string;
  cashiers: (A4PaymentTotals & { name: string })[];
  totals: A4PaymentTotals;
  vat: A4VatRow[];
  /** Budžetski korisnik refunds: shown as positive, not subtracted from turnover. */
  refunds_bk: A4VatRow[];
  /** Real returns ("Greška"): negative, already subtracted from turnover and VAT. */
  refunds_gs: A4VatRow[];
}

export interface KitchenLogRow {
  id: number;
  table_name: string;
  item: string;
  quantity: number;
  reason: string;
  printed: number;
  user_name: string | null;
  created_at: string;
}

export interface KitchenReport {
  orders: KitchenLogRow[];
  stornos: KitchenLogRow[];
}

export interface OrderAdjustment {
  id: number;
  order_id: number;
  table_id: number | null;
  table_name: string | null;
  item: string;
  old_quantity: number;
  new_quantity: number;
  reason: string;
  changed_by: number | null;
  changed_by_name: string | null;
  created_at: string;
}

export interface ReportPrintResult {
  printed: boolean;
  message: string;
  ticket_text: string;
}

export interface WireTransferSummary {
  count: number;
  total: number;
  paid_total: number;
  unpaid_total: number;
  unpaid_count: number;
}

export interface CashierSummaryRow {
  cashier_id: number | null;
  full_name: string;
  transaction_count: number;
  total_revenue: number;
}

// Admins get every cashier's row; anyone else gets the grand total plus
// just their own row, never another cashier's individual numbers.
export interface CashierSummaryAdmin {
  is_admin: true;
  rows: CashierSummaryRow[];
}

export interface CashierSummaryOwn {
  is_admin: false;
  grand_total: { transaction_count: number; total_revenue: number };
  own: CashierSummaryRow | null;
}

export type CashierSummaryResponse = CashierSummaryAdmin | CashierSummaryOwn;

export interface InternalReportItem {
  item: string;
  quantity: number;
  total: number;
}

export interface InternalReportSponsor {
  sponsor_id: number | null;
  name: string;
  total_value: number;
  items: InternalReportItem[];
}

export interface InternalReport {
  non_fiscal: { count: number; total_amount: number; items: InternalReportItem[] };
  sponsors: InternalReportSponsor[];
  grand_total_value: number;
}
