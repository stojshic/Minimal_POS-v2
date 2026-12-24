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

export interface MergeGroup {
  primary_id: number;
  member_ids: number[];
  capacity: number;
}

export interface TableStatus extends RestaurantTable {
  session_id: number | null;
  session_status: string | null;
  opened_at: string | null;
  current_total: number;
  waiter_name: string | null;
  total: number;
  occupied: boolean;
  merge_group: MergeGroup | null;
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
  /** The quantity this row had at the start of the current table visit -
   * decreasing below this floor (or removing the row) is blocked unless the
   * admin "reopened order edit" setting allows it. 0 = not locked at all. */
  locked_quantity: number;
  /** How much of `quantity` has actually been sent to the kitchen printer.
   * If this is less than `quantity` (while status is back to "ordered"),
   * more of this item was added after the first batch was sent - only the
   * difference still needs to go to the kitchen. */
  sent_quantity: number;
  /** How much of `quantity` "Рачун" has already printed. */
  billed_quantity: number;
}

export interface TableOrder {
  session_id: number;
  items: TableOrderItem[];
  total: number;
}

export interface TablePayment {
  payment_type: "cash" | "card" | "split" | "sponsor" | "wire_transfer";
  cash_amount?: number;
  card_amount?: number;
  amount_tendered?: number;
  change_given?: number;
  customer_id?: number | null;
  buyer_pib?: string | null;
  sponsor_buyer_id?: number | null;
}

export interface PrintResult {
  printed: boolean;
  count?: number;
  message: string;
  ticket_text: string;
  /** Whether the printer enlarges the text (thermal printer, not the fiscal device). */
  large?: boolean;
}

/** storno: set when the kitchen already had the item and was told about the reduction. */
export interface OrderChangeResult {
  success: boolean;
  message: string;
  storno: (PrintResult & { destination?: "kitchen" | "bar" }) | null;
}

export const tablesApi = {
  getGrid: (): Promise<GridSize> => api.get("/restaurant/grid").then((r) => r.data),
  setGrid: (rows: number, cols: number) =>
    api.put("/restaurant/grid", { rows, cols }).then((r) => r.data),

  list: (): Promise<RestaurantTable[]> => api.get("/tables").then((r) => r.data),
  getDefault: (): Promise<RestaurantTable> => api.get("/tables/default").then((r) => r.data),
  create: (data: TableInput) => api.post("/tables", data).then((r) => r.data),
  update: (id: number, data: TableInput) => api.put(`/tables/${id}`, data).then((r) => r.data),
  toggleActive: (id: number) => api.put(`/tables/${id}/toggle-active`).then((r) => r.data),
  remove: (id: number) => api.delete(`/tables/${id}`),

  // Operation
  status: (): Promise<TableStatus[]> => api.get("/tables/status").then((r) => r.data),
  getOrder: (tableId: number): Promise<TableOrder> =>
    api.get(`/tables/${tableId}/order`).then((r) => r.data),
  openVisit: (tableId: number): Promise<{ success: boolean; session_id: number }> =>
    api.post(`/tables/${tableId}/open-visit`).then((r) => r.data),
  addOrderItem: (tableId: number, item_id: number, quantity = 1, notes = ""): Promise<TableOrder> =>
    api.post(`/tables/${tableId}/order-items`, { item_id, quantity, notes }).then((r) => r.data),
  updateOrderItem: (orderId: number, quantity: number, reason = ""): Promise<OrderChangeResult> =>
    api.put(`/table-order-items/${orderId}`, { quantity, reason }).then((r) => r.data),
  removeOrderItem: (orderId: number, reason = ""): Promise<OrderChangeResult> =>
    api.delete(`/table-order-items/${orderId}`, { data: { reason } }).then((r) => r.data),
  close: (tableId: number, payment: TablePayment): Promise<{ success: boolean; sale_id: number; message: string; journal: string | null; demo_mode: boolean }> =>
    api.post(`/tables/${tableId}/close`, payment).then((r) => r.data),
  printKitchen: (tableId: number): Promise<PrintResult> =>
    api.post(`/tables/${tableId}/print-kitchen`).then((r) => r.data),
  printBar: (tableId: number): Promise<PrintResult> =>
    api.post(`/tables/${tableId}/print-bar`).then((r) => r.data),
  printBill: (tableId: number): Promise<PrintResult> =>
    api.post(`/tables/${tableId}/print-bill`).then((r) => r.data),
  settleInternal: (tableId: number, payment: TablePayment): Promise<{ success: boolean; sale_id: number; message: string; print_ok: boolean; ticket_text: string; large: boolean; demo_mode: boolean }> =>
    api.post(`/tables/${tableId}/settle-internal`, payment).then((r) => r.data),

  // Merging
  merge: (tableId: number, targetId: number): Promise<{ success: boolean; message: string }> =>
    api.post(`/tables/${tableId}/merge`, { target_id: targetId }).then((r) => r.data),
  unmerge: (tableId: number): Promise<{ success: boolean; message: string }> =>
    api.post(`/tables/${tableId}/unmerge`).then((r) => r.data),
};
