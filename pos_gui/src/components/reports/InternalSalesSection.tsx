import { EyeOff, Crown } from "lucide-react";
import { InternalReport } from "@/api/reports";

function fmt(n: number) {
  return (n || 0).toLocaleString("sr-RS", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Admin-only hidden view, showing non-fiscal table settlements and
 * per-loyalty-buyer free consumption - deliberately outside the normal
 * fiscal report above. The reveal shortcut is intentionally never named
 * anywhere in the UI. */
export function InternalSalesSection({ data }: { data: InternalReport }) {
  if (data.non_fiscal.count === 0 && data.sponsors.length === 0) return null;

  return (
    <div className="rounded-xl border border-dashed border-amber-500/40 bg-amber-500/5 p-5 space-y-4">
      <div className="flex items-center gap-2">
        <EyeOff className="h-4 w-4 text-amber-500" />
        <h3 className="font-semibold text-foreground">Интерно (ван фискалног извештаја)</h3>
      </div>

      {data.non_fiscal.count > 0 && (
        <div>
          <div className="flex items-center justify-between mb-2">
            <p className="text-sm font-medium text-foreground">Затворено интерно</p>
            <span className="font-mono text-sm font-bold text-amber-500">{fmt(data.non_fiscal.total_amount)} РСД</span>
          </div>
          <p className="text-xs text-muted-foreground mb-2">{data.non_fiscal.count} затварања стола без фискалног рачуна</p>
          <div className="space-y-1">
            {data.non_fiscal.items.map((it, idx) => (
              <div key={idx} className="flex items-center justify-between text-sm">
                <span className="text-foreground truncate">{it.item} × {it.quantity}</span>
                <span className="font-mono text-muted-foreground ml-4 shrink-0">{fmt(it.total)} РСД</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {data.sponsors.length > 0 && (
        <div>
          <p className="text-sm font-medium text-foreground mb-2">Потрошња лојалити купаца</p>
          <div className="space-y-3">
            {data.sponsors.map((s) => (
              <div key={s.sponsor_id ?? s.name} className="rounded-lg bg-card/50 border border-border p-3">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                    <Crown className="h-3.5 w-3.5 text-amber-500" /> {s.name}
                  </span>
                  <span className="font-mono text-sm font-bold text-amber-500">{fmt(s.total_value)} РСД</span>
                </div>
                <div className="space-y-1">
                  {s.items.map((it, idx) => (
                    <div key={idx} className="flex items-center justify-between text-xs">
                      <span className="text-muted-foreground truncate">{it.item} × {it.quantity}</span>
                      <span className="font-mono text-muted-foreground ml-4 shrink-0">{fmt(it.total)} РСД</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
