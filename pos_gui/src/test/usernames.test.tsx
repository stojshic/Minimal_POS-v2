import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import api from "@/api/api";
import { suggestUsername } from "@/lib/suggestUsername";
import UsersPage from "@/pages/UsersPage";

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isAdmin: true, user: { id: 1 } }) }));
vi.mock("@/hooks/useFeatures", () => ({ useFeatures: () => ({ features: { multi_cashier: true } }) }));

const users = [{ id: 2, username: "kasir1", full_name: "Ana Anić", role: "cashier", is_active: 1 }];

async function open() {
  vi.spyOn(api, "get").mockResolvedValue({ data: users });
  render(<QueryClientProvider client={new QueryClient()}><UsersPage /></QueryClientProvider>);
  return (await screen.findByText("@kasir1")).closest(".flex.items-center.gap-4")!;
}
const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const username = () => (screen.getByLabelText(/Корисничко име/) as HTMLInputElement).value;

it.each([
  ["Slavko Stojsic", "sstojsic"],
  ["Славко Стојшић", "sstojsic"],
  ["  Đorđe   Žikić ", "dzikic"],
  ["Ana Petrović-Jović", "apetrovicjovic"],
  ["Ana", "ana"],
  ["", ""],
])("suggests a username for %j", (name, expected) => {
  expect(suggestUsername(name, [])).toBe(expected);
});

it("adds a number when the username is taken", () => {
  expect(suggestUsername("Slavko Stojsic", ["SStojsic", "sstojsic2"])).toBe("sstojsic3");
});

it("fills the username in until it is typed by hand", async () => {
  await open();
  fireEvent.click(screen.getByText("Нови корисник"));
  type(/Пуно име/, "Slavko Stojsic");
  expect(username()).toBe("sstojsic");
  type(/Корисничко име/, "slavko");
  type(/Пуно име/, "Slavko Stojsic ml");
  expect(username()).toBe("slavko");
});

it("changes an existing username only when it is edited", async () => {
  const put = vi.spyOn(api, "put").mockResolvedValue({ data: {} });
  const row = await open();
  fireEvent.click(row.querySelectorAll("button")[0]);
  type(/Пуно име/, "Ana Marić");
  expect(username()).toBe("kasir1");
  type(/Корисничко име/, "amaric");
  fireEvent.click(screen.getByText("Сачувај"));
  await vi.waitFor(() => expect(put).toHaveBeenCalled());
  expect(put.mock.calls[0]).toMatchObject(["/users/2", { username: "amaric", full_name: "Ana Marić" }]);
});
