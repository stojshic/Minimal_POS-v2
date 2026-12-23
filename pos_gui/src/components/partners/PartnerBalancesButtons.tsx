import { useState } from "react";
import { CreditCard } from "lucide-react";
import { PartnerKind } from "@/api/partners";
import { PartnerBalancesDialog } from "@/components/partners/PartnerBalancesDialog";
import { useFeatures } from "@/hooks/useFeatures";

interface PartnerBalancesButtonsProps {
  /** Which page this is on - decides the first button. */
  own: "customers" | "suppliers";
}

/** The two balance-overview buttons next to "Нови купац"/"Нови добављач".
 * The combined one needs both pages' add-ons. */
export function PartnerBalancesButtons({ own }: PartnerBalancesButtonsProps) {
  const [open, setOpen] = useState<PartnerKind | null>(null);
  const { features } = useFeatures();

  const buttons: { kind: PartnerKind; label: string }[] = [
    { kind: own, label: own === "customers" ? "Картица купаца" : "Картица добављача" },
    ...(features.b2b && features.quantities
      ? [{ kind: "all" as const, label: "Картица купаца/добављача" }]
      : []),
  ];

  return (
    <>
      {buttons.map(({ kind, label }) => (
        <button
          key={kind}
          onClick={() => setOpen(kind)}
          className="flex items-center gap-2 rounded-lg border border-border bg-card px-4 py-2.5 text-sm font-medium text-foreground hover:bg-secondary transition-colors touch-target"
        >
          <CreditCard className="h-4 w-4 text-primary" />
          {label}
        </button>
      ))}
      {open && <PartnerBalancesDialog kind={open} onClose={() => setOpen(null)} />}
    </>
  );
}
