import api from "./api";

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
  checkStatus: (): Promise<UpdateStatus> =>
    api.get("/updates/status").then((r) => r.data),
  apply: (): Promise<ApplyUpdateResult> =>
    api.post("/updates/apply").then((r) => r.data),
};
