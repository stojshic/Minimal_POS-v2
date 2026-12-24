import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import api from "@/api/api";
import TableOrderPage from "@/pages/TableOrderPage";

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isAdmin: true, user: { username: "admin" }, token: "t" }) }));
vi.mock("@/contexts/HiddenModeContext", () => ({ useHiddenMode: () => ({ revealed: true, hide: () => {} }) }));

const line = (id: number, item_type: string, extra = {}) => ({
  id, item_id: id, item_name: `Артикал ${id}`, item_type, quantity: 2, unit_price: 100, total_price: 200,
  status: "ordered", notes: "", locked_quantity: 0, sent_quantity: 0, billed_quantity: 0, ...extra,
});

function open(drink_tickets: boolean, items: unknown[]) {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(api, "get").mockImplementation(async (url: string) => {
    if (url === "/settings") return { data: { store_type: "restaurant", drink_tickets } };
    if (url === "/tables/1/order") return { data: { session_id: 1, items, total: 400 } };
    if (url === "/license/status") return { data: { features: { tables: true } } };
    if (/categories|status|top-sellers|customers/.test(url) && !url.includes("pinned")) return { data: [] };
    return { data: {} };
  });
  const post = vi.spyOn(api, "post").mockResolvedValue({ data: { printed: true, message: "OK", ticket_text: "" } });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/restaurant/1"]}>
        <Routes><Route path="/" element={<p>Мапа столова</p>} /><Route path="/restaurant/:tableId" element={<TableOrderPage />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return post;
}

const button = (name: RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;

describe("print buttons on a table", () => {
  afterEach(() => vi.restoreAllMocks());

  it("has a button each for kitchen, bar and bill when bar orders are printed", async () => {
    const post = open(true, [line(1, "food"), line(2, "drink")]);
    await screen.findByRole("button", { name: /Шанк/ });
    expect(screen.queryByText("Поручено")).toBeNull();
    for (const [name, url] of [[/Кухиња/, "print-kitchen"], [/Шанк/, "print-bar"], [/^Рачун/, "print-bill"]] as const) {
      await waitFor(() => expect(button(name).disabled).toBe(false));
      fireEvent.click(button(name));
      await waitFor(() => expect(post).toHaveBeenCalledWith(`/tables/1/${url}`));
    }
  });

  it("keeps the old header without a bar button when they are not", async () => {
    open(false, [line(1, "food"), line(2, "drink")]);
    expect(await screen.findByText("Поручено")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Шанк/ })).toBeNull();
  });

  it.each([
    ["shows the bill in demo mode", { print_ok: true, demo_mode: true }, "Преглед (DEMO режим)"],
    ["shows a bill that failed to print", { print_ok: false, demo_mode: false }, "Предрачун није одштампан"],
    ["leaves right away when it printed", { print_ok: true, demo_mode: false }, null],
  ])("closing a table without a receipt %s", async (_, result, title) => {
    const post = open(true, [line(1, "food")]);
    post.mockResolvedValue({ data: { success: true, ticket_text: "PREDRAČUN", large: true, ...result } });
    await waitFor(() => expect((screen.getByTitle("Продаја без рачуна") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTitle("Продаја без рачуна"));
    fireEvent.click(await screen.findByText("Потврди"));
    if (title) {
      expect(await screen.findByText(title)).toBeTruthy();
      expect(screen.getByText("PREDRAČUN")).toBeTruthy();
      expect(screen.queryByText("Мапа столова")).toBeNull();
      fireEvent.keyDown(window, { key: "Escape" });
    }
    expect(await screen.findByText("Мапа столова")).toBeTruthy();
  });

  it("disables only the buttons with nothing new", async () => {
    open(true, [
      line(1, "food", { status: "preparing", sent_quantity: 2 }),
      line(2, "drink", { billed_quantity: 2 }),
      line(3, "drink", { status: "preparing", sent_quantity: 2, billed_quantity: 2 }),
    ]);
    await waitFor(() => expect(button(/Шанк/).disabled).toBe(false));
    expect(button(/Кухиња/).disabled).toBe(true);
    expect(button(/^Рачун/).textContent).toBe("Рачун1");
  });
});
