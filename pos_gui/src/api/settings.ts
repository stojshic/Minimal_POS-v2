import api from "./api";

export const settingsApi = {
  get: () => api.get("/settings").then((r) => r.data),
  update: (data: Partial<{ name: string; address: string; pib: string; pfr_number: string; cashier: string }>) =>
    api.put("/settings", data).then((r) => r.data),
  getTheme: (): Promise<{ theme_id: string }> =>
    api.get("/settings/theme").then((r) => r.data),
  setTheme: (theme_id: string) =>
    api.put("/settings/theme", { theme_id }).then((r) => r.data),
};
