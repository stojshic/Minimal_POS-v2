import { useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { Armchair, Users } from "lucide-react";
import { tablesApi, TableStatus } from "@/api/tables";
import { tableDisplayNumber } from "@/lib/tableLabel";
import { useToast } from "@/hooks/use-toast";

const CELL_SIZE = 96;
const GAP = 12; // matches the grid's gap-3
const LONG_PRESS_MS = 450;
const MOVE_CANCEL_PX = 10;

function canDrag(table: TableStatus): boolean {
  return table.is_active === 1 && !table.occupied && !table.merge_group;
}

function canDrop(table: TableStatus, draggedId: number): boolean {
  return table.id !== draggedId && table.is_active === 1 && !table.occupied && !table.merge_group;
}

const RestaurantHome = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const qc = useQueryClient();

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
  const byId = useMemo(() => {
    const map = new Map<number, TableStatus>();
    tables.forEach((t) => map.set(t.id, t));
    return map;
  }, [tables]);

  const gridRef = useRef<HTMLDivElement>(null);
  const pressInfo = useRef<{ tableId: number; startX: number; startY: number } | null>(null);
  const pressTimer = useRef<number | null>(null);
  const didDragRef = useRef(false);
  const [dragTableId, setDragTableId] = useState<number | null>(null);
  const [dropTargetId, setDropTargetId] = useState<number | null>(null);

  const mergeMutation = useMutation({
    mutationFn: ({ tableId, targetId }: { tableId: number; targetId: number }) =>
      tablesApi.merge(tableId, targetId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["restaurant-tables-status"] });
      toast({ description: "Столови спојени" });
    },
    onError: (e: any) =>
      toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка при спајању столова" }),
  });

  function cellAt(clientX: number, clientY: number): TableStatus | null {
    const rect = gridRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const col = Math.floor((clientX - rect.left) / (CELL_SIZE + GAP));
    const row = Math.floor((clientY - rect.top) / (CELL_SIZE + GAP));
    return byCell.get(`${row}-${col}`) ?? null;
  }

  function endDrag() {
    if (pressTimer.current) {
      window.clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
    pressInfo.current = null;
    setDragTableId(null);
    setDropTargetId(null);
  }

  function handlePointerDown(e: React.PointerEvent<HTMLButtonElement>, table: TableStatus) {
    if (!canDrag(table)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pressInfo.current = { tableId: table.id, startX: e.clientX, startY: e.clientY };
    pressTimer.current = window.setTimeout(() => {
      if (!pressInfo.current || pressInfo.current.tableId !== table.id) return;
      didDragRef.current = true;
      setDragTableId(table.id);
    }, LONG_PRESS_MS);
  }

  function handlePointerMove(e: React.PointerEvent<HTMLButtonElement>) {
    if (!pressInfo.current) return;
    if (dragTableId == null) {
      // Still waiting for the long-press to fire - a real move this early
      // means a scroll/accidental brush, not a hold, so cancel it.
      const dx = e.clientX - pressInfo.current.startX;
      const dy = e.clientY - pressInfo.current.startY;
      if (Math.hypot(dx, dy) > MOVE_CANCEL_PX && pressTimer.current) {
        window.clearTimeout(pressTimer.current);
        pressTimer.current = null;
        pressInfo.current = null;
      }
      return;
    }
    const hovered = cellAt(e.clientX, e.clientY);
    setDropTargetId(hovered && canDrop(hovered, dragTableId) ? hovered.id : null);
  }

  function handlePointerUp() {
    if (dragTableId != null && dropTargetId != null) {
      mergeMutation.mutate({ tableId: dragTableId, targetId: dropTargetId });
    }
    endDrag();
  }

  const rows = grid?.rows ?? 8;
  const cols = grid?.cols ?? 8;
  const loading = gridLoading || tablesLoading;

  function fmt(n: number) {
    return n.toLocaleString("sr-RS", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
  }

  // Only primaries (or standalone tables) get a tile - a merge member's
  // cell is folded into its primary's spanning tile below.
  const visibleTables = tables.filter(
    (t) => t.is_active && (!t.merge_group || t.merge_group.primary_id === t.id)
  );

  return (
    <div className="flex flex-col h-[calc(100vh-var(--topbar-h,48px))] overflow-hidden p-4 lg:p-6 gap-4">
      <div>
        <h1 className="text-2xl font-bold text-foreground font-display">Столови</h1>
        <p className="text-sm text-muted-foreground">
          Кликни на сто да унесеш/наставиш поручивање - држи и превуци празан сто на суседни да их спојиш
        </p>
      </div>

      <div className="flex-1 overflow-auto rounded-xl border border-border bg-card p-4">
        {loading ? (
          <div className="flex items-center justify-center h-full text-muted-foreground text-sm">Учитавање...</div>
        ) : (
          <div className="flex min-h-full items-center justify-center">
            <div
              ref={gridRef}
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
                const displayName = group
                  ? [...members]
                      .sort((a, b) => a.position_row - b.position_row || a.position_col - b.position_col)
                      .map((t) => tableDisplayNumber(t.name))
                      .join(" + ")
                  : table.name;
                const capacity = group ? group.capacity : table.capacity;
                const occupied = table.occupied;
                const isDragging = dragTableId === table.id;
                const isDropTarget = dropTargetId === table.id;

                return (
                  <motion.button
                    key={table.id}
                    whileTap={{ scale: 0.95 }}
                    style={{
                      gridColumn: `${minCol + 1} / ${maxCol + 2}`,
                      gridRow: `${minRow + 1} / ${maxRow + 2}`,
                    }}
                    onPointerDown={(e) => handlePointerDown(e, table)}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={endDrag}
                    onClick={() => {
                      if (didDragRef.current) {
                        didDragRef.current = false;
                        return;
                      }
                      navigate(`/restaurant/${table.id}`);
                    }}
                    className={`flex flex-col items-center justify-center gap-0.5 border transition-colors touch-target ${
                      group || table.shape !== "round" ? "rounded-xl" : "rounded-full"
                    } ${
                      occupied
                        ? "border-primary bg-primary/15 text-foreground hover:bg-primary/25 glow-primary"
                        : "border-border bg-secondary/40 text-muted-foreground hover:border-primary/50 hover:bg-secondary/70"
                    } ${isDragging ? "opacity-50 scale-95 ring-2 ring-primary" : ""} ${
                      isDropTarget ? "ring-2 ring-emerald-400 scale-105" : ""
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
