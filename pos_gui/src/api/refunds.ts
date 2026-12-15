import api from "./api";

export const refundsApi = {
  process: (data: {
    sale_id: number;
    item_name?: string;
    quantity?: number;
    refund_method: "cash" | "card";
    // 'error' (standard - restocks) or 'budget_user' (Budžetski korisnik -
    // fiscal refund required by law for a cashless sale to a budget user,
    // the goods were genuinely sold so stock is NOT restored)
    reason_code?: "error" | "budget_user";
    whole_receipt?: boolean;
  }) => api.post("/refunds", data).then((r) => r.data),

  list: (params?: { date?: string; limit?: number }) =>
    api.get("/refunds", { params }).then((r) => r.data),
};
