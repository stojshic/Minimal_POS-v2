import { A4Report, A4VatRow } from "@/api/reports";

const RATE_NAMES: Record<number, { name: string; label: string }> = {
  20: { name: "opšta stopa", label: "Đ,20%" },
  10: { name: "posebna stopa", label: "E,10%" },
};

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function money(n: number): string {
  return n.toFixed(2);
}

function moneyOrBlank(n: number): string {
  return n === 0 ? "" : money(n);
}

function serbianDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}.${m}.${y}`;
}

function rateName(rate: number): string {
  const percent = Math.round(rate * 100);
  return RATE_NAMES[percent]?.name ?? `stopa ${percent}%`;
}

function rateLabel(rate: number): string {
  const percent = Math.round(rate * 100);
  return RATE_NAMES[percent]?.label ?? `${percent}%`;
}

function tableRow(cells: string[], className = ""): string {
  const [first, ...rest] = cells;
  return `<tr class="${className}"><td>${escapeHtml(first)}</td>${rest.map((c) => `<td class="n">${c}</td>`).join("")}</tr>`;
}

function vatCells(row: Omit<A4VatRow, "rate">): string[] {
  return [money(row.base), money(row.vat), money(row.total)];
}

function sumVat(rows: A4VatRow[]): Omit<A4VatRow, "rate"> {
  return rows.reduce(
    (acc, r) => ({ base: acc.base + r.base, vat: acc.vat + r.vat, total: acc.total + r.total }),
    { base: 0, vat: 0, total: 0 }
  );
}

export function buildA4ReportHtml(report: A4Report): string {
  const start = serbianDate(report.start_date);
  const end = serbianDate(report.end_date);
  const period = start === end ? start : `${start} - ${end}`;
  const { totals, vat, refunds_bk: bk, refunds_gs: gs } = report;

  return `<!DOCTYPE html>
<html lang="sr-Latn"><head><meta charset="utf-8"><title>Pregled prihoda ${period}</title>
<style>
  @page { size: A4 portrait; margin: 15mm; }
  body { font: 10.5pt "Courier New", Courier, monospace; color: #000; margin: 0; }
  p { margin: 0 0 4mm; }
  .store { font-weight: bold; border-bottom: 1px solid #000; padding-bottom: 2mm; margin-bottom: 6mm; }
  section { margin-top: 11mm; }
  table { width: 100%; border-collapse: collapse; font: inherit; }
  th { text-align: left; font-weight: normal; border-bottom: 1px solid #000; padding: 1.5mm 0; }
  .ruled th { border-top: 1px solid #000; }
  td { padding: 0.4mm 0; }
  tbody tr:first-child td { padding-top: 3mm; }
  tr.sum td { border-top: 1px solid #000; padding-top: 1.5mm; }
  tr.last td { padding-bottom: 2mm; }
  tr { break-inside: avoid; }
  .n { text-align: right; white-space: nowrap; padding-left: 3mm; }
  .short { width: auto; }
  .end { border-top: 1px dashed #000; margin-top: 11mm; }
</style></head><body>
<p class="store">${escapeHtml(report.store_name)}</p>
<p>Pregled dnevnih prihoda</p>
<p>Period: ${period}</p>

<section>
<p>Izveštaj o prometu kase za: ${period}</p>
<table class="ruled">
<thead><tr><th>Kasir</th><th class="n">Gotovina</th><th class="n">Kartice</th><th class="n">Bezgot/Ost.</th><th class="n">Ukupno</th></tr></thead>
<tbody>
${report.cashiers
  .map((c, i) =>
    tableRow(
      [c.name, moneyOrBlank(c.cash), moneyOrBlank(c.card), moneyOrBlank(c.other), money(c.total)],
      i === report.cashiers.length - 1 ? "last" : ""
    )
  )
  .join("\n")}
${tableRow([">>", money(totals.cash), money(totals.card), money(totals.other), money(totals.total)], "sum")}
</tbody></table>
</section>

<section>
<table class="short"><tbody>
${tableRow(["Refundacije BK", money(sumVat(bk).total)])}
${tableRow(["Refundacije GS", money(sumVat(gs).total)])}
</tbody></table>
</section>

<section>
<p>Obračun PDV:</p>
<table>
<thead><tr><th>PDV</th><th class="n">Osnova</th><th class="n">PDV</th><th class="n">Ukupno</th></tr></thead>
<tbody>
${vat
  .map((r, i) => tableRow([`PDV ${rateName(r.rate)} (${rateLabel(r.rate)})`, ...vatCells(r)], i === vat.length - 1 ? "last" : ""))
  .join("\n")}
${tableRow(["Svega (i obr.refundacije)", ...vatCells(sumVat(vat))], "sum")}
</tbody></table>
</section>

<section>
<table>
<thead><tr><th>Refundacije (prikaz)</th><th class="n">Osnova</th><th class="n">PDV</th><th class="n">Ukupno</th></tr></thead>
<tbody>
${bk.map((r) => tableRow([`Ref/BK ${rateName(r.rate)}`, ...vatCells(r)])).join("\n")}
${gs.map((r, i) => tableRow([`Ref/GS ${rateName(r.rate)}`, ...vatCells(r)], i === gs.length - 1 ? "last" : "")).join("\n")}
${tableRow(["PDV refundacije ukupno", ...vatCells(sumVat([...bk, ...gs]))], "sum")}
</tbody></table>
</section>
<div class="end"></div>
</body></html>`;
}

/** Opens the browser's print dialog for the report on this device. */
export function printA4Report(report: A4Report): void {
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;width:0;height:0;border:0;visibility:hidden";
  frame.onload = () => {
    const win = frame.contentWindow;
    if (!win) return;
    win.onafterprint = () => frame.remove();
    win.focus();
    win.print();
  };
  frame.srcdoc = buildA4ReportHtml(report);
  document.body.appendChild(frame);
}
