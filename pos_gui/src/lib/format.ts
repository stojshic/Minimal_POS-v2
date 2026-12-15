/** Serbian-formatted date/datetime, regardless of the raw string's shape
 * ("YYYY-MM-DD" or "YYYY-MM-DD HH:MM:SS") - never the browser's/DB's own
 * (US-like) format. */
export function fmtDate(ts: string) {
  if (!ts) return "—";
  try {
    const hasTime = ts.includes(":");
    return new Date(ts.replace(" ", "T")).toLocaleString("sr-RS", {
      day: "2-digit", month: "2-digit", year: "numeric",
      ...(hasTime ? { hour: "2-digit", minute: "2-digit" } : {}),
    });
  } catch {
    return ts;
  }
}

export function paymentLabel(type: string) {
  if (type === "cash") return "Готовина";
  if (type === "card") return "Картица";
  if (type === "split") return "Мешовито";
  if (type === "sponsor") return "Лојалити";
  if (type === "wire_transfer") return "Безготовинско";
  return type;
}
