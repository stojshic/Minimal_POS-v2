import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import api from "@/api/api";
import { CartProvider } from "@/contexts/CartContext";
import Index from "@/pages/Index";

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isAdmin: true, user: { id: 1 }, token: "t" }) }));

const item = (id: number, name: string) => ({ id, item_id: id, item: name, price: 10, quantity: 5, category_id: 1 });

/** Keyboard mode, categories off: a till with 250 items, two of them top sellers. */
async function open(search: (q: string) => Promise<unknown[]> = async () => []) {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
  Element.prototype.scrollIntoView = () => {};
  const all = Array.from({ length: 250 }, (_, i) => item(i + 1, `Артикал ${i + 1}`));
  const get = vi.spyOn(api, "get").mockImplementation(async (url: string, config?: { params?: Record<string, unknown> }) => {
    if (url === "/settings") return { data: { store_type: "shop", touch_screen_mode: false, use_categories: false } };
    if (url === "/inventory/top-sellers-items") return { data: [item(7, "Закачен"), item(8, "Најпродаванији")] };
    if (url === "/settings/top-sellers-pinned") return { data: { pinned_ids: [7] } };
    if (url === "/inventory/by-sifra" && config!.params!.code === "42") return { data: { ...item(9, "По шифри"), sifra: "42" } };
    if (/by-(barcode|sifra)/.test(url)) throw { response: { status: 404 } };
    if (url === "/inventory") {
      const { q, per_page } = config!.params as { q: string; per_page: number };
      const found = q ? await search(q) : all;
      return { data: { items: found.slice(0, per_page), total: found.length } };
    }
    if (/categories|status/.test(url)) return { data: [] };
    return { data: {} };
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><CartProvider><Index /></CartProvider></MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByText("Најпродаванији");
  await screen.findByTitle("Откачи");
  return get;
}
const rows = () => document.querySelectorAll("tbody tr").length;
const box = () => document.querySelector("input")!;

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("starts with pinned items and top sellers only", async () => {
  const get = await open();
  expect(rows()).toBe(2);
  expect(get.mock.calls.filter(([url]) => url === "/inventory")).toHaveLength(0);
});

it("shows all items in parts, and clearing a search goes back to the start", async () => {
  await open();
  fireEvent.click(screen.getByText("Сви артикли"));
  await waitFor(() => expect(rows()).toBe(100));
  fireEvent.click(screen.getByText("Прикажи још (150)"));
  await waitFor(() => expect(rows()).toBe(200));
  fireEvent.change(box(), { target: { value: "x" } });
  fireEvent.change(box(), { target: { value: "" } });
  await waitFor(() => expect(rows()).toBe(2));
});

it("pins a row without adding it to the cart", async () => {
  await open();
  const put = vi.spyOn(api, "put").mockResolvedValue({ data: {} });
  fireEvent.click(screen.getByTitle("Закачи на врх"));
  await waitFor(() => expect(put.mock.calls[0][1]).toEqual({ item_ids: [7, 8] }));
  expect(screen.queryByText(/Dodat/)).toBeNull();
});

it("Insert pins the row picked with the arrows, and the highlight stays on it", async () => {
  const get = await open();
  const put = vi.spyOn(api, "put").mockResolvedValue({ data: {} });
  const insert = () => fireEvent.keyDown(box(), { key: "Insert", code: "Insert" });
  insert(); // nothing picked yet
  expect(put).not.toHaveBeenCalled();
  fireEvent.keyDown(box(), { key: "ArrowDown", code: "ArrowDown" });
  fireEvent.keyDown(box(), { key: "ArrowDown", code: "ArrowDown" });
  const answer = get.getMockImplementation()!;
  get.mockImplementation(async (url, config) =>
    url === "/inventory/top-sellers-items" ? { data: [item(8, "Најпродаванији"), item(7, "Закачен")] }
      : url === "/settings/top-sellers-pinned" ? { data: { pinned_ids: [7, 8] } } : answer(url, config));
  insert();
  await waitFor(() => expect(put.mock.calls[0][1]).toEqual({ item_ids: [7, 8] }));
  await waitFor(() => expect(document.querySelector("tbody tr")!.textContent).toContain("Најпродаванији"));
  expect(document.querySelector("tr.bg-primary\\/20")!.textContent).toContain("Најпродаванији");
  insert();
  await waitFor(() => expect(put.mock.calls[1][1]).toEqual({ item_ids: [7] }));
});

it("Enter picks from the text just typed, not from results still on screen", async () => {
  await open(async (q) => {
    if (q === "сок") await new Promise((resolve) => setTimeout(resolve, 80));
    return [q === "сок" ? item(20, "Сок") : item(30, "Со")];
  });
  fireEvent.change(box(), { target: { value: "со" } });
  await screen.findByText("Со");
  fireEvent.change(box(), { target: { value: "сок" } });
  fireEvent.keyDown(box(), { key: "Enter" });
  const dialog = await screen.findByText(/Количина/);
  expect(dialog.parentElement!.textContent).toContain("Сок");
});

const popup = () => screen.queryByLabelText("Шифра артикла", { selector: "input" });
const enter = (target: Element, more = {}) => fireEvent.keyDown(target, { key: "Enter", code: "Enter", ...more });

it("Enter with nothing typed finds an item by its code", async () => {
  await open();
  enter(box(), { repeat: true }); // still held down from something else
  expect(popup()).toBeNull();
  enter(box());
  fireEvent.change(popup()!, { target: { value: "41" } });
  enter(popup()!);
  expect((await screen.findByRole("alert")).textContent).toContain("41");
  fireEvent.change(popup()!, { target: { value: "42" } });
  enter(popup()!);
  await waitFor(() => expect(popup()).toBeNull());
  expect(screen.getByText("Количина за").nextSibling!.textContent).toBe("По шифри");
  enter(document.body); // not over another dialog
  expect(popup()).toBeNull();
});

it("the code popup also opens with the focus elsewhere, but not once a row is picked", async () => {
  await open();
  enter(document.body);
  fireEvent.keyDown(popup()!, { key: "Escape" });
  expect(popup()).toBeNull();
  expect(document.activeElement).toBe(box());
  fireEvent.keyDown(box(), { key: "ArrowDown", code: "ArrowDown" });
  enter(box());
  expect(await screen.findByText("Количина за")).toBeTruthy();
  expect(popup()).toBeNull();
});
