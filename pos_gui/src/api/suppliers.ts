import api from "./api";

export interface Supplier {
  id: number;
  name: string;
  company_name?: string;
  pib?: string;
  mb?: string;
  address?: string;
  city?: string;
  postal_code?: string;
  phone?: string;
  email?: string;
  notes?: string;
  created_at?: string;
}

export const suppliersApi = {
  list: (q?: string): Promise<Supplier[]> =>
    api.get("/suppliers", { params: q ? { q } : {} }).then((r) => r.data),

  create: (data: Omit<Supplier, "id" | "created_at">): Promise<Supplier> =>
    api.post("/suppliers", data).then((r) => r.data),

  update: (id: number, data: Omit<Supplier, "id" | "created_at">): Promise<Supplier> =>
    api.put(`/suppliers/${id}`, data).then((r) => r.data),

  delete: (id: number): Promise<void> =>
    api.delete(`/suppliers/${id}`),
};
