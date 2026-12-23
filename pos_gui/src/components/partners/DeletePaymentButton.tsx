import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { customersApi } from "@/api/customers";
import { suppliersApi } from "@/api/suppliers";
import { useToast } from "@/hooks/use-toast";
import { fmtDate } from "@/lib/format";

interface PaymentEntry {
  kind: string;
  date: string;
  duguje: number;
  potrazuje: number;
  payment_id?: number;
  partner_id?: number;
}

/** Removes a mistakenly entered "Уплата" from a ledger card; renders nothing
 * for any other row. A merged card (same ПИБ on both sides) holds customer
 * and supplier payments, so the row itself says whose payment it is. */
export function DeletePaymentButton({ entry }: { entry: PaymentEntry }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { kind, payment_id: paymentId, partner_id: partnerId } = entry;

  const mutation = useMutation({
    mutationFn: ({ partner, payment }: { partner: number; payment: number }) =>
      (kind === "payment" ? customersApi : suppliersApi).deletePayment(partner, payment),
    onSuccess: () => {
      for (const key of ["customer-card", "supplier-card", "sales-history", "sale-detail", "report-wire-transfers"]) {
        qc.invalidateQueries({ queryKey: [key] });
      }
      toast({ description: "Уплата обрисана" });
    },
    onError: () => toast({ variant: "destructive", description: "Грешка при брисању уплате" }),
  });

  if (paymentId == null || partnerId == null) return null;

  function handleClick() {
    const amount = (entry.duguje || entry.potrazuje).toLocaleString("sr-RS", { minimumFractionDigits: 2 });
    if (!confirm(`Обриши уплату од ${amount} РСД (${fmtDate(entry.date)})?`)) return;
    mutation.mutate({ partner: partnerId!, payment: paymentId! });
  }

  return (
    <button
      type="button" onClick={handleClick} disabled={mutation.isPending}
      title="Обриши уплату" aria-label="Обриши уплату"
      className="ml-2 inline-flex align-middle rounded-md p-1 text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors disabled:opacity-50"
    >
      <Trash2 className="h-3.5 w-3.5" />
    </button>
  );
}
