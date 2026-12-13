import api from "./api";

export interface StoreSettings {
  store_type: "shop" | "restaurant";
  name: string;
  address: string;
  pib: string;
  pfr_number: string;
  cashier: string;
}

export const settingsApi = {
  get: (): Promise<StoreSettings> => api.get("/settings").then((r) => r.data),
  update: (data: Partial<{ name: string; address: string; pib: string; pfr_number: string; cashier: string }>) =>
    api.put("/settings", data).then((r) => r.data),
  getTheme: (): Promise<{ theme_id: string }> =>
    api.get("/settings/theme").then((r) => r.data),
  setTheme: (theme_id: string) =>
    api.put("/settings/theme", { theme_id }).then((r) => r.data),

  getPaymentTypeEditPermission: (): Promise<{ value: "admin" | "everyone" }> =>
    api.get("/settings/payment-type-edit-permission").then((r) => r.data),
  setPaymentTypeEditPermission: (value: "admin" | "everyone") =>
    api.put("/settings/payment-type-edit-permission", { value }).then((r) => r.data),

  getReopenedOrderEditPermission: (): Promise<{ value: "allowed" | "disallowed" }> =>
    api.get("/settings/reopened-order-edit-permission").then((r) => r.data),
  setReopenedOrderEditPermission: (value: "allowed" | "disallowed") =>
    api.put("/settings/reopened-order-edit-permission", { value }).then((r) => r.data),

  getPosPreferences: (): Promise<PosPreferences> =>
    api.get("/settings/pos-preferences").then((r) => r.data),
  setPosPreferences: (data: PosPreferences) =>
    api.put("/settings/pos-preferences", data).then((r) => r.data),
};

export interface PosPreferences {
  receipt_close_ms: number;
  top_sellers_limit: number;
  quick_amounts: number[];
}

export const DEFAULT_POS_PREFERENCES: PosPreferences = {
  receipt_close_ms: 3000,
  top_sellers_limit: 30,
  quick_amounts: [500, 1000, 2000, 5000],
};
