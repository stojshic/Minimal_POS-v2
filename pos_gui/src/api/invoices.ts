import api from "./api";

export const invoicesApi = {
  list: () => api.get("/invoices").then((r) => r.data),
  get: (id: number) => api.get(`/invoices/${id}`).then((r) => r.data),
  create: (data: {
    invoice_number: string;
    items: { item_name: string; price: number; quantity: number; barcode?: string }[];
  }) => api.post("/invoices", data).then((r) => r.data),
};
