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

export interface SupplierInvoiceItem {
  item: string;
  item_id?: number | null;
  price: number;
  quantity: number;
  total: number;
}

/** One row of the Kartica dobavljaca Duguje/Potrazuje/Saldo ledger.
 * "invoice" = a Prijem robe invoice billed to this supplier (Potrazuje, debt
 * the store owes until paid - there's no per-invoice "paid" flag);
 * "supplier_payment" = a logged uplata paying that debt down (Duguje).
 * "sale"/"payment"/"settled" only appear when this supplier's PIB also
 * matches a customer - the backend merges that customer's ledger in too. */
export interface SupplierLedgerEntry {
  date: string;
  ref: string;
  /** Only on logged payments: which one, and whose (customer or supplier id
   * depending on kind) - what deletePayment needs. */
  payment_id?: number;
  partner_id?: number;
  kind: "invoice" | "supplier_payment" | "sale" | "payment" | "settled";
  items?: SupplierInvoiceItem[];
  notes?: string;
  duguje: number;
  potrazuje: number;
  saldo: number;
}

export interface SupplierCard {
  supplier: Supplier;
  opening_balance: number;
  rows: SupplierLedgerEntry[];
  total_duguje: number;
  total_potrazuje: number;
  closing_balance: number;
}

export interface CardDateRange {
  start?: string;
  end?: string;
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

  getCard: (id: number, range?: CardDateRange): Promise<SupplierCard> =>
    api
      .get(`/suppliers/${id}/card`, {
        params: { ...(range?.start ? { start: range.start } : {}), ...(range?.end ? { end: range.end } : {}) },
      })
      .then((r) => r.data),

  addPayment: (id: number, data: { amount: number; payment_date: string; notes?: string }): Promise<{ success: boolean; id: number }> =>
    api.post(`/suppliers/${id}/payments`, data).then((r) => r.data),

  deletePayment: (id: number, paymentId: number): Promise<void> =>
    api.delete(`/suppliers/${id}/payments/${paymentId}`),

  getCardPdfBlob: (id: number, range?: CardDateRange): Promise<Blob> =>
    api
      .get(`/suppliers/${id}/card/pdf`, {
        params: { ...(range?.start ? { start: range.start } : {}), ...(range?.end ? { end: range.end } : {}) },
        responseType: "blob",
      })
      .then((r) => r.data),
};
