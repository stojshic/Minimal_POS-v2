import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { Armchair, Users } from "lucide-react";
import { tablesApi, TableStatus } from "@/api/tables";

const CELL_SIZE = 96;

const RestaurantHome = () => {
  const navigate = useNavigate();

  const { data: grid, isLoading: gridLoading } = useQuery({
    queryKey: ["restaurant-grid"],
    queryFn: () => tablesApi.getGrid(),
  });
  const { data: tables = [], isLoading: tablesLoading } = useQuery({
    queryKey: ["restaurant-tables-status"],
    queryFn: () => tablesApi.status(),
    refetchInterval: 5000, // so other staff's changes show up without a manual refresh
  });

  const byCell = useMemo(() => {
    const map = new Map<string, TableStatus>();
    tables.forEach((t) => map.set(`${t.position_row}-${t.position_col}`, t));
    return map;
  }, [tables]);

  const rows = grid?.rows ?? 8;
  const cols = grid?.cols ?? 8;
  const loading = gridLoading || tablesLoading;

  function fmt(n: number) {
    return n.toLocaleString("sr-RS", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
  }

  return (
    <div className="flex flex-col h-[calc(100vh-var(--topbar-h,48px))] overflow-hidden p-4 lg:p-6 gap-4">
      <div>
        <h1 className="text-2xl font-bold text-foreground font-display">Столови</h1>
        <p className="text-sm text-muted-foreground">Кликни на сто да унесеш/наставиш поручивање</p>
      </div>

      <div className="flex-1 overflow-auto rounded-xl border border-border bg-card p-4">
        {loading ? (
          <div className="flex items-center justify-center h-full text-muted-foreground text-sm">Учитавање...</div>
        ) : (
          <div className="flex min-h-full items-center justify-center">
          <div
            className="inline-grid gap-3"
            style={{
              gridTemplateColumns: `repeat(${cols}, ${CELL_SIZE}px)`,
              gridTemplateRows: `repeat(${rows}, ${CELL_SIZE}px)`,
            }}
          >
            {Array.from({ length: rows }).map((_, r) =>
              Array.from({ length: cols }).map((_, c) => {
                const table = byCell.get(`${r}-${c}`);
                if (!table || !table.is_active) return <div key={`${r}-${c}`} />;
                const occupied = table.occupied;
                return (
                  <motion.button
                    key={`${r}-${c}`}
                    whileTap={{ scale: 0.95 }}
                    onClick={() => navigate(`/restaurant/${table.id}`)}
                    className={`flex flex-col items-center justify-center gap-0.5 border transition-colors touch-target ${
                      table.shape === "round" ? "rounded-full" : "rounded-xl"
                    } ${
                      occupied
                        ? "border-primary bg-primary/15 text-foreground hover:bg-primary/25 glow-primary"
                        : "border-border bg-secondary/40 text-muted-foreground hover:border-primary/50 hover:bg-secondary/70"
                    }`}
                  >
                    <Armchair className="h-5 w-5" />
                    <span className="text-sm font-semibold">{table.name}</span>
                    <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                      <Users className="h-3 w-3" />
                      {table.capacity}
                    </span>
                    {occupied && (
                      <span className="text-xs font-bold text-primary font-mono">{fmt(table.total)} РСД</span>
                    )}
                    {occupied && table.waiter_name && (
                      <span className="text-[10px] text-muted-foreground truncate max-w-full px-1">
                        {table.waiter_name}
                      </span>
                    )}
                  </motion.button>
                );
              })
            )}
          </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default RestaurantHome;
