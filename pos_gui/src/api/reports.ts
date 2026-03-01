import api from "./api";

export const reportsApi = {
  daily: (date: string) =>
    api.get("/reports/daily", { params: { date } }).then((r) => r.data),

  weekly: (year: number, week: number) =>
    api.get("/reports/weekly", { params: { year, week } }).then((r) => r.data),

  monthly: (year: number, month: number) =>
    api.get("/reports/monthly", { params: { year, month } }).then((r) => r.data),

  topSellers: (days = 30, limit = 20) =>
    api.get("/reports/top-sellers", { params: { days, limit } }).then((r) => r.data),

  cashReconciliation: (date: string, actual_cash = 0) =>
    api
      .get("/reports/cash-reconciliation", { params: { date, actual_cash } })
      .then((r) => r.data),
};
