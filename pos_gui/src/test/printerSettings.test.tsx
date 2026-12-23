import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import api from "@/api/api";
import SettingsPage from "@/pages/SettingsPage";

const hidden = vi.hoisted(() => ({ revealed: false }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isAdmin: true, user: { username: "admin" }, token: "t" }) }));
vi.mock("@/contexts/HiddenModeContext", () => ({ useHiddenMode: () => ({ revealed: hidden.revealed, hide: () => {} }) }));
vi.mock("@/components/ThemeProvider", () => ({ useTheme: () => ({ themes: [], theme: null, setTheme: () => {} }) }));

const features = { quantities: true, tables: true, multi_cashier: true, b2b: true, hidden_mode: true };

function open(settings: Record<string, unknown>) {
  vi.spyOn(api, "get").mockImplementation(async (url: string) => {
    if (url === "/settings") return { data: { store_type: "restaurant", ...settings } };
    if (url === "/license/status") return { data: { features } };
    if (url === "/settings/pos-preferences") {
      return { data: { receipt_close_ms: 3000, top_sellers_limit: 30, quick_amounts: [500], on_screen_keyboard: "off" } };
    }
    if (url === "/settings/system-printers") return { data: { windows: false, printers: [] } };
    return { data: {} };
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><SettingsPage /></MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("printer settings", () => {
  beforeEach(() => { hidden.revealed = false; });

  it("saves a width per printer and where bills print", async () => {
    const put = vi.spyOn(api, "put").mockResolvedValue({ data: {} });
    open({ printer_mode: "dual", bill_printer: "kitchen", printer_kitchen_width: 32, printer_bar_width: 32, fiscal_printer_width: 40 });
    fireEvent.click((await screen.findAllByText("80mm (48 карактера)"))[1]);
    fireEvent.click(screen.getByText("80mm (48 карактера, FP-700MX)"));
    fireEvent.click(screen.getByText("Фискални уређај"));
    fireEvent.click(screen.getAllByText("Сачувај подешавања")[0]);
    await vi.waitFor(() => expect(put).toHaveBeenCalled());
    expect(put.mock.calls[0][1]).toMatchObject({
      printer_kitchen_width: 32, printer_bar_width: 48, fiscal_printer_width: 48, bill_printer: "fiscal",
    });
  });

  it("always offers the fiscal width, but a bar for bills only with two printers", async () => {
    open({ printer_mode: "single", bill_printer: "kitchen" });
    expect(await screen.findByText("Исти штампач као наруџбине")).toBeTruthy();
    expect(screen.queryByText("Штампач у шанку")).toBeNull();
    expect(screen.getByText("Ширина траке (за слободан текст)")).toBeTruthy();
  });

  it("opens with hidden mode revealed when the server knows no new shortcuts", async () => {
    hidden.revealed = true;
    open({ printer_mode: "fiscal" });
    expect(await screen.findByText("Скривена акција")).toBeTruthy();
    expect(screen.queryByText("Предрачун и извештаји се штампају на")).toBeNull();
  });
});
