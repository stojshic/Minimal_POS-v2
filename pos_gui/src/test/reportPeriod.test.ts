import { describe, it, expect } from "vitest";
import { isoWeek, periodBounds, toISO } from "@/lib/reportPeriod";

describe("isoWeek", () => {
  it.each([
    [new Date(2026, 11, 23), 2026, 52],
    [new Date(2026, 11, 21), 2026, 52], // Monday
    [new Date(2026, 11, 27, 23, 59), 2026, 52], // Sunday
    [new Date(2027, 0, 1), 2026, 53], // still last year's week
    [new Date(2027, 0, 4), 2027, 1],
    [new Date(2025, 11, 29), 2026, 1], // already next year's week
  ])("%s", (day, year, week) => {
    expect(isoWeek(day)).toEqual({ year, week });
  });

  it("gives the Monday-Sunday week containing the day, for every day of 12 years", () => {
    for (let i = 0; i < 366 * 12; i++) {
      const day = new Date(2020, 0, 1 + i);
      const bounds = periodBounds("weekly", { date: "", month: 1, ...isoWeek(day) })!;
      const [y, m, d] = bounds.start.split("-").map(Number);
      expect(new Date(y, m - 1, d).getDay()).toBe(1);
      expect(bounds.start <= toISO(day) && toISO(day) <= bounds.end).toBe(true);
    }
  });
});
