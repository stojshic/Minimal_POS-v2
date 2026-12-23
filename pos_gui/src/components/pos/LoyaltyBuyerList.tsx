import { Crown } from "lucide-react";

interface LoyaltyBuyerListProps {
  buyers: readonly { id: number; name: string }[];
  filter: string;
  selectedId: number | null;
  onPick: (id: number | null) => void;
}

const rowClass = (active: boolean) =>
  `w-full flex items-center gap-3 rounded-lg border px-4 py-3 text-base font-medium text-left transition-colors touch-target ${
    active ? "bg-primary/20 border-primary" : "border-transparent bg-secondary/50 hover:bg-secondary"
  }`;

/** "No buyer" row plus the (optionally type-filtered) loyalty buyers, sized
 * for touch. Only the buyers scroll, so the dialog's buttons stay on screen. */
export function LoyaltyBuyerList({ buyers, filter, selectedId, onPick }: LoyaltyBuyerListProps) {
  return (
    <div className="space-y-2">
      {filter && (
        <p className="text-sm text-muted-foreground">
          Филтер: <span className="font-mono text-foreground">{filter}</span>
        </p>
      )}
      <button onClick={() => onPick(null)} className={rowClass(selectedId === null)}>
        Без купца
      </button>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[45vh] overflow-y-auto overscroll-contain">
        {buyers.map((b) => (
          <button key={b.id} onClick={() => onPick(b.id)} className={rowClass(selectedId === b.id)}>
            <Crown className="h-5 w-5 text-amber-500 shrink-0" />
            <span className="min-w-0 break-words">{b.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
