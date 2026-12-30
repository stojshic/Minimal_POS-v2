import { afterEach, expect, it, vi } from "vitest";
import { openPdfBlob } from "@/lib/openPdfBlob";

const pdf = async () => new Blob(["%PDF"], { type: "application/pdf" });

function setUp() {
  vi.stubGlobal("URL", { createObjectURL: () => "blob:pdf", revokeObjectURL: () => {} });
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  return { click, open };
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("opens a tab in the browser", async () => {
  const { click, open } = setUp();
  await openPdfBlob(pdf);
  expect(open).toHaveBeenCalledWith("blob:pdf", "_blank");
  expect(click).not.toHaveBeenCalled();
});

it("downloads in the desktop window, which has no tabs", async () => {
  const { click, open } = setUp();
  vi.stubGlobal("__MINIMALPOS_DESKTOP__", true);
  await openPdfBlob(pdf);
  expect(click).toHaveBeenCalledOnce();
  expect(open).not.toHaveBeenCalled();
});
