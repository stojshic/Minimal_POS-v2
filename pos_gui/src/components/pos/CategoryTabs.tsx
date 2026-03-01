import { motion } from "framer-motion";

interface Cat {
  id: string;
  name: string;
  icon: string;
  display_order?: number;
}

interface CategoryTabsProps {
  active: string;
  onSelect: (id: string) => void;
  categories?: Cat[];
}

function CatButton({
  cat,
  isActive,
  onSelect,
}: {
  cat: Cat;
  isActive: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <motion.button
      onClick={() => onSelect(cat.id)}
      className={`relative touch-target flex items-center justify-center gap-2 rounded-lg px-4 py-3 text-sm font-medium transition-all w-full ${
        isActive
          ? "bg-primary text-primary-foreground shadow-lg"
          : "bg-card text-secondary-foreground hover:bg-secondary border border-border"
      }`}
      whileTap={{ scale: 0.95 }}
    >
      <span className="text-lg leading-none">{cat.icon}</span>
      <span className="truncate">{cat.name}</span>
      {isActive && (
        <motion.div
          layoutId="category-indicator"
          className="absolute inset-0 rounded-lg gradient-primary -z-10"
          transition={{ type: "spring", bounce: 0.2, duration: 0.4 }}
        />
      )}
    </motion.button>
  );
}

export function CategoryTabs({ active, onSelect, categories }: CategoryTabsProps) {
  const cats = categories ?? [{ id: "all", name: "Све", icon: "🏪", display_order: -1 }];

  // Split into two rows:
  // Row 1 — "Sve" (display_order -1) + food (display_order >= 10)
  // Row 2 — drinks (display_order 1–9)
  const row1 = cats.filter((c) => (c.display_order ?? 0) < 1 || (c.display_order ?? 0) >= 10);
  const row2 = cats.filter((c) => (c.display_order ?? 0) >= 1 && (c.display_order ?? 0) < 10);

  // Use the larger row count to set uniform column widths for both rows
  const cols = Math.max(row1.length, row2.length, 1);

  // Pad the shorter row with nulls so the grid cells align
  const row2Padded: (Cat | null)[] = [...row2];
  while (row2Padded.length < cols) row2Padded.push(null);

  const gridStyle = {
    display: "grid",
    gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
    gap: "8px",
  };

  return (
    <div className="flex flex-col gap-2">
      {/* Row 1: Sve + food */}
      <div style={gridStyle}>
        {row1.map((cat) => (
          <CatButton key={cat.id} cat={cat} isActive={active === cat.id} onSelect={onSelect} />
        ))}
      </div>

      {/* Row 2: drinks (only if there are any) */}
      {row2.length > 0 && (
        <div style={gridStyle}>
          {row2Padded.map((cat, idx) =>
            cat ? (
              <CatButton key={cat.id} cat={cat} isActive={active === cat.id} onSelect={onSelect} />
            ) : (
              <div key={`empty-${idx}`} />
            )
          )}
        </div>
      )}
    </div>
  );
}
