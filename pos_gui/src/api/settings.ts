import api from "./api";

export type PrinterMode = "dual" | "single" | "fiscal";
export type BillPrinter = "fiscal" | "kitchen" | "bar";
export type OnScreenKeyboardMode = "off" | "under_search" | "bottom";
export type PrinterConnection = "lan" | "usb";

export interface StoreSettings {
  store_type: "shop" | "restaurant";
  name: string;
  address: string;
  pib: string;
  mb: string;
  pfr_number: string;
  /** Whether a fiscal device PIN has been saved - the PIN itself is never returned. */
  pin_configured: boolean;
  fiscal_device_ip: string;
  /** Characters per line for the fiscal device's free-text printing: 40
   * (58mm roll) or 48 (80mm roll, FP-700MX). */
  fiscal_printer_width: 40 | 48;
  printer_mode: PrinterMode;
  /** Where predracun and reports print. */
  bill_printer: BillPrinter;
  printer_kitchen_ip: string;
  printer_bar_ip: string;
  printer_kitchen_connection: PrinterConnection;
  printer_kitchen_usb_path: string;
  printer_bar_connection: PrinterConnection;
  printer_bar_usb_path: string;
  /** Characters per line: 32 (58mm roll) or 48 (80mm roll). */
  printer_kitchen_width: number;
  printer_bar_width: number;
  /** Whether drinks get order tickets (the "Шанк" button). Changed through
   * print_bar_orders; until then it follows the printers that are set up. */
  drink_tickets: boolean;
  /** UI tuned for tapping (big targets, no keyboard shortcuts) vs. a
   * keyboard/mouse-oriented layout. Applies to both shop and restaurant mode. */
  touch_screen_mode: boolean;
  /** Whether category tabs/filters are shown at all, or everything is one flat list. */
  use_categories: boolean;
  /** Whether a sale can go through when the item's stock would go to 0 or
   * below - applies to both fiscal and off-the-books sales. */
  allow_negative_stock: boolean;
  /** Seconds a cashier can leave the floor plan untouched before being
   * logged out. 0 = never. */
  auto_logout_seconds: number;
}

export const settingsApi = {
  get: (): Promise<StoreSettings> => api.get("/settings").then((r) => r.data),
  update: (data: Partial<{
    name: string;
    address: string;
    pib: string;
    mb: string;
    pfr_number: string;
    pin: string;
    fiscal_device_ip: string;
    fiscal_printer_width: 40 | 48;
    printer_mode: PrinterMode;
    bill_printer: BillPrinter;
    print_bar_orders: boolean;
    printer_kitchen_ip: string;
    printer_bar_ip: string;
    printer_kitchen_connection: PrinterConnection;
    printer_kitchen_usb_path: string;
    printer_bar_connection: PrinterConnection;
    printer_bar_usb_path: string;
    printer_kitchen_width: number;
    printer_bar_width: number;
    touch_screen_mode: boolean;
    use_categories: boolean;
    allow_negative_stock: boolean;
    auto_logout_seconds: number;
  }>) =>
    api.put("/settings", data).then((r) => r.data),
  getTheme: (): Promise<{ theme_id: string }> =>
    api.get("/settings/theme").then((r) => r.data),
  setTheme: (theme_id: string) =>
    api.put("/settings/theme", { theme_id }).then((r) => r.data),

  getPaymentTypeEditPermission: (): Promise<{ value: "admin" | "everyone" }> =>
    api.get("/settings/payment-type-edit-permission").then((r) => r.data),
  setPaymentTypeEditPermission: (value: "admin" | "everyone") =>
    api.put("/settings/payment-type-edit-permission", { value }).then((r) => r.data),

  getOrderEditPermission: (): Promise<{ value: "forbidden" | "allowed" | "allowed_with_reason" }> =>
    api.get("/settings/order-edit-permission").then((r) => r.data),
  setOrderEditPermission: (value: "forbidden" | "allowed" | "allowed_with_reason") =>
    api.put("/settings/order-edit-permission", { value }).then((r) => r.data),

  getReportsInternalRevealPermission: (): Promise<{ value: "everyone" | "admin" }> =>
    api.get("/settings/reports-internal-reveal-permission").then((r) => r.data),
  setReportsInternalRevealPermission: (value: "everyone" | "admin") =>
    api.put("/settings/reports-internal-reveal-permission", { value }).then((r) => r.data),

  getForceDemoMode: (): Promise<{ value: boolean }> =>
    api.get("/settings/force-demo-mode").then((r) => r.data),
  setForceDemoMode: (value: boolean) =>
    api.put("/settings/force-demo-mode", { value }).then((r) => r.data),

  getPosPreferences: (): Promise<PosPreferences> =>
    api.get("/settings/pos-preferences").then((r) => r.data),
  setPosPreferences: (data: PosPreferences) =>
    api.put("/settings/pos-preferences", data).then((r) => r.data),

  getShortcuts: (): Promise<ShortcutBindings> =>
    api.get("/settings/shortcuts").then((r) => r.data),
  setShortcuts: (data: ShortcutBindings) =>
    api.put("/settings/shortcuts", data).then((r) => r.data),

  getSystemPrinters: (): Promise<{ windows: boolean; printers: string[] }> =>
    api.get("/settings/system-printers").then((r) => r.data),
  testPrinter: (data: { connection: PrinterConnection; ip: string; usb_path: string; width: number }): Promise<{ success: boolean; message: string }> =>
    api.post("/settings/test-printer", data).then((r) => r.data),

  testFiscalDeviceConnection: (data: { ip: string; pin?: string }): Promise<FiscalConnectionTestResult> =>
    api.post("/settings/fiscal-device/test-connection", data).then((r) => r.data),
};

