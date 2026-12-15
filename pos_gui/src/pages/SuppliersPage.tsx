import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { Plus, Edit2, Trash2, X, Check, Truck, Search } from "lucide-react";
import { suppliersApi, Supplier } from "@/api/suppliers";
import { useToast } from "@/hooks/use-toast";

interface SupplierForm {
  name: string;
  company_name: string;
  pib: string;
  mb: string;
  address: string;
  city: string;
  postal_code: string;
  phone: string;
  email: string;
  notes: string;
}

const emptyForm: SupplierForm = {
  name: "", company_name: "", pib: "", mb: "",
  address: "", city: "", postal_code: "",
  phone: "", email: "", notes: "",
};

function SupplierDialog({
  open, onClose, onSave, initial,
}: {
  open: boolean;
  onClose: () => void;
  onSave: (data: Omit<Supplier, "id" | "created_at">) => Promise<void>;
  initial?: Supplier | null;
}) {
  const [form, setForm] = useState<SupplierForm>(
    initial
      ? {
          name: initial.name,
          company_name: initial.company_name || "",
          pib: initial.pib || "",
          mb: initial.mb || "",
          address: initial.address || "",
          city: initial.city || "",
          postal_code: initial.postal_code || "",
          phone: initial.phone || "",
          email: initial.email || "",
          notes: initial.notes || "",
        }
      : emptyForm
  );
  const [loading, setLoading] = useState(false);

  function set<K extends keyof SupplierForm>(field: K, value: SupplierForm[K]) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      await onSave(form);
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
          className="w-full max-w-lg rounded-2xl border border-border bg-card shadow-card overflow-hidden max-h-[90vh] flex flex-col"
        >
          <div className="flex items-center justify-between border-b border-border px-6 py-4 shrink-0">
            <h2 className="text-lg font-bold text-foreground font-display">
              {initial ? "Измени добављача" : "Нови добављач"}
            </h2>
            <button onClick={onClose} className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
              <X className="h-5 w-5" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-auto flex-1">
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Назив *</label>
              <input value={form.name} onChange={(e) => set("name", e.target.value)} required autoFocus
                className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors" />
            </div>

            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Назив фирме</label>
              <input value={form.company_name} onChange={(e) => set("company_name", e.target.value)}
                className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors" />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">ПИБ *</label>
                <input value={form.pib} onChange={(e) => set("pib", e.target.value)} required
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors font-mono" />
              </div>
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">МБ *</label>
                <input value={form.mb} onChange={(e) => set("mb", e.target.value)} required
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors font-mono" />
              </div>
            </div>

            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Адреса</label>
              <input value={form.address} onChange={(e) => set("address", e.target.value)}
                className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors" />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Место</label>
                <input value={form.city} onChange={(e) => set("city", e.target.value)}
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors" />
              </div>
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">ПТТ</label>
                <input value={form.postal_code} onChange={(e) => set("postal_code", e.target.value)}
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors font-mono" />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Телефон</label>
                <input value={form.phone} onChange={(e) => set("phone", e.target.value)}
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors" />
              </div>
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">E-mail</label>
                <input type="email" value={form.email} onChange={(e) => set("email", e.target.value)}
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors" />
              </div>
            </div>

            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Напомена</label>
              <textarea value={form.notes} onChange={(e) => set("notes", e.target.value)} rows={2}
                className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors resize-none" />
            </div>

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

const SuppliersPage = () => {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [editSupplier, setEditSupplier] = useState<Supplier | null | undefined>(undefined);
  const [search, setSearch] = useState("");

  const { data: suppliers = [], isLoading } = useQuery({
    queryKey: ["suppliers", search],
    queryFn: () => suppliersApi.list(search || undefined),
    placeholderData: (prev: any) => prev,
  });

  const createMutation = useMutation({
    mutationFn: (d: Omit<Supplier, "id" | "created_at">) => suppliersApi.create(d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["suppliers"] }); toast({ description: "Добављач додат" }); },
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка при додавању" }),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, d }: { id: number; d: Omit<Supplier, "id" | "created_at"> }) => suppliersApi.update(id, d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["suppliers"] }); toast({ description: "Добављач измењен" }); },
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка при измени" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => suppliersApi.delete(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["suppliers"] }); toast({ description: "Добављач обрисан" }); },
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка при брисању" }),
  });

  async function handleSave(data: Omit<Supplier, "id" | "created_at">) {
    if (editSupplier === null) await createMutation.mutateAsync(data);
    else if (editSupplier) await updateMutation.mutateAsync({ id: editSupplier.id, d: data });
  }

  function handleDelete(s: Supplier) {
    if (!confirm(`Обриши добављача "${s.name}"?`)) return;
    deleteMutation.mutate(s.id);
  }

  return (
    <div className="flex flex-col h-[calc(100vh-var(--topbar-h,48px))] overflow-hidden p-4 lg:p-6 gap-4">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground font-display">Добављачи</h1>
          <p className="text-sm text-muted-foreground">{suppliers.length} добављача</p>
        </div>
        <button
          onClick={() => setEditSupplier(null)}
          className="flex items-center gap-2 rounded-lg gradient-primary px-4 py-2.5 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all touch-target glow-primary"
        >
          <Plus className="h-4 w-4" />
          Нови добављач
        </button>
      </div>

      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Претрага по називу..."
          className="w-full rounded-lg border border-border bg-card pl-10 pr-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors touch-target"
        />
      </div>

      <div className="flex-1 overflow-auto rounded-xl border border-border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-secondary/50 sticky top-0">
            <tr>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground">Назив</th>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground hidden sm:table-cell">ПИБ</th>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground hidden sm:table-cell">Телефон</th>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground hidden md:table-cell">Напомена</th>
              <th className="px-4 py-3 w-20"></th>
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr><td colSpan={5} className="text-center py-8 text-muted-foreground text-sm">Учитавање...</td></tr>
            )}
            {!isLoading && suppliers.length === 0 && (
              <tr>
                <td colSpan={5}>
                  <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
                    <Truck className="h-12 w-12 mb-3 opacity-30" />
                    <p className="text-sm">Нема добављача</p>
                  </div>
                </td>
              </tr>
            )}
            {suppliers.map((s, idx) => (
              <motion.tr
                key={s.id}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: idx * 0.02 }}
                className="border-t border-border hover:bg-secondary/30 transition-colors"
              >
                <td className="px-4 py-3 font-medium text-foreground">
                  <p>{s.name}</p>
                  {s.company_name && <p className="text-xs text-muted-foreground font-normal">{s.company_name}</p>}
                </td>
                <td className="px-4 py-3 font-mono text-xs text-muted-foreground hidden sm:table-cell">{s.pib || "—"}</td>
                <td className="px-4 py-3 font-mono text-xs text-muted-foreground hidden sm:table-cell">{s.phone || "—"}</td>
                <td className="px-4 py-3 text-muted-foreground hidden md:table-cell truncate max-w-xs">{s.notes || "—"}</td>
                <td className="px-4 py-3">
                  <div className="flex items-center justify-end gap-1">
                    <button onClick={() => setEditSupplier(s)}
                      className="rounded-md p-1.5 text-muted-foreground hover:text-foreground hover:bg-muted transition-colors">
                      <Edit2 className="h-4 w-4" />
                    </button>
                    <button onClick={() => handleDelete(s)}
                      className="rounded-md p-1.5 text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </td>
              </motion.tr>
            ))}
          </tbody>
        </table>
      </div>

      <SupplierDialog
        key={editSupplier === undefined ? "closed" : editSupplier?.id ?? "new"}
        open={editSupplier !== undefined}
        onClose={() => setEditSupplier(undefined)}
        onSave={handleSave}
        initial={editSupplier ?? null}
      />
    </div>
  );
};

export default SuppliersPage;
