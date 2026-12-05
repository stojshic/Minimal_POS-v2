import api from "./api";

export interface InvoiceHeader {
  id: number;
  invoice: string;
  date: string;
  time: string;
  created_at: string;
  supplier: string;
}

export interface InvoiceLineItem {
  id: number;
  invoice_id: number;
  item: string;
  price: number;
  quantity: number;
  total: number;
}

export interface InvoiceDetails {
  header: InvoiceHeader;
  items: InvoiceLineItem[];
  total: number;
}

export const invoicesApi = {
  list: (): Promise<InvoiceHeader[]> => api.get("/invoices").then((r) => r.data),
  get: (id: number): Promise<InvoiceDetails> => api.get(`/invoices/${id}`).then((r) => r.data),
  create: (data: {
    invoice_number: string;
    items: { item_name: string; price: number; quantity: number; barcode?: string }[];
    supplier?: string;
  }) => api.post("/invoices", data).then((r) => r.data),
};
