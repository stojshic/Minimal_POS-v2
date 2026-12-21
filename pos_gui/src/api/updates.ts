import api from "./api";

export interface LocalVersion {
  current_version: string;
}

export interface UpdateStatus {
  current_version: string;
  latest_version: string;
  update_available: boolean;
}

export interface ApplyUpdateResult {
  started: boolean;
  message: string;
}

export const updatesApi = {
  /** No outbound GitHub call - safe to fetch automatically on page load. */
  getLocalVersion: (): Promise<LocalVersion> =>
    api.get("/updates/local-version").then((r) => r.data),
  checkStatus: (): Promise<UpdateStatus> =>
    api.get("/updates/status").then((r) => r.data),
  apply: (): Promise<ApplyUpdateResult> =>
    api.post("/updates/apply").then((r) => r.data),
};
