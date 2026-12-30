import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import api from "@/api/api";
import { CartProvider } from "@/contexts/CartContext";
import { HiddenModeProvider } from "@/contexts/HiddenModeContext";
import Index from "@/pages/Index";
import TableOrderPage from "@/pages/TableOrderPage";

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isAdmin: true, user: { id: 1, username: "admin" }, token: "t" }) }));

const product = { id: "1", name: "Кафа", price: 100, barcode: "", category: "1", icon: "", stock: 5 };
const line = {
  id: 1, item_id: 1, item_name: "Кафа", item_type: "drink", quantity: 1, unit_price: 100, total_price: 100,
  status: "ordered", notes: "", locked_quantity: 0, sent_quantity: 0, billed_quantity: 0,
};

/** Opens the payment dialog with hidden mode never revealed. */
async function openPayment(mode: "shop" | "restaurant", hidden_mode: boolean, double_tap = true) {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const cart = JSON.stringify({ A: [{ product, quantity: 1 }], B: [], activeSlot: "A" });
  vi.stubGlobal("localStorage", { getItem: (key: string) => (key === "pos-cart-1" ? cart : null), setItem() {}, removeItem() {} });
  vi.spyOn(api, "get").mockImplementation(async (url: string) => {
    if (url === "/settings") return { data: { store_type: mode } };
    if (url === "/tables/1/order") return { data: { session_id: 1, items: [line], total: 100 } };
    if (url === "/license/status") return { data: { features: { tables: mode === "restaurant", hidden_mode } } };
    if (url.includes("pos-preferences")) return { data: { quick_amounts: [500], secret_double_tap: double_tap } };
    if (/categories|status|top-sellers|customers/.test(url) && !url.includes("pinned")) return { data: [] };
    return { data: {} };
  });
  vi.spyOn(api, "post").mockResolvedValue({ data: {} });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[mode === "shop" ? "/" : "/restaurant/1"]}>
        <HiddenModeProvider><CartProvider>
          <Routes><Route path="/" element={<Index />} /><Route path="/restaurant/:tableId" element={<TableOrderPage />} /></Routes>
        </CartProvider></HiddenModeProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => {
    expect(client.getQueryData(["license-status"])).toBeTruthy();
    expect(client.getQueryData(["pos-preferences"])).toBeTruthy();
  });
  const pay = await screen.findByRole("button", { name: mode === "shop" ? /^Наплати/ : /Наплати и ослободи сто/ });
  await waitFor(() => expect((pay as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(pay);
  return screen.findByText("Укупно за наплату");
}

const doubleTap = (total: HTMLElement) => { fireEvent.click(total); fireEvent.click(total); };
const press = () => fireEvent.keyDown(window, { code: "Minus", key: "-" });
const opened = () => screen.queryByText(/^(Продаја без рачуна|Затворити сто)\?$/) !== null;

describe.each(["shop", "restaurant"] as const)("hidden payment action, %s", (mode) => {
  afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it("opens on a double tap", async () => {
    doubleTap(await openPayment(mode, true));
    await waitFor(() => expect(opened()).toBe(true));
  });

  it("opens on the shortcut, also with double tap switched off", async () => {
    const total = await openPayment(mode, true, false);
    doubleTap(total);
    expect(opened()).toBe(false);
    press();
    await waitFor(() => expect(opened()).toBe(true));
  });

  it("Enter confirms, except on the cancel button", async () => {
    await openPayment(mode, true);
    press();
    const cancel = await screen.findByText("Откажи");
    const sales = () => vi.mocked(api.post).mock.calls.filter(([url]) => /internal/.test(url));
    fireEvent.keyDown(cancel, { key: "Enter", code: "Enter" });
    expect(sales()).toHaveLength(0);
    fireEvent.keyDown(document.body, { key: "Enter", code: "Enter" });
    await waitFor(() => expect(sales()).toHaveLength(1));
    expect(sales()[0][0]).toBe(mode === "shop" ? "/sales/internal" : "/tables/1/settle-internal");
  });

  it("does nothing without the license add-on, even after Ctrl+F12", async () => {
    const total = await openPayment(mode, false);
    fireEvent.keyDown(window, { code: "F12", key: "F12", ctrlKey: true });
    doubleTap(total);
    press();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(opened()).toBe(false);
    expect(screen.queryByTitle("Продаја без рачуна")).toBeNull();
  });
});
