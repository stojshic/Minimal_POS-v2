import api from "./api";

export const usersApi = {
  list: () => api.get("/users").then((r) => r.data),
  create: (data: { username: string; password: string; full_name: string; role: string; pin?: string }) =>
    api.post("/users", data).then((r) => r.data),
  update: (id: number, data: Partial<{ username: string; full_name: string; role: string; password: string; is_active: boolean; pin: string }>) =>
    api.put(`/users/${id}`, data).then((r) => r.data),
  delete: (id: number) => api.delete(`/users/${id}`).then((r) => r.data),
};
