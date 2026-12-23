import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invoicesApi, InvoiceHeader } from "@/api/invoices";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";

interface DeleteInvoiceDialogProps {
  invoice: InvoiceHeader;
  onClose: () => void;
  onDeleted: () => void;
}

const fmt = (n: number) => n.toLocaleString("sr-RS", { maximumFractionDigits: 3 });

function BeforeAfter({ before, after }: { before: number; after: number }) {
  if (before === after) return <span className="text-muted-foreground">{fmt(before)}</span>;
  return (
    <>
      {fmt(before)} → <span className={`font-medium ${after < 0 ? "text-destructive" : "text-foreground"}`}>{fmt(after)}</span>
    </>
  );
}

/** Confirms deleting a received invoice, showing first what it does to Залихе. */
export function DeleteInvoiceDialog({ invoice, onClose, onDeleted }: DeleteInvoiceDialogProps) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const { data: effects, isError } = useQuery({
    queryKey: ["invoice-delete-preview", invoice.id],
    queryFn: () => invoicesApi.previewDelete(invoice.id),
    staleTime: 0,
    gcTime: 0,
  });
  const deleteMutation = useMutation({
    mutationFn: () => invoicesApi.delete(invoice.id),
    onSuccess: () => {
      toast({ description: `Фактура ${invoice.invoice} је обрисана` });
      onDeleted();
      // Stock, prices and the supplier's balance changed too.
      qc.invalidateQueries();
    },
    onError: (e: any) =>
      toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка при брисању" }),
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Обриши фактуру {invoice.invoice}?</DialogTitle>
          <DialogDescription>
            {invoice.supplier && `Добављач: ${invoice.supplier}. `}
            Фактура се брише и са картице добављача, а залихе се мењају овако:
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[50vh] overflow-auto rounded-lg border border-border">
          {isError && <p className="py-8 text-center text-sm text-destructive">Грешка при учитавању</p>}
          {!effects && !isError && <p className="py-8 text-center text-sm text-muted-foreground">Учитавање...</p>}
          {effects && (
            <table className="w-full text-sm">
              <thead className="bg-secondary/50 text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Назив</th>
                  <th className="px-3 py-2 text-right font-medium">Количина</th>
                  <th className="px-3 py-2 text-right font-medium">Продајна цена</th>
                </tr>
              </thead>
              <tbody>
                {effects.map((e, idx) => (
                  <tr key={idx} className="border-t border-border">
                    <td className="px-3 py-2">{e.item}</td>
                    <td className="px-3 py-2 text-right font-mono"><BeforeAfter before={e.quantity_before} after={e.quantity_after} /></td>
                    <td className="px-3 py-2 text-right font-mono"><BeforeAfter before={e.price_before} after={e.price_after} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="flex justify-end gap-2">
          <button onClick={onClose}
            className="rounded-lg border border-border px-4 py-2.5 text-sm font-medium text-foreground hover:bg-muted transition-colors touch-target">
            Одустани
          </button>
          <button onClick={() => deleteMutation.mutate()} disabled={!effects || deleteMutation.isPending}
            className="rounded-lg bg-destructive px-4 py-2.5 text-sm font-bold text-destructive-foreground hover:opacity-90 transition-all touch-target disabled:opacity-40">
            {deleteMutation.isPending ? "Брисање..." : "Обриши"}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
