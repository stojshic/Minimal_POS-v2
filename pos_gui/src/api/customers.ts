import api from "./api";

export interface Customer {
  id: number;
  name: string;
  company_name?: string;
  pib?: string;
  jmbg?: string;
  address?: string;
  city?: string;
  postal_code?: string;
  phone?: string;
  email?: string;
  is_company?: boolean;
  notes?: string;
  created_at?: string;
}

export const customersApi = {
  list: (q?: string): Promise<Customer[]> =>
    api.get("/customers", { params: q ? { q } : {} }).then((r) => r.data),

  create: (data: Omit<Customer, "id" | "created_at">): Promise<Customer> =>
    api.post("/customers", data).then((r) => r.data),

  update: (id: number, data: Omit<Customer, "id" | "created_at">): Promise<Customer> =>
    api.put(`/customers/${id}`, data).then((r) => r.data),

  delete: (id: number): Promise<void> =>
    api.delete(`/customers/${id}`),
};
