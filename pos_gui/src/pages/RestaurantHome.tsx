import { useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { Armchair, Users } from "lucide-react";
import { tablesApi, TableStatus } from "@/api/tables";
import { useAuth } from "@/contexts/AuthContext";
import { useFeatures } from "@/hooks/useFeatures";

const CELL_SIZE = 96;
const IDLE_LOGOUT_MS = 15_000;

const RestaurantHome = () => {
  const navigate = useNavigate();
  const { logout } = useAuth();
  const { features } = useFeatures();

  // After 15s with no interaction on the floor plan, log out back to the
  // login screen - a shared terminal left untouched between visits
  // shouldn't stay signed in as whoever last touched it. Skipped on a
  // single-cashier install, same reasoning as Layout's double-Escape
  // logout: there's no shift to hand off, and it would just strand the
  // one admin behind a login prompt kioskLogin isn't guaranteed to clear.
  useEffect(() => {
    if (!features.multi_cashier) return;
    let timer: ReturnType<typeof setTimeout>;
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        logout().then(() => navigate("/login", { replace: true }));
      }, IDLE_LOGOUT_MS);
    };
    const events: (keyof WindowEventMap)[] = ["pointerdown", "keydown", "wheel", "touchstart"];
    events.forEach((evt) => window.addEventListener(evt, reset));
    reset();
    return () => {
      clearTimeout(timer);
      events.forEach((evt) => window.removeEventListener(evt, reset));
    };
  }, [features.multi_cashier, logout, navigate]);

  const { data: grid, isLoading: gridLoading } = useQuery({
    queryKey: ["restaurant-grid"],
    queryFn: () => tablesApi.getGrid(),
  });
  const { data: tables = [], isLoading: tablesLoading } = useQuery({
    queryKey: ["restaurant-tables-status"],
    queryFn: () => tablesApi.status(),
    refetchInterval: 5000, // so other staff's changes show up without a manual refresh
  });

  const byId = useMemo(() => {
    const map = new Map<number, TableStatus>();
    tables.forEach((t) => map.set(t.id, t));
    return map;
  }, [tables]);

  const rows = grid?.rows ?? 8;
  const cols = grid?.cols ?? 8;
  const loading = gridLoading || tablesLoading;

  function fmt(n: number) {
    return n.toLocaleString("sr-RS", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
  }

  // Only primaries (or standalone tables) get a tile - a merge member's
  // cell is folded into its primary's spanning tile below. Tables are
  // merged/unmerged from the admin table-setup screen, not here.
  const visibleTables = tables.filter(
    (t) => t.is_active && (!t.merge_group || t.merge_group.primary_id === t.id)
  );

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
              {visibleTables.map((table) => {
                const group = table.merge_group;
                const members = group ? group.member_ids.map((id) => byId.get(id)).filter((t): t is TableStatus => !!t) : [table];
                const minRow = Math.min(...members.map((t) => t.position_row));
                const maxRow = Math.max(...members.map((t) => t.position_row));
                const minCol = Math.min(...members.map((t) => t.position_col));
                const maxCol = Math.max(...members.map((t) => t.position_col));
                // table is always the group's primary - keep its own name
                // rather than joining every member's ("Sto 16 + 26" reads
                // worse than just the primary's own name).
                const displayName = table.name;
                const capacity = group ? group.capacity : table.capacity;
                const occupied = table.occupied;

                return (
                  <motion.button
                    key={table.id}
                    whileTap={{ scale: 0.95 }}
                    style={{
                      gridColumn: `${minCol + 1} / ${maxCol + 2}`,
                      gridRow: `${minRow + 1} / ${maxRow + 2}`,
                    }}
                    onClick={() => navigate(`/restaurant/${table.id}`)}
                    className={`flex flex-col items-center justify-center gap-0.5 border transition-colors touch-target ${
                      group || table.shape !== "round" ? "rounded-xl" : "rounded-full"
                    } ${
                      occupied
                        ? "border-primary bg-primary/15 text-foreground hover:bg-primary/25 glow-primary"
                        : "border-border bg-secondary/40 text-muted-foreground hover:border-primary/50 hover:bg-secondary/70"
                    }`}
                  >
                    <Armchair className="h-5 w-5" />
                    <span className="text-sm font-semibold">{displayName}</span>
                    <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                      <Users className="h-3 w-3" />
                      {capacity}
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
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default RestaurantHome;
