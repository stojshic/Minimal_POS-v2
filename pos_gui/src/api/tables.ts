import api from "./api";

export interface RestaurantTable {
  id: number;
  name: string;
  position_row: number;
  position_col: number;
  capacity: number;
  shape: "round" | "rectangle";
  is_active: number;
  created_at: string;
}

export interface GridSize {
  rows: number;
  cols: number;
}

export interface TableInput {
  name: string;
  row: number;
  col: number;
  capacity: number;
  shape: "round" | "rectangle";
}

export interface TableStatus extends RestaurantTable {
  session_id: number | null;
  session_status: string | null;
  opened_at: string | null;
  current_total: number;
  waiter_name: string | null;
  total: number;
  occupied: boolean;
}

export interface TableOrderItem {
  id: number;
  session_id: number;
  item_id: number;
  item_name: string;
  quantity: number;
  unit_price: number;
  total_price: number;
  item_type: string;
  status: string;
  notes: string;
  created_at: string;
}

export interface TableOrder {
  session_id: number;
  items: TableOrderItem[];
  total: number;
}

export interface TablePayment {
  payment_type: "cash" | "card" | "split";
  cash_amount?: number;
  card_amount?: number;
  amount_tendered?: number;
  change_given?: number;
  customer_id?: number | null;
}

export const tablesApi = {
  getGrid: (): Promise<GridSize> => api.get("/restaurant/grid").then((r) => r.data),
  setGrid: (rows: number, cols: number) =>
    api.put("/restaurant/grid", { rows, cols }).then((r) => r.data),

  list: (): Promise<RestaurantTable[]> => api.get("/tables").then((r) => r.data),
  create: (data: TableInput) => api.post("/tables", data).then((r) => r.data),
  update: (id: number, data: TableInput) => api.put(`/tables/${id}`, data).then((r) => r.data),
  toggleActive: (id: number) => api.put(`/tables/${id}/toggle-active`).then((r) => r.data),
  remove: (id: number) => api.delete(`/tables/${id}`),

  // Operation
  status: (): Promise<TableStatus[]> => api.get("/tables/status").then((r) => r.data),
  getOrder: (tableId: number): Promise<TableOrder> =>
    api.get(`/tables/${tableId}/order`).then((r) => r.data),
  addOrderItem: (tableId: number, item_id: number, quantity = 1, notes = ""): Promise<TableOrder> =>
    api.post(`/tables/${tableId}/order-items`, { item_id, quantity, notes }).then((r) => r.data),
  updateOrderItem: (orderId: number, quantity: number) =>
    api.put(`/table-order-items/${orderId}`, { quantity }).then((r) => r.data),
  removeOrderItem: (orderId: number) => api.delete(`/table-order-items/${orderId}`),
  close: (tableId: number, payment: TablePayment): Promise<{ success: boolean; sale_id: number; message: string }> =>
    api.post(`/tables/${tableId}/close`, payment).then((r) => r.data),
};
