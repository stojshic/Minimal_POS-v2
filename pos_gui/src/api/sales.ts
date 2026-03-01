import api from "./api";

export interface SaleItem {
  id: number;
  quantity: number;
}

export interface Payment {
  payment_type: "cash" | "card" | "split";
  cash_amount?: number;
  card_amount?: number;
  amount_tendered?: number;
  change_given?: number;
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

export const salesApi = {
  process: (items: SaleItem[], payment: Payment): Promise<SaleResult> =>
    api.post("/sales", { items, payment }).then((r) => r.data),

  recent: (limit = 50) =>
    api.get("/sales/recent", { params: { limit } }).then((r) => r.data),

  get: (id: number) =>
    api.get(`/sales/${id}`).then((r) => r.data),

  getRefundable: (id: number): Promise<{ sale_id: number; items: RefundableItem[] }> =>
    api.get(`/sales/${id}/refundable`).then((r) => r.data),
};
