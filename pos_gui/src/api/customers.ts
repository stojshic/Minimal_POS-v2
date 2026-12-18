import api from "./api";

export interface Customer {
  id: number;
  name: string;
  company_name?: string;
  pib?: string;
  mb?: string;
  jmbg?: string;
  jbkjs?: string;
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

export interface CardSoldItem {
  id: number;
  item: string;
  item_price: number;
  quantity: number;
  total: number;
}

export interface CustomerPayment {
  id: number;
  customer_id: number;
  amount: number;
  payment_date: string;
  notes?: string;
  created_by?: number | null;
  created_at: string;
}

/** One row of the Duguje/Potrazuje/Saldo ledger. "sale" = a wire-transfer
 * purchase (Duguje); "payment" = a logged Kartica kupca uplata (Potrazuje);
 * "settled" = a bill History's "mark paid" button settled directly, without
 * going through a logged payment (also Potrazuje, dated when that happened).
 * "invoice"/"supplier_payment" only appear when this customer's PIB also
 * matches a supplier - the backend merges that supplier's ledger in too. */
export interface LedgerEntry {
  date: string;
  ref: string;
  kind: "sale" | "payment" | "settled" | "invoice" | "supplier_payment";
  items?: CardSoldItem[];
  notes?: string;
  duguje: number;
  potrazuje: number;
  saldo: number;
}

export interface CustomerCard {
  customer: Customer;
  opening_balance: number;
  rows: LedgerEntry[];
  total_duguje: number;
  total_potrazuje: number;
  closing_balance: number;
}

export interface CardDateRange {
  start?: string;
  end?: string;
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

  getCard: (id: number, range?: CardDateRange): Promise<CustomerCard> =>
    api
      .get(`/customers/${id}/card`, {
        params: { ...(range?.start ? { start: range.start } : {}), ...(range?.end ? { end: range.end } : {}) },
      })
      .then((r) => r.data),

  addPayment: (id: number, data: { amount: number; payment_date: string; notes?: string }): Promise<{ success: boolean; id: number }> =>
    api.post(`/customers/${id}/payments`, data).then((r) => r.data),

  getCardPdfBlob: (id: number, range?: CardDateRange): Promise<Blob> =>
    api
      .get(`/customers/${id}/card/pdf`, {
        params: { ...(range?.start ? { start: range.start } : {}), ...(range?.end ? { end: range.end } : {}) },
        responseType: "blob",
      })
      .then((r) => r.data),
};
