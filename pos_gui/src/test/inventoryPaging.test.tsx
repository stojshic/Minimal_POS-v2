import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import api from "@/api/api";
import InventoryPage from "@/pages/InventoryPage";

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isAdmin: true }) }));
vi.mock("@/hooks/useFeatures", () => ({ useFeatures: () => ({ features: { quantities: true } }) }));

it("lists stock in parts and starts over on a new search", async () => {
  const all = Array.from({ length: 250 }, (_, i) => ({ id: i + 1, item: `Артикал ${i + 1}`, price: 1, quantity: 1 }));
  vi.spyOn(api, "get").mockImplementation(async (url: string, config?: { params?: { per_page: number } }) =>
    url === "/inventory" ? { data: { items: all.slice(0, config!.params!.per_page), total: 250 } } : { data: [] });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter><InventoryPage /></MemoryRouter>
    </QueryClientProvider>,
  );
  const rows = () => document.querySelectorAll("tbody tr").length;
  expect(await screen.findByText("250 артикала")).toBeTruthy();
  expect(rows()).toBe(100);
  fireEvent.click(screen.getByText("Прикажи још (150)"));
  await waitFor(() => expect(rows()).toBe(200));
  fireEvent.change(screen.getByPlaceholderText(/Претрага/), { target: { value: "арт" } });
  await waitFor(() => expect(rows()).toBe(100));
});
