import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import api from "@/api/api";
import InvoicePage from "@/pages/InvoicePage";

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isAdmin: true }) }));

const COLUMNS = ["kol", "nabavnaCena", "nabavnaVrednost", "marza", "prodajnaCena", "prodajnaVrednost"] as const;
type Column = (typeof COLUMNS)[number];

const cell = (c: Column) =>
  document.querySelectorAll<HTMLInputElement>("tbody tr input[type=number]")[COLUMNS.indexOf(c)];
const type = (c: Column, value: string) => fireEvent.change(cell(c), { target: { value } });
const enter = (c: Column) => fireEvent.keyDown(cell(c), { key: "Enter" });

beforeEach(() => {
  const tuborg = { id: 1, item: "Tuborg 0,5", price: 89, vat_rate: 0.2, quantity: 5 };
  vi.spyOn(api, "get").mockImplementation(async (url: string) => ({
    data: url === "/inventory/search" ? [tuborg] : url === "/inventory/by-barcode" ? null : [],
  }));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter><InvoicePage /></MemoryRouter>
    </QueryClientProvider>,
  );
});

describe("existing item", () => {
  beforeEach(async () => {
    fireEvent.change(screen.getByPlaceholderText("Претрага артикла или баркод..."), { target: { value: "tuborg" } });
    fireEvent.click(await screen.findByText("Tuborg 0,5", {}, { timeout: 3000 }));
  });

  it("keeps its price and works out the margin; Enter leads to margin, then price", () => {
    type("kol", "24");
    expect([cell("prodajnaCena").value, cell("prodajnaVrednost").value]).toEqual(["89", "2136"]);
    enter("kol");
    type("nabavnaVrednost", "1440");
    expect([cell("marza").value, cell("prodajnaCena").value]).toEqual(["23.61", "89"]);
    enter("nabavnaVrednost");
    expect(document.activeElement).toBe(cell("marza"));
    enter("marza");
    expect(document.activeElement).toBe(cell("prodajnaCena"));
    expect(cell("prodajnaCena").value).toBe("89");
  });

  it("changes its price when the margin or the price is edited", () => {
    type("kol", "24");
    type("nabavnaCena", "60");
    type("marza", "50");
    expect(cell("prodajnaCena").value).toBe("108");
    type("prodajnaCena", "95");
    type("kol", "12");
    expect(cell("prodajnaCena").value).toBe("95");
  });

  it("survives a cleared quantity and a margin typed before the purchase value", () => {
    type("kol", "");
    type("kol", "10");
    type("marza", "30");
    expect([cell("prodajnaCena").value, cell("prodajnaVrednost").value]).toEqual(["89", "890"]);
  });
});

it("a new item still gets its price from the margin", () => {
  fireEvent.click(screen.getByText("Додај артикал"));
  type("kol", "10");
  type("nabavnaVrednost", "1000");
  type("marza", "20");
  expect(cell("prodajnaCena").value).toBe("144");
});
