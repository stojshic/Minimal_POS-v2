import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import api from "@/api/api";
import InventoryPage from "@/pages/InventoryPage";

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isAdmin: true }) }));
vi.mock("@/hooks/useFeatures", () => ({ useFeatures: () => ({ features: { quantities: true } }) }));

const kafa = { id: 7, item: "Kafa", price: 100, quantity: 5, vat_rate: 0.2 };
const change = { id: 1, old_price: 250, new_price: 130, source: "invoice", reference: "F-100", changed_by_name: "Ana", created_at: "2026-12-01 10:00:00" };

function open() {
  vi.spyOn(api, "get").mockImplementation(async (url: string) => {
    if (url === "/inventory/categories") return { data: [] };
    if (url === "/inventory/7/price-history") return { data: [change] };
    return { data: { items: [kafa], total: 1 } };
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter><InventoryPage /></MemoryRouter>
    </QueryClientProvider>,
  );
}

it("sends the price the form was opened with", async () => {
  const put = vi.spyOn(api, "put").mockResolvedValue({ data: kafa });
  open();
  const row = (await screen.findByText("Kafa")).closest("tr")!;
  fireEvent.click(row.querySelector(".lucide-pen, .lucide-edit2, .lucide-pen-line, .lucide-edit-2")!.closest("button")!);
  fireEvent.change(screen.getByDisplayValue("100"), { target: { value: "120" } });
  fireEvent.click(screen.getByText("Сачувај"));
  await vi.waitFor(() => expect(put).toHaveBeenCalled());
  expect(put.mock.calls[0][1]).toMatchObject({ price: 120, expected_price: 100 });
});

it("shows who changed the price and from which invoice", async () => {
  open();
  fireEvent.click(await screen.findByTitle("Историја цена"));
  expect(await screen.findByText("Пријем робе, фактура F-100")).toBeTruthy();
  expect(screen.getByText("Ana")).toBeTruthy();
});
