import { Fragment } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChefHat } from "lucide-react";
import { reportsApi } from "@/api/reports";
import { fmtDate } from "@/lib/format";
import { groupKitchenTickets, KitchenLine } from "@/lib/kitchenTickets";

function TicketRows({ lines }: { lines: KitchenLine[] }) {
  return (
    <Fragment>
      {lines.map(({ row, storno }, idx) => {
        const first = idx === 0;
        const pad = `${first ? "pt-3" : "pt-1"} ${idx === lines.length - 1 ? "pb-3" : "pb-1"}`;
        const color = storno ? "text-destructive" : "text-foreground";
        // A storno happens later than its order, maybe by someone else - so
        // it always shows its own time and cashier.
        const showWhoAndWhen = first || storno;
        return (
          <tr key={row.id} className={`align-top ${storno ? "bg-destructive/10" : ""} ${first ? "border-t-2 border-border" : ""}`}>
            <td className={`px-3 font-mono text-muted-foreground whitespace-nowrap ${pad}`}>
              {showWhoAndWhen && fmtDate(row.created_at)}
            </td>
            <td className={`px-3 font-medium text-foreground whitespace-nowrap ${pad}`}>
              {first && row.table_name}
            </td>
            <td className={`px-3 ${color} ${pad}`}>
              {row.item}
              {storno && (
                <span className="ml-2 rounded bg-destructive px-1.5 py-0.5 text-[10px] font-bold text-destructive-foreground">СТОРНО</span>
              )}
              {!row.printed && <span className="ml-2 text-xs text-destructive">није одштампано</span>}
              {storno && row.reason && <p className="text-xs text-muted-foreground">Разлог: {row.reason}</p>}
            </td>
            <td className={`px-3 text-right font-mono ${color} ${pad}`}>
              {storno && "−"}{row.quantity.toLocaleString("sr-RS")}
            </td>
            <td className={`px-3 text-muted-foreground whitespace-nowrap ${pad}`}>
              {showWhoAndWhen && (row.user_name ?? "-")}
            </td>
          </tr>
        );
      })}
    </Fragment>
  );
}

interface KitchenReportProps {
  start: string;
  end: string;
}

export function KitchenReport({ start, end }: KitchenReportProps) {
  const { data, isError } = useQuery({
    queryKey: ["report-kitchen", start, end],
    queryFn: () => reportsApi.kitchen(start, end),
    staleTime: 0,
  });
  if (isError) return <p className="text-sm text-destructive">Грешка при учитавању кухињских поруџбина</p>;
  if (!data) return <p className="text-muted-foreground">Учитавање...</p>;

  const tickets = groupKitchenTickets(data.orders, data.stornos);
  const orderCount = tickets.filter((t) => !t.lines[0].storno).length;
  const stornoCount = data.stornos.length;

  return (
    <div className="rounded-xl border border-border bg-card p-5 shadow-card">
      <div className="flex items-center gap-2 mb-4">
        <ChefHat className="h-4 w-4 text-primary" />
        <h3 className="font-semibold text-foreground">Кухињске поруџбине</h3>
        <span className="ml-auto text-xs text-muted-foreground">
          Поруџбине: <span className="font-mono">{orderCount}</span>
          {" · "}
          <span className={stornoCount > 0 ? "text-destructive" : ""}>Сторно: <span className="font-mono">{stornoCount}</span></span>
        </span>
      </div>
      {tickets.length === 0 ? (
        <p className="text-sm text-muted-foreground">Нема поруџбина у овом периоду</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="px-3 pb-2 font-medium">Време</th>
                <th className="px-3 pb-2 font-medium">Сто</th>
                <th className="px-3 pb-2 font-medium">Артикал</th>
                <th className="px-3 pb-2 font-medium text-right">Количина</th>
                <th className="px-3 pb-2 font-medium">Касир</th>
              </tr>
            </thead>
            <tbody>
              {tickets.map((ticket) => <TicketRows key={ticket.key} lines={ticket.lines} />)}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
