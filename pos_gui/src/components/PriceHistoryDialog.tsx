import { useQuery } from "@tanstack/react-query";
import { inventoryApi, InventoryItem, PriceChange } from "@/api/inventory";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fmtDate } from "@/lib/format";

interface PriceHistoryDialogProps {
  item: InventoryItem;
  onClose: () => void;
}

function fmt(n: number): string {
  return n.toLocaleString("sr-RS", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function sourceLabel(change: PriceChange): string {
  if (change.source === "invoice_undo") return `Враћена цена, фактура ${change.reference}`;
  return change.source === "invoice" ? `Пријем робе, фактура ${change.reference}` : "Измена артикла";
}

/** Who changed an item's price, when and from where. */
export function PriceHistoryDialog({ item, onClose }: PriceHistoryDialogProps) {
  const { data: changes, isLoading, isError } = useQuery({
    queryKey: ["price-history", item.id],
    queryFn: () => inventoryApi.getPriceHistory(item.id),
    staleTime: 0,
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Историја цена - {item.item}</DialogTitle>
        </DialogHeader>
        <div className="max-h-[60vh] overflow-auto">
          {isLoading && <p className="py-8 text-center text-sm text-muted-foreground">Учитавање...</p>}
          {isError && <p className="py-8 text-center text-sm text-destructive">Грешка при учитавању</p>}
          {changes?.length === 0 && (
            <p className="py-8 text-center text-sm text-muted-foreground">Нема забележених промена цене</p>
          )}
          {!!changes?.length && (
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Датум</th>
                  <th className="px-3 py-2 text-right font-medium">Стара цена</th>
                  <th className="px-3 py-2 text-right font-medium">Нова цена</th>
                  <th className="px-3 py-2 text-left font-medium">Одакле</th>
                  <th className="px-3 py-2 text-left font-medium">Корисник</th>
                </tr>
              </thead>
              <tbody>
                {changes.map((c) => (
                  <tr key={c.id} className="border-t border-border">
                    <td className="px-3 py-2 text-xs text-muted-foreground">{fmtDate(c.created_at)}</td>
                    <td className="px-3 py-2 text-right font-mono">{fmt(c.old_price)}</td>
                    <td className="px-3 py-2 text-right font-mono font-medium text-primary">{fmt(c.new_price)}</td>
                    <td className="px-3 py-2 text-xs">{sourceLabel(c)}</td>
                    <td className="px-3 py-2 text-xs">{c.changed_by_name ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
