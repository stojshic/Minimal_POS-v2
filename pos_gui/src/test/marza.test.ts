import { describe, expect, it } from "vitest";
import { marzaFromProdajnaVrednost, prodajnaVrednostFromMarza } from "@/lib/marza";

describe("marza", () => {
  it("adds the percentage first and VAT on top of that", () => {
    expect(prodajnaVrednostFromMarza(10000, 20, 20)).toBe(14400);
    expect(prodajnaVrednostFromMarza(10000, 20, 10)).toBe(13200);
    expect(prodajnaVrednostFromMarza(10000, 20, 0)).toBe(12000);
  });
  it("follows a selling price changed by hand", () => {
    expect(marzaFromProdajnaVrednost(15000, 10000, 20)).toBeCloseTo(25);
    expect(marzaFromProdajnaVrednost(12000, 10000, 20)).toBeCloseTo(0);
    expect(marzaFromProdajnaVrednost(10800, 10000, 20)).toBeCloseTo(-10);
  });
  it("matches Razlika u ceni on the paper Kalkulacija", () => {
    // VAGO KLEMA 2P/2P: nabavna 663.39, prodajna 1500.00, razlika 586.61
    expect((marzaFromProdajnaVrednost(1500, 663.39, 20) / 100) * 663.39).toBeCloseTo(586.61, 2);
  });
  it("is 0 while there is no purchase value", () => {
    expect(marzaFromProdajnaVrednost(12500, 0, 20)).toBe(0);
  });
});
