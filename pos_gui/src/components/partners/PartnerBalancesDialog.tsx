import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Printer, X } from "lucide-react";
import { partnersApi, PartnerBalance, PartnerKind } from "@/api/partners";
import { useHiddenMode } from "@/contexts/HiddenModeContext";
import { useEscapeToClose } from "@/hooks/useEscapeToClose";
import { useToast } from "@/hooks/use-toast";
import { openPdfBlob } from "@/lib/openPdfBlob";

const TITLES: Record<PartnerKind, string> = {
  customers: "Картица купаца",
  suppliers: "Картица добављача",
  all: "Картица купаца/добављача",
};

interface PartnerBalancesDialogProps {
  kind: PartnerKind;
  onClose: () => void;
}

function fmtMoney(n: number): string {
  return (n || 0).toLocaleString("sr-RS", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function typeLabel(row: PartnerBalance): string {
  if (row.customer_id && row.supplier_id) return "Купац/Добављач";
  return row.customer_id ? "Купац" : "Добављач";
}

/** All customers and/or suppliers with their balance, largest debt first. */
export function PartnerBalancesDialog({ kind, onClose }: PartnerBalancesDialogProps) {
  const { toast } = useToast();
  const { revealed } = useHiddenMode();
  useEscapeToClose(true, onClose);

  const { data, isLoading, isError } = useQuery({
    queryKey: ["partner-balances", kind, revealed],
    queryFn: () => partnersApi.getBalances(kind, revealed),
    // Sales and invoices change balances from other screens too.
    staleTime: 0,
  });

  async function handlePrint() {
    try {
      await openPdfBlob(() => partnersApi.getBalancesPdfBlob(kind, revealed));
    } catch {
      toast({ variant: "destructive", description: "Грешка при отварању PDF-а" });
    }
  }

  const showType = kind === "all";
  const columns = showType ? 7 : 6;
  const th = "px-3 py-2 text-xs font-medium text-muted-foreground";
  const money = "px-3 py-2 text-right font-mono text-xs whitespace-nowrap";

  return (
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <motion.div
        initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
        transition={{ type: "spring", bounce: 0.2 }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl rounded-2xl border border-border bg-card shadow-card overflow-hidden max-h-[90vh] flex flex-col"
      >
        <div className="flex items-center justify-between border-b border-border px-6 py-4 shrink-0">
          <h2 className="text-lg font-bold text-foreground font-display">{TITLES[kind]}</h2>
          <div className="flex items-center gap-1">
            <button onClick={handlePrint} title="Штампај (PDF)" aria-label="Штампај (PDF)"
              className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
              <Printer className="h-5 w-5" />
            </button>
            <button onClick={onClose} aria-label="Затвори"
              className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="overflow-auto flex-1 p-6">
          <div className="rounded-lg border border-border overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-secondary/50">
                <tr>
                  <th className={`${th} text-left`}>Р.бр.</th>
                  <th className={`${th} text-left`}>Назив</th>
                  <th className={`${th} text-left`}>ПИБ</th>
                  {showType && <th className={`${th} text-left`}>Тип</th>}
                  <th className={`${th} text-right`}>Дугује</th>
                  <th className={`${th} text-right`}>Потражује</th>
                  <th className={`${th} text-right`}>Салдо</th>
                </tr>
              </thead>
              <tbody>
                {(isLoading || isError || data?.rows.length === 0) && (
                  <tr>
                    <td colSpan={columns} className="text-center py-8 text-muted-foreground text-sm">
                      {isLoading ? "Учитавање..." : isError ? "Грешка при учитавању" : "Нема података"}
                    </td>
                  </tr>
                )}
                {data?.rows.map((row, idx) => (
                  <tr key={`${row.customer_id}-${row.supplier_id}`} className="border-t border-border">
                    <td className="px-3 py-2 text-xs text-muted-foreground">{idx + 1}</td>
                    <td className="px-3 py-2 text-xs font-medium text-foreground">{row.name}</td>
                    <td className="px-3 py-2 font-mono text-xs text-muted-foreground">{row.pib || "—"}</td>
                    {showType && <td className="px-3 py-2 text-xs text-muted-foreground">{typeLabel(row)}</td>}
                    <td className={`${money} text-foreground`}>{fmtMoney(row.duguje)}</td>
                    <td className={`${money} text-foreground`}>{fmtMoney(row.potrazuje)}</td>
                    <td className={`${money} font-bold ${row.saldo > 0 ? "text-destructive" : "text-success"}`}>
                      {fmtMoney(row.saldo)}
                    </td>
                  </tr>
                ))}
              </tbody>
              {data && data.rows.length > 0 && (
                <tfoot>
                  <tr className="border-t-2 border-border bg-secondary/30 font-bold text-foreground">
                    <td className="px-3 py-2 text-xs" colSpan={columns - 3}>Укупно</td>
                    <td className={money}>{fmtMoney(data.total_duguje)}</td>
                    <td className={money}>{fmtMoney(data.total_potrazuje)}</td>
                    <td className={money}>{fmtMoney(data.total_saldo)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
