import api from "./api";

export interface InventoryItem {
  id: number;
  item: string;
  price: number;
  quantity: number;
  barcode?: string;
  /** Item code picked by the seller. */
  sifra?: string | null;
  category_id?: number;
  category_name?: string;
  vat_rate?: number;
  item_type?: string;
}

export type MenuGroup = "food" | "drink";

export interface Category {
  /** Only in listCategories responses. */
  item_count?: number;
  id: number;
  name: string;
  icon?: string;
  display_order?: number;
  menu_group?: MenuGroup | null;
  is_active?: number | boolean;
}

export interface InventoryListResponse {
  items: InventoryItem[];
  total: number;
  page: number;
  per_page: number;
  pages: number;
}

export interface TopSellerItem extends InventoryItem {
  item_id: number;
  qty_sold: number;
  is_pinned: boolean;
}

/** One Prijem robe invoice line that received this item - what "click the
 * item in Zalihe" shows, to find when a given batch was imported. */
export interface ItemInvoiceRow {
  invoice_id: number;
  invoice_number: string;
  date: string;
  supplier: string;
  due_date?: string;
  price: number;
  quantity: number;
  total: number;
  purchase_price?: number;
  vat_rate?: number;
}

export interface StockAdjustment {
  id: number;
  item_id: number;
  item_name: string;
  adjustment_type: string;
  quantity_before: number;
  quantity_change: number;
  quantity_after: number;
  reason_code: string;
  notes?: string;
  adjusted_by_name?: string;
  created_at: string;
}

export interface PriceChange {
  id: number;
  old_price: number;
  new_price: number;
  source: "edit" | "invoice" | "invoice_undo";
  /** Invoice number, unless source is "edit". */
  reference: string;
  changed_by_name: string | null;
  created_at: string;
}

export const inventoryApi = {
  list: (params?: {
    q?: string;
    category_id?: number | null;
    page?: number;
    /** Leave out to get every item. */
    per_page?: number;
    pinned_first?: boolean;
  }): Promise<InventoryListResponse> =>
    api.get("/inventory", { params }).then((r) => r.data),

  search: (q: string): Promise<InventoryItem[]> =>
    api.get("/inventory/search", { params: { q } }).then((r) => r.data),

  getByBarcode: (code: string): Promise<InventoryItem | null> =>
    api
      .get("/inventory/by-barcode", { params: { code } })
      .then((r) => r.data)
      .catch((e) => {
        if (e?.response?.status === 404) return null;
        throw e;
      }),

  getBySifra: (code: string): Promise<InventoryItem | null> =>
    api
      .get("/inventory/by-sifra", { params: { code } })
      .then((r) => r.data)
      .catch((e) => {
        if (e?.response?.status === 404) return null;
        throw e;
      }),

  add: (data: Partial<InventoryItem>): Promise<InventoryItem> => {
    const { item, ...rest } = data;
    return api.post("/inventory", { ...rest, name: item }).then((r) => r.data);
  },

  /** expected_price: the price the form was opened with, so an old form can't undo a newer price. */
  update: (id: number, data: Partial<InventoryItem> & { expected_price?: number }): Promise<InventoryItem> => {
    const { item, ...rest } = data;
    return api
      .put(`/inventory/${id}`, { ...rest, ...(item !== undefined ? { name: item } : {}) })
      .then((r) => r.data);
  },

  delete: (id: number): Promise<void> =>
    api.delete(`/inventory/${id}`),

  listCategories: (): Promise<Category[]> =>
    api.get("/inventory/categories").then((r) => r.data),

  createCategory: (data: Partial<Category>): Promise<Category> =>
    api.post("/inventory/categories", data).then((r) => r.data),

  updateCategory: (id: number, data: Partial<Category>): Promise<Category> =>
    api.put(`/inventory/categories/${id}`, data).then((r) => r.data),

  deleteCategory: (id: number) =>
    api.delete(`/inventory/categories/${id}`).then((r) => r.data),

  adjustStock: (
    id: number,
    data: { quantity_change: number; reason: string; notes?: string }
  ): Promise<{ success: boolean; message: string; new_quantity: number }> =>
    api.post(`/inventory/${id}/adjust`, data).then((r) => r.data),

  listAdjustments: (item_id?: number): Promise<StockAdjustment[]> =>
    api
      .get("/inventory/adjustments", { params: item_id ? { item_id } : {} })
      .then((r) => r.data),

  getPriceHistory: (item_id: number): Promise<PriceChange[]> =>
    api.get(`/inventory/${item_id}/price-history`).then((r) => r.data),

  getInvoicesForItem: (item_id: number): Promise<ItemInvoiceRow[]> =>
    api.get(`/inventory/${item_id}/invoices`).then((r) => r.data),

  getTopSellersItems: (days = 30, limit = 30, categoryIds?: number[]): Promise<TopSellerItem[]> =>
    api
      .get("/inventory/top-sellers-items", {
        params: {
          days,
          limit,
          category_ids: categoryIds && categoryIds.length > 0 ? categoryIds.join(",") : undefined,
        },
      })
      .then((r) => r.data),

  getPinnedTopSellers: (): Promise<{ pinned_ids: number[] }> =>
    api.get("/settings/top-sellers-pinned").then((r) => r.data),

  setPinnedTopSellers: (item_ids: number[]): Promise<{ pinned_ids: number[] }> =>
    api.put("/settings/top-sellers-pinned", { item_ids }).then((r) => r.data),
};
