import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import api from "@/api/api";
import InvoicePage from "@/pages/InvoicePage";

const header = { id: 9, invoice: "F-100", supplier: "Test dobavljač", date: "01.12.2026", time: "10:00", due_date: "", created_at: "" };
const line = { id: 41, invoice_id: 9, item: "Coca-Cola 0.25", price: 130, quantity: 24, total: 3120, item_id: 3, purchase_price: 60, vat_rate: 0.2, barcode: null };
const effect = { item: "Coca-Cola 0.25", quantity_before: 20, quantity_after: -4, price_before: 130, price_after: 250 };

beforeEach(async () => {
  vi.spyOn(api, "get").mockImplementation(async (url: string) => {
    if (url === "/invoices") return { data: [header] };
    if (url === "/invoices/9") return { data: { header, items: [line], total: 3120 } };
    if (url === "/invoices/9/delete-preview") return { data: [effect] };
    return { data: [] };
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter><InvoicePage /></MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByText("Историја"));
  await screen.findByText("F-100");
});

it("opens a saved invoice, changes it and sends the lines back with their ids", async () => {
  const put = vi.spyOn(api, "put").mockResolvedValue({ data: { price_not_applied: [] } });
  fireEvent.click(screen.getByTitle("Измени фактуру"));
  expect(await screen.findByText("Измена фактуре F-100")).toBeTruthy();
  expect(screen.getByDisplayValue<HTMLInputElement>("Coca-Cola 0.25").readOnly).toBe(true);
  fireEvent.change(screen.getByDisplayValue("24"), { target: { value: "12" } });
  fireEvent.click(screen.getByText("Сачувај"));
  await waitFor(() => expect(put).toHaveBeenCalled());
  expect(put.mock.calls[0]).toEqual(["/invoices/9", {
    invoice_number: "F-100", supplier: "Test dobavljač", date: "01.12.2026", due_date: "",
    items: [{ item_name: "Coca-Cola 0.25", price: 130, quantity: 12, barcode: undefined, vat_rate: 0.2, purchase_price: 120, line_id: 41 }],
  }]);
  expect(await screen.findByTitle("Измени фактуру")).toBeTruthy();
});

it("cancelling leaves an empty form for a new invoice", async () => {
  fireEvent.click(screen.getByTitle("Измени фактуру"));
  fireEvent.click(await screen.findByText("Одустани"));
  fireEvent.click(screen.getByText("Нова"));
  expect(screen.getByText("Унос фактуре од добављача")).toBeTruthy();
  expect(screen.queryByDisplayValue("Coca-Cola 0.25")).toBeNull();
});

it("shows what deleting does before deleting", async () => {
  const del = vi.spyOn(api, "delete").mockResolvedValue({ data: [effect] });
  fireEvent.click(screen.getByTitle("Обриши фактуру"));
  expect((await screen.findByText("-4")).parentElement!.textContent).toBe("20 → -4");
  expect(screen.getByText("250").parentElement!.textContent).toBe("130 → 250");
  expect(del).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Обриши"));
  await waitFor(() => expect(del).toHaveBeenCalledWith("/invoices/9"));
});
