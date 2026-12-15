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

export const invoicesApi = {
  list: (): Promise<InvoiceHeader[]> => api.get("/invoices").then((r) => r.data),
  get: (id: number): Promise<InvoiceDetails> => api.get(`/invoices/${id}`).then((r) => r.data),
  create: (data: {
    invoice_number: string;
    items: {
      item_name: string;
      price: number;
      quantity: number;
      barcode?: string;
      vat_rate?: number;
      purchase_price?: number;
    }[];
    supplier?: string;
    date?: string;
    due_date?: string;
  }) => api.post("/invoices", data).then((r) => r.data),
  getPdfBlob: (id: number): Promise<Blob> =>
    api.get(`/invoices/${id}/pdf`, { responseType: "blob" }).then((r) => r.data),
};
