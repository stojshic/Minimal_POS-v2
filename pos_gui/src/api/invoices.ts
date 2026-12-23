import api from "./api";

export interface InvoiceHeader {
  id: number;
  invoice: string;
  date: string;
  time: string;
  created_at: string;
  supplier: string;
  due_date?: string;
}

export interface InvoiceLineItem {
  id: number;
  invoice_id: number;
  item: string;
  price: number;
  quantity: number;
  total: number;
  item_id?: number | null;
  purchase_price?: number;
  vat_rate?: number;
  barcode?: string | null;
}

export interface InvoiceDetails {
  header: InvoiceHeader;
  items: InvoiceLineItem[];
  total: number;
}

export interface InvoiceInput {
  invoice_number: string;
  items: {
    item_name: string;
    price: number;
    quantity: number;
    barcode?: string;
    vat_rate?: number;
    purchase_price?: number;
    /** Only when changing an invoice: the saved line this row came from. */
    line_id?: number;
  }[];
  supplier?: string;
  date?: string;
  due_date?: string;
}

/** One item's stock and price before and after deleting an invoice. */
export interface InvoiceDeleteEffect {
  item: string;
  quantity_before: number;
  quantity_after: number;
  price_before: number;
  price_after: number;
}

export const invoicesApi = {
  list: (): Promise<InvoiceHeader[]> => api.get("/invoices").then((r) => r.data),
  get: (id: number): Promise<InvoiceDetails> => api.get(`/invoices/${id}`).then((r) => r.data),
  create: (data: InvoiceInput) => api.post("/invoices", data).then((r) => r.data),
  /** price_not_applied: items whose price was changed elsewhere since, so Залихе kept it. */
  update: (id: number, data: InvoiceInput): Promise<{ price_not_applied: string[] }> =>
    api.put(`/invoices/${id}`, data).then((r) => r.data),
  previewDelete: (id: number): Promise<InvoiceDeleteEffect[]> =>
    api.get(`/invoices/${id}/delete-preview`).then((r) => r.data),
  delete: (id: number): Promise<InvoiceDeleteEffect[]> => api.delete(`/invoices/${id}`).then((r) => r.data),
  getPdfBlob: (id: number): Promise<Blob> =>
    api.get(`/invoices/${id}/pdf`, { responseType: "blob" }).then((r) => r.data),
};
