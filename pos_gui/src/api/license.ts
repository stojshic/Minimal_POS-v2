import api from "./api";

export interface LicenseFeatures {
  quantities: boolean;
  tables: boolean;
  multi_cashier: boolean;
  b2b: boolean;
}

export interface LicenseStatus {
  fiscal_mode: boolean;
  /** True when the license key is explicitly "DEMO", or the real license
   * is invalid/expired (either way, sales run in synthetic DEMO mode). */
  demo: boolean;
  warning: string | null;
  expires_at: string | null;
  features: LicenseFeatures;
}

export const licenseApi = {
  getStatus: (): Promise<LicenseStatus> =>
    api.get("/license/status").then((r) => r.data),
  recheck: (): Promise<LicenseStatus> =>
    api.post("/license/recheck").then((r) => r.data),
};
