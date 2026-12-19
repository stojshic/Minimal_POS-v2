import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { Plus, X, Check, Trash2, Power, Grid3x3, Armchair, Split } from "lucide-react";
import { tablesApi, RestaurantTable, TableStatus, TableInput } from "@/api/tables";
import { useToast } from "@/hooks/use-toast";

const CELL_SIZE = 72; // px, fixed so large grids scroll rather than cram

interface TableFormState {
  name: string;
  capacity: string;
  shape: "round" | "rectangle";
  row: number;
  col: number;
}

/** Next free "Sto N" name, based on the highest N already in use - not just
 * the table count, so a renamed/deleted table in the middle of the sequence
 * never produces a name collision. */
function nextTableName(tables: RestaurantTable[]): string {
  const maxNum = tables.reduce((max, t) => {
    const m = /^Sto\s+(\d+)$/i.exec(t.name.trim());
    const n = m ? parseInt(m[1], 10) : 0;
    return n > max ? n : max;
  }, 0);
  return `Sto ${maxNum + 1}`;
}

function TableDialog({
  open,
  onClose,
  onSave,
  onDelete,
  onToggleActive,
  onUnmerge,
  initial,
  cell,
  tables,
}: {
  open: boolean;
  onClose: () => void;
  onSave: (data: TableInput) => Promise<void>;
  onDelete?: () => void;
  onToggleActive?: () => void;
  onUnmerge?: () => void;
  initial?: RestaurantTable | null;
  cell: { row: number; col: number } | null;
  tables: RestaurantTable[];
}) {
  const [form, setForm] = useState<TableFormState>(() =>
    initial
      ? { name: initial.name, capacity: String(initial.capacity), shape: initial.shape, row: initial.position_row, col: initial.position_col }
      : { name: nextTableName(tables), capacity: "4", shape: "rectangle", row: cell?.row ?? 0, col: cell?.col ?? 0 }
  );
  const [loading, setLoading] = useState(false);
  const nameInputRef = useRef<HTMLInputElement>(null);

  // Select the prefilled name so the first keystroke replaces it outright -
  // no need to clear "Sto 18" by hand before typing a real name over it.
  useEffect(() => {
    nameInputRef.current?.select();
  }, []);

  function set<K extends keyof TableFormState>(field: K, value: TableFormState[K]) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      await onSave({
        name: form.name,
        capacity: parseInt(form.capacity) || 1,
        shape: form.shape,
        row: form.row,
        col: form.col,
      });
      onClose();
    } finally {
      setLoading(false);
    }
  }

  if (!open) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm p-4"
        onClick={onClose}
      >
        <motion.div
          initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }}
          transition={{ type: "spring", bounce: 0.2 }}
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-sm rounded-2xl border border-border bg-card shadow-card overflow-hidden"
        >
          <div className="flex items-center justify-between border-b border-border px-6 py-4">
            <h2 className="text-lg font-bold text-foreground font-display">
              {initial ? "Измени сто" : "Нови сто"}
            </h2>
            <button onClick={onClose} className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
              <X className="h-5 w-5" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-6 space-y-4">
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Назив *</label>
              <input ref={nameInputRef} value={form.name} onChange={(e) => set("name", e.target.value)} required autoFocus
                className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors" />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Капацитет</label>
                <input type="number" min={1} value={form.capacity} onChange={(e) => set("capacity", e.target.value)}
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors font-mono" />
              </div>
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Облик</label>
                <div className="flex gap-1">
                  <button type="button" onClick={() => set("shape", "rectangle")}
                    className={`flex-1 rounded-lg border py-2.5 text-sm transition-colors ${form.shape === "rectangle" ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}>
                    ▭
                  </button>
                  <button type="button" onClick={() => set("shape", "round")}
                    className={`flex-1 rounded-lg border py-2.5 text-sm transition-colors ${form.shape === "round" ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}>
                    ●
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Ред (позиција)</label>
                <input type="number" min={0} value={form.row} onChange={(e) => set("row", parseInt(e.target.value) || 0)}
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors font-mono" />
              </div>
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Колона (позиција)</label>
                <input type="number" min={0} value={form.col} onChange={(e) => set("col", parseInt(e.target.value) || 0)}
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors font-mono" />
              </div>
            </div>

            {initial && (
              <div className="flex gap-2 pt-1">
                {onToggleActive && (
                  <button type="button" onClick={onToggleActive}
                    className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-medium text-muted-foreground hover:bg-muted transition-colors">
                    <Power className="h-3.5 w-3.5" />
                    {initial.is_active ? "Деактивирај" : "Активирај"}
                  </button>
                )}
                {onUnmerge && (
                  <button type="button" onClick={onUnmerge}
                    className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-medium text-muted-foreground hover:bg-muted transition-colors">
                    <Split className="h-3.5 w-3.5" />
                    Раздвоји
                  </button>
                )}
                {onDelete && (
                  <button type="button" onClick={onDelete}
                    className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-medium text-destructive hover:bg-destructive/10 transition-colors">
                    <Trash2 className="h-3.5 w-3.5" />
                    Обриши
                  </button>
                )}
              </div>
            )}

            <div className="flex gap-3 pt-2">
              <button type="button" onClick={onClose}
                className="flex-1 rounded-lg border border-border py-2.5 text-sm font-medium text-muted-foreground hover:bg-muted transition-colors touch-target">
                Откажи
              </button>
              <button type="submit" disabled={loading}
                className="flex-1 rounded-lg gradient-primary py-2.5 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all disabled:opacity-50 glow-primary touch-target">
                {loading ? "Чување..." : <><Check className="h-4 w-4 inline mr-1" />Сачувај</>}
              </button>
            </div>
          </form>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

const TableSetupPage = () => {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [dialogState, setDialogState] = useState<
    | { mode: "create"; cell: { row: number; col: number } }
    | { mode: "edit"; table: TableStatus }
    | null
  >(null);
  const [gridForm, setGridForm] = useState<{ rows: string; cols: string } | null>(null);
  const [draggedTable, setDraggedTable] = useState<TableStatus | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);

  const { data: grid, isLoading: gridLoading } = useQuery({
    queryKey: ["restaurant-grid"],
    queryFn: () => tablesApi.getGrid(),
  });
  // Status (not the plain list) so merged groups and live occupancy are
  // known here too - dragging one table onto another merges them, and that
  // must be refused while either side is occupied, same as RestaurantHome.
  const { data: tables = [], isLoading: tablesLoading } = useQuery({
    queryKey: ["restaurant-tables-status"],
    queryFn: () => tablesApi.status(),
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

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["restaurant-grid"] });
    qc.invalidateQueries({ queryKey: ["restaurant-tables-status"] });
  };
  const onErr = (e: any, fallback: string) =>
    toast({ variant: "destructive", description: e?.response?.data?.detail || fallback });

  const gridMutation = useMutation({
    mutationFn: ({ rows, cols }: { rows: number; cols: number }) => tablesApi.setGrid(rows, cols),
    onSuccess: () => { invalidate(); toast({ description: "Мрежа ажурирана" }); setGridForm(null); },
    onError: (e: any) => onErr(e, "Грешка при чувању мреже"),
  });
  const createMutation = useMutation({
    mutationFn: (d: TableInput) => tablesApi.create(d),
    onSuccess: () => { invalidate(); toast({ description: "Сто додат" }); },
    onError: (e: any) => onErr(e, "Грешка при додавању стола"),
  });
  const updateMutation = useMutation({
    mutationFn: ({ id, d }: { id: number; d: TableInput }) => tablesApi.update(id, d),
    onSuccess: () => { invalidate(); toast({ description: "Сто измењен" }); },
    onError: (e: any) => onErr(e, "Грешка при измени стола"),
  });
  const deleteMutation = useMutation({
    mutationFn: (id: number) => tablesApi.remove(id),
    onSuccess: () => { invalidate(); toast({ description: "Сто обрисан" }); setDialogState(null); },
    onError: (e: any) => onErr(e, "Грешка при брисању стола"),
  });
  const toggleMutation = useMutation({
    mutationFn: (id: number) => tablesApi.toggleActive(id),
    onSuccess: () => { invalidate(); setDialogState(null); },
    onError: (e: any) => onErr(e, "Грешка при промени статуса"),
  });
  const mergeMutation = useMutation({
    mutationFn: ({ tableId, targetId }: { tableId: number; targetId: number }) => tablesApi.merge(tableId, targetId),
    onSuccess: () => { invalidate(); toast({ description: "Столови спојени" }); },
    onError: (e: any) => onErr(e, "Грешка при спајању столова"),
  });
  const unmergeMutation = useMutation({
    mutationFn: (id: number) => tablesApi.unmerge(id),
    onSuccess: () => { invalidate(); toast({ description: "Столови раздвојени" }); setDialogState(null); },
    onError: (e: any) => onErr(e, "Грешка при раздвајању столова"),
  });

  async function handleSave(data: TableInput) {
    if (dialogState?.mode === "edit") await updateMutation.mutateAsync({ id: dialogState.table.id, d: data });
    else await createMutation.mutateAsync(data);
  }

  function handleDrop(row: number, col: number) {
    setDragOverKey(null);
    if (!draggedTable) return;
    const table = draggedTable;
    setDraggedTable(null);
    if (table.position_row === row && table.position_col === col) return; // dropped back where it started
    const target = byCell.get(`${row}-${col}`);
    if (target) {
      // Dropping onto another table merges into it instead of the old
      // "position occupied" rejection - both empty is enforced server-side.
      if (target.id === table.id) return;
      mergeMutation.mutate({ tableId: table.id, targetId: target.id });
      return;
    }
    updateMutation.mutate({
      id: table.id,
      d: { name: table.name, capacity: table.capacity, shape: table.shape, row, col },
    });
  }

  const rows = grid?.rows ?? 8;
  const cols = grid?.cols ?? 8;
  const loading = gridLoading || tablesLoading;

  return (
    <div className="flex flex-col h-[calc(100vh-var(--topbar-h,48px))] overflow-hidden p-4 lg:p-6 gap-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground font-display">Столови</h1>
          <p className="text-sm text-muted-foreground">
            {tables.length} стола &middot; мрежа {rows}x{cols} &middot; кликни на празно место да додаш сто &middot; превуци сто да га помериш &middot; превуци сто на суседни да их спојиш
          </p>
        </div>
        {gridForm === null ? (
          <button
            onClick={() => setGridForm({ rows: String(rows), cols: String(cols) })}
            className="flex items-center gap-2 rounded-lg border border-border px-4 py-2.5 text-sm font-medium text-muted-foreground hover:bg-muted transition-colors touch-target"
          >
            <Grid3x3 className="h-4 w-4" />
            Величина мреже
          </button>
        ) : (
          <div className="flex items-center gap-2">
            <input type="number" min={1} value={gridForm.rows} onChange={(e) => setGridForm({ ...gridForm, rows: e.target.value })}
              className="w-16 rounded-lg border border-border bg-secondary px-2 py-2 text-sm text-center font-mono" />
            <span className="text-muted-foreground text-sm">x</span>
            <input type="number" min={1} value={gridForm.cols} onChange={(e) => setGridForm({ ...gridForm, cols: e.target.value })}
              className="w-16 rounded-lg border border-border bg-secondary px-2 py-2 text-sm text-center font-mono" />
            <button
              onClick={() => gridMutation.mutate({ rows: parseInt(gridForm.rows) || 1, cols: parseInt(gridForm.cols) || 1 })}
              className="rounded-lg gradient-primary px-3 py-2 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all touch-target"
            >
              Сачувај
            </button>
            <button onClick={() => setGridForm(null)} className="rounded-lg p-2 text-muted-foreground hover:bg-muted transition-colors">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-auto rounded-xl border border-border bg-card p-4">
        {loading ? (
          <div className="flex items-center justify-center h-full text-muted-foreground text-sm">Учитавање...</div>
        ) : (
          <div className="flex min-h-full items-center justify-center">
          <div
            className="inline-grid gap-2"
            style={{
              gridTemplateColumns: `repeat(${cols}, ${CELL_SIZE}px)`,
              gridTemplateRows: `repeat(${rows}, ${CELL_SIZE}px)`,
            }}
          >
            {(() => {
              // Every cell a table (or a merge group's bounding box) covers -
              // groups are always a straight 1-wide line (see backend's
              // contiguous-line check), so a member's own position is
              // exactly the bounding box cell it occupies, nothing more.
              const covered = new Set(tables.map((t) => `${t.position_row}-${t.position_col}`));
              const visibleTables = tables.filter((t) => !t.merge_group || t.merge_group.primary_id === t.id);

              return (
                <>
                  {Array.from({ length: rows }).map((_, r) =>
                    Array.from({ length: cols }).map((_, c) => {
                      const key = `${r}-${c}`;
                      if (covered.has(key)) return null;
                      const isDragOver = dragOverKey === key && !!draggedTable;
                      return (
                        <button
                          key={key}
                          style={{ gridColumn: c + 1, gridRow: r + 1 }}
                          onDragOver={(e) => { e.preventDefault(); setDragOverKey(key); }}
                          onDragLeave={() => setDragOverKey((k) => (k === key ? null : k))}
                          onDrop={(e) => { e.preventDefault(); handleDrop(r, c); }}
                          onClick={() => setDialogState({ mode: "create", cell: { row: r, col: c } })}
                          className={`group flex items-center justify-center rounded-lg border border-dashed transition-colors ${
                            isDragOver
                              ? "border-primary bg-primary/10 text-primary"
                              : "border-border/60 text-transparent hover:border-primary/50 hover:text-muted-foreground"
                          }`}
                        >
                          <Plus className="h-4 w-4" />
                        </button>
                      );
                    })
                  )}

                  {visibleTables.map((table) => {
                    const group = table.merge_group;
                    const members = group
                      ? group.member_ids.map((id) => byId.get(id)).filter((t): t is TableStatus => !!t)
                      : [table];
                    const minRow = Math.min(...members.map((t) => t.position_row));
                    const maxRow = Math.max(...members.map((t) => t.position_row));
                    const minCol = Math.min(...members.map((t) => t.position_col));
                    const maxCol = Math.max(...members.map((t) => t.position_col));
                    // table is always the group's primary - keep its own
                    // name rather than joining every member's.
                    const displayName = table.name;
                    const capacity = group ? group.capacity : table.capacity;
                    const inactive = !table.is_active;
                    const isDragSource = draggedTable?.id === table.id;
                    const key = `${table.position_row}-${table.position_col}`;
                    const isDragOver = dragOverKey === key && !!draggedTable && !isDragSource;
                    const mergeValid = isDragOver && !!draggedTable && table.is_active === 1 && !table.occupied && !draggedTable.occupied;
                    const mergeBlocked = isDragOver && !mergeValid;

                    return (
                      <motion.button
                        key={table.id}
                        whileTap={{ scale: 0.95 }}
                        style={{
                          gridColumn: `${minCol + 1} / ${maxCol + 2}`,
                          gridRow: `${minRow + 1} / ${maxRow + 2}`,
                        }}
                        draggable={!group}
                        onDragStart={() => setDraggedTable(table)}
                        onDragEnd={() => { setDraggedTable(null); setDragOverKey(null); }}
                        onDragOver={(e) => { e.preventDefault(); setDragOverKey(key); }}
                        onDragLeave={() => setDragOverKey((k) => (k === key ? null : k))}
                        onDrop={(e) => { e.preventDefault(); handleDrop(table.position_row, table.position_col); }}
                        onClick={() => setDialogState({ mode: "edit", table })}
                        className={`flex flex-col items-center justify-center border transition-colors ${
                          group ? "" : "cursor-grab active:cursor-grabbing"
                        } ${
                          group || table.shape !== "round" ? "rounded-lg" : "rounded-full"
                        } ${
                          isDragSource
                            ? "opacity-30 border-primary/40 bg-primary/10"
                            : mergeValid
                            ? "border-emerald-400 bg-emerald-400/10 text-emerald-300"
                            : mergeBlocked
                            ? "border-destructive/60 bg-destructive/10 text-destructive"
                            : inactive
                            ? "border-border bg-muted/40 text-muted-foreground opacity-50"
                            : "border-primary/40 bg-primary/10 text-foreground hover:border-primary hover:bg-primary/20"
                        }`}
                      >
                        <Armchair className="h-4 w-4 mb-0.5" />
                        <span className="text-xs font-semibold leading-tight text-center px-1">{displayName}</span>
                        <span className="text-[10px] text-muted-foreground">{capacity}</span>
                      </motion.button>
                    );
                  })}
                </>
              );
            })()}
          </div>
          </div>
        )}
      </div>

      <TableDialog
        key={dialogState?.mode === "edit" ? `edit-${dialogState.table.id}` : dialogState?.mode === "create" ? `create-${dialogState.cell.row}-${dialogState.cell.col}` : "closed"}
        open={dialogState !== null}
        onClose={() => setDialogState(null)}
        onSave={handleSave}
        initial={dialogState?.mode === "edit" ? dialogState.table : null}
        cell={dialogState?.mode === "create" ? dialogState.cell : null}
        tables={tables}
        onDelete={
          dialogState?.mode === "edit"
            ? () => {
                if (confirm(`Обриши сто "${dialogState.table.name}"?`)) deleteMutation.mutate(dialogState.table.id);
              }
            : undefined
        }
        onToggleActive={
          dialogState?.mode === "edit" ? () => toggleMutation.mutate(dialogState.table.id) : undefined
        }
        onUnmerge={
          dialogState?.mode === "edit" && dialogState.table.merge_group
            ? () => unmergeMutation.mutate(dialogState.table.id)
            : undefined
        }
      />
    </div>
  );
};

export default TableSetupPage;
