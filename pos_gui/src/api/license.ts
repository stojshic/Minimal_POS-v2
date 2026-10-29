import api from "./api";

export interface LicenseStatus {
  fiscal_mode: boolean;
  warning: string | null;
  expires_at: string | null;
}

export const licenseApi = {
  getStatus: (): Promise<LicenseStatus> =>
    api.get("/license/status").then((r) => r.data),
};