export interface FiscalConnectionTestResult {
  reachable: boolean;
  pin_ok: boolean;
  message: string;
  device?: {
    make: string | null;
    model: string | null;
    deviceSerialNumber: string | null;
  };
}

export interface PosPreferences {
  receipt_close_ms: number;
  top_sellers_limit: number;
  quick_amounts: number[];
  /** Tap keyboard for the item search box only - "off", docked under
   * Pretraga ("under_search"), or pinned to the screen bottom ("bottom"). */
  on_screen_keyboard: OnScreenKeyboardMode;
  /** Touch gesture on the payment window; only editable in Settings while
   * hidden mode is revealed. */
  secret_double_tap: boolean;
}

export const DEFAULT_POS_PREFERENCES: PosPreferences = {
  receipt_close_ms: 3000,
  top_sellers_limit: 30,
  quick_amounts: [500, 1000, 2000, 5000],
  on_screen_keyboard: "off",
  secret_double_tap: true,
};

/** Keyboard-shortcut actions available on the keyboard-oriented shop Kasa
 * screen (plus reveal_hidden_mode, which applies everywhere, not just shop
 * mode). Values are `KeyboardEvent.code` strings (e.g. "NumpadAdd", "Slash",
 * "F9"), not `.key` - layout-independent, and distinguishes the numpad +
 * from other keys that also produce "+" - optionally prefixed with one or
 * more modifiers joined by "+" (e.g. "Ctrl+Slash", "Ctrl+Alt+F12"); see
 * useShortcuts.ts's matches() for the parser. */
export interface ShortcutBindings {
  checkout: string;
  confirm_payment: string;
  toggle_cart_slot: string;
  clear_cart: string;
  /** Pins/unpins the row picked with the arrows (keyboard mode only). */
  toggle_pin: string;
  select_buyer: string;
  payment_cash: string;
  payment_card: string;
  payment_combo: string;
  payment_wire_transfer: string;
  /** Only shown/editable in Settings when the license's hidden_mode add-on
   * is active - see useFeatures(). */
  reveal_hidden_mode: string;
  /** Same visibility rules as reveal_hidden_mode. */
  secret_action: string;
}

export const DEFAULT_SHORTCUTS: ShortcutBindings = {
  checkout: "NumpadAdd",
  confirm_payment: "NumpadAdd",
  toggle_cart_slot: "Slash",
  clear_cart: "F4",
  toggle_pin: "Insert",
  select_buyer: "F9",
  payment_cash: "F5",
  payment_card: "F6",
  payment_combo: "F7",
  payment_wire_transfer: "F8",
  reveal_hidden_mode: "Ctrl+F12",
  secret_action: "Minus",
};
