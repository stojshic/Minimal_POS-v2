import api from "./api";

export interface SaleItem {
  id: number;
  quantity: number;
}

export interface Payment {
  payment_type: "cash" | "card" | "split" | "sponsor" | "wire_transfer";
  cash_amount?: number;
  card_amount?: number;
  amount_tendered?: number;
  change_given?: number;
  customer_id?: number | null;
  buyer_pib?: string | null;
  sponsor_buyer_id?: number | null;
}

export interface SaleResult {
  success: boolean;
  sale_id: number;
  message: string;
}

export interface RefundableItem {
  item_name: string;
  sold_quantity: number;
  refunded_quantity: number;
  refundable_quantity: number;
  item_price: number;
}

export interface RecentSalesOptions {
  /** Also include non-fiscal/loyalty sales - admin-only reveal. */
  includeNonFiscal?: boolean;
  /** Filter to one specific buyer (fiscal customer or loyalty buyer). */
  buyerId?: number | null;
  /** Free-text filter: buyer name/company name/PIB. */
  buyerQ?: string;
}

export const salesApi = {
  process: (items: SaleItem[], payment: Payment): Promise<SaleResult> =>
    api.post("/sales", { items, payment }).then((r) => r.data),

  recent: (limit = 50, opts?: RecentSalesOptions) =>
    api
      .get("/sales/recent", {
        params: {
          limit,
          ...(opts?.includeNonFiscal ? { include_non_fiscal: true } : {}),
          ...(opts?.buyerId ? { buyer_id: opts.buyerId } : {}),
          ...(opts?.buyerQ ? { buyer_q: opts.buyerQ } : {}),
        },
      })
      .then((r) => r.data),

  get: (id: number) =>
    api.get(`/sales/${id}`).then((r) => r.data),

  getRefundable: (id: number): Promise<{ sale_id: number; items: RefundableItem[] }> =>
    api.get(`/sales/${id}/refundable`).then((r) => r.data),

  markPaid: (id: number): Promise<{ success: boolean }> =>
    api.post(`/sales/${id}/mark-paid`).then((r) => r.data),

  markUnpaid: (id: number): Promise<{ success: boolean }> =>
    api.post(`/sales/${id}/mark-unpaid`).then((r) => r.data),

  updatePaymentType: (id: number, payment_type: "cash" | "card"): Promise<{ success: boolean }> =>
    api.put(`/sales/${id}/payment-type`, { payment_type }).then((r) => r.data),
};
