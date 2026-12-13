import { motion } from "framer-motion";

interface Cat {
  id: string;
  name: string;
  icon: string;
  display_order?: number;
  menu_group?: "food" | "drink" | null;
}

interface CategoryTabsProps {
  active: string;
  onSelect: (id: string) => void;
  categories?: Cat[];
  layout?: "single" | "menu-groups";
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

function CatRow({
  label,
  cats,
  cols,
  active,
  onSelect,
}: {
  label?: string;
  cats: (Cat | null)[];
  cols: number;
  active: string;
  onSelect: (id: string) => void;
}) {
  const gridStyle = {
    display: "grid",
    gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
    gap: "8px",
  };
  return (
    <div className="flex items-stretch gap-2">
      {label && (
        <div className="w-14 shrink-0 flex items-center justify-center text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          {label}
        </div>
      )}
      <div style={gridStyle} className="flex-1">
        {cats.map((cat, idx) =>
          cat ? (
            <CatButton key={cat.id} cat={cat} isActive={active === cat.id} onSelect={onSelect} />
          ) : (
            <div key={`empty-${idx}`} />
          )
        )}
      </div>
    </div>
  );
}

export function CategoryTabs({ active, onSelect, categories, layout = "single" }: CategoryTabsProps) {
  const cats = categories ?? [{ id: "all", name: "Све", icon: "🏪", display_order: -1 }];

  if (layout === "single") {
    const ordered = [...cats].sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0));
    const cols = Math.max(ordered.length, 1);
    return <CatRow cats={ordered} cols={cols} active={active} onSelect={onSelect} />;
  }

  // "menu-groups": row 1 = food categories, row 2 = drink categories (no "Све")
  const row1 = cats
    .filter((c) => c.menu_group === "food")
    .sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0));
  const row2 = cats
    .filter((c) => c.menu_group === "drink")
    .sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0));

  const cols = Math.max(row1.length, row2.length, 1);
  const row1Padded: (Cat | null)[] = [...row1];
  while (row1Padded.length < cols) row1Padded.push(null);
  const row2Padded: (Cat | null)[] = [...row2];
  while (row2Padded.length < cols) row2Padded.push(null);

  return (
    <div className="flex flex-col gap-2">
      <CatRow label="Храна" cats={row1Padded} cols={cols} active={active} onSelect={onSelect} />
      {row2.length > 0 && <CatRow label="Пиће" cats={row2Padded} cols={cols} active={active} onSelect={onSelect} />}
    </div>
  );
}
