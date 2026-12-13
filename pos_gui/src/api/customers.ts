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
  is_budget_user?: boolean;
  is_loyalty_buyer?: boolean;
  notes?: string;
  created_at?: string;
}

export interface ListCustomersOptions {
  /** Include "Lojaliti" buyers alongside regular customers (admin list reveal). */
  includeLoyalty?: boolean;
  /** Only "Lojaliti" buyers - used by the hidden loyalty-buyer pickers. */
  loyaltyOnly?: boolean;
}

export interface UnpaidWireTransferSale {
  id: number;
  total_amount: number;
  created_at: string;
  notes?: string;
}

export const customersApi = {
  list: (q?: string, opts?: ListCustomersOptions): Promise<Customer[]> =>
    api
      .get("/customers", {
        params: {
          ...(q ? { q } : {}),
          ...(opts?.includeLoyalty ? { include_loyalty: true } : {}),
          ...(opts?.loyaltyOnly ? { loyalty_only: true } : {}),
        },
      })
      .then((r) => r.data),

  create: (data: Omit<Customer, "id" | "created_at">): Promise<Customer> =>
    api.post("/customers", data).then((r) => r.data),

  update: (id: number, data: Omit<Customer, "id" | "created_at">): Promise<Customer> =>
    api.put(`/customers/${id}`, data).then((r) => r.data),

  delete: (id: number): Promise<void> =>
    api.delete(`/customers/${id}`),

  getUnpaidWireTransfers: (id: number): Promise<UnpaidWireTransferSale[]> =>
    api.get(`/customers/${id}/unpaid-wire-transfers`).then((r) => r.data),
};
