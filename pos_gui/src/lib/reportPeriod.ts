export type ReportTab = "daily" | "weekly" | "monthly" | "period" | "top" | "cash";

// Local calendar date, not toISOString().slice(0, 10) - that converts to
// UTC first, which silently shifts the date for any positive UTC offset
// (e.g. Serbia's own UTC+1/+2) whenever local midnight falls on the
// previous UTC day.
export function toISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** ISO-8601 week (Monday-Sunday) containing the given day. `year` is the
 * year that week belongs to, which around New Year can differ from the
 * calendar year (1 Jan 2027 is in week 53 of 2026). */
export function isoWeek(d: Date): { year: number; week: number } {
  // A week belongs to the year its Thursday falls in.
  const thursday = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 3 - ((d.getDay() + 6) % 7));
  const year = thursday.getFullYear();
  const dayOfYear = Math.round((thursday.getTime() - new Date(year, 0, 1).getTime()) / 86_400_000);
  return { year, week: Math.floor(dayOfYear / 7) + 1 };
}

/** Start/end date (inclusive, YYYY-MM-DD) for a Reports page tab's current
 * selection, or null for tabs with no date-range equivalent ("top", "cash"). */
export function periodBounds(
  tab: ReportTab,
  params: { date: string; year: number; week: number; month: number; periodStart?: string; periodEnd?: string }
): { start: string; end: string } | null {
  if (tab === "daily") return { start: params.date, end: params.date };

  if (tab === "period") {
    if (!params.periodStart || !params.periodEnd) return null;
    return { start: params.periodStart, end: params.periodEnd };
  }

  if (tab === "monthly") {
    const { year, month } = params;
    const start = new Date(year, month - 1, 1);
    const end = new Date(year, month, 0); // day 0 of next month = last day of this month
    return { start: toISO(start), end: toISO(end) };
  }

  if (tab === "weekly") {
    const { year, week } = params;
    // ISO-8601 week: the week containing Jan 4th is week 1, weeks start on Monday.
    const jan4 = new Date(year, 0, 4);
    const jan4Day = (jan4.getDay() + 6) % 7; // Mon=0 .. Sun=6
    const week1Monday = new Date(jan4);
    week1Monday.setDate(jan4.getDate() - jan4Day);
    const start = new Date(week1Monday);
    start.setDate(week1Monday.getDate() + (week - 1) * 7);
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    return { start: toISO(start), end: toISO(end) };
  }

  return null;
}
