import api from "./api";

export const refundsApi = {
  process: (data: {
    sale_id: number;
    item_name?: string;
    quantity?: number;
    refund_method: "cash" | "card";
    reason?: string;
    whole_receipt?: boolean;
  }) => api.post("/refunds", data).then((r) => r.data),

  list: (params?: { date?: string; limit?: number }) =>
    api.get("/refunds", { params }).then((r) => r.data),
};
