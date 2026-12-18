import api from "./api";

export interface LicenseFeatures {
  quantities: boolean;
  tables: boolean;
  multi_cashier: boolean;
  b2b: boolean;
  /** Whether Ctrl+F12 (or a store-configured equivalent, see ShortcutBindings'
   * reveal_hidden_mode) does anything at all - see HiddenModeContext. */
  hidden_mode: boolean;
}

export interface LicenseStatus {
  fiscal_mode: boolean;
  /** True only when the license key itself is literally "DEMO" - for the
   * license-status badge. See demo_mode for whether the store is currently
   * *behaving* as DEMO (which is broader). */
  demo: boolean;
  /** True when the store should run in DEMO mode right now: the license
   * key is "DEMO", the real license is invalid/expired, or an admin has
   * manually forced it on (Podešavanja > Podaci o fiskalnoj kasi) with an
   * otherwise valid license. Use this (not demo) to decide whether to offer
   * sending a receipt as Obuka Prodaja. */
  demo_mode: boolean;
  warning: string | null;
  expires_at: string | null;
  features: LicenseFeatures;
  /** null until this store's first successful license check (new install,
   * DEMO, or an old check still cached) - GET /api/settings's own
   * store_type is what actually drives the UI, falling back to config.py
   * until this is known. */
  store_type: "shop" | "restaurant" | null;
}

export const licenseApi = {
  getStatus: (): Promise<LicenseStatus> =>
    api.get("/license/status").then((r) => r.data),
  recheck: (): Promise<LicenseStatus> =>
    api.post("/license/recheck").then((r) => r.data),
};
