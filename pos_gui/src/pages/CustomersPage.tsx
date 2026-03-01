import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { UserPlus, Edit2, Trash2, X, Check, Users, Search, Building2, User } from "lucide-react";
import { customersApi, Customer } from "@/api/customers";
import { useToast } from "@/hooks/use-toast";

interface CustomerForm {
  name: string;
  company_name: string;
  pib: string;
  jmbg: string;
  address: string;
  city: string;
  postal_code: string;
  phone: string;
  email: string;
  is_company: boolean;
  notes: string;
}

const emptyForm: CustomerForm = {
  name: "", company_name: "", pib: "", jmbg: "",
  address: "", city: "", postal_code: "",
  phone: "", email: "", is_company: false, notes: "",
};

function CustomerDialog({
  open, onClose, onSave, initial,
}: {
  open: boolean;
  onClose: () => void;
  onSave: (data: Omit<Customer, "id" | "created_at">) => Promise<void>;
  initial?: Customer | null;
}) {
  const [form, setForm] = useState<CustomerForm>(
    initial
      ? {
          name: initial.name,
          company_name: initial.company_name || "",
          pib: initial.pib || "",
          jmbg: initial.jmbg || "",
          address: initial.address || "",
          city: initial.city || "",
          postal_code: initial.postal_code || "",
          phone: initial.phone || "",
          email: initial.email || "",
          is_company: initial.is_company || false,
          notes: initial.notes || "",
        }
      : emptyForm
  );
  const [loading, setLoading] = useState(false);

  function set<K extends keyof CustomerForm>(field: K, value: CustomerForm[K]) {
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
              {initial ? "Измени купца" : "Нови купац"}
            </h2>
            <button onClick={onClose} className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
              <X className="h-5 w-5" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-auto flex-1">
            {/* Type toggle */}
            <div className="flex items-center gap-3 p-3 rounded-lg bg-secondary/50">
              <button
                type="button"
                onClick={() => set("is_company", false)}
                className={`flex-1 flex items-center justify-center gap-2 rounded-lg py-2 text-sm font-medium transition-all ${!form.is_company ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
              >
                <User className="h-4 w-4" /> Физичко лице
              </button>
              <button
                type="button"
                onClick={() => set("is_company", true)}
                className={`flex-1 flex items-center justify-center gap-2 rounded-lg py-2 text-sm font-medium transition-all ${form.is_company ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
              >
                <Building2 className="h-4 w-4" /> Правно лице
              </button>
            </div>

            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Назив / Пуно ime *</label>
              <input value={form.name} onChange={(e) => set("name", e.target.value)} required autoFocus
                className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors" />
            </div>

            {form.is_company && (
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Назив фирме</label>
                <input value={form.company_name} onChange={(e) => set("company_name", e.target.value)}
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors" />
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              {form.is_company ? (
                <div>
                  <label className="text-xs text-muted-foreground mb-1 block">ПИБ</label>
                  <input value={form.pib} onChange={(e) => set("pib", e.target.value)}
                    className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors font-mono" />
                </div>
              ) : (
                <div>
                  <label className="text-xs text-muted-foreground mb-1 block">ЈМБГ</label>
                  <input value={form.jmbg} onChange={(e) => set("jmbg", e.target.value)}
                    className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors font-mono" />
                </div>
              )}
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Телефон</label>
                <input value={form.phone} onChange={(e) => set("phone", e.target.value)}
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors" />
              </div>
            </div>

            <div>
              <label className="text-xs text-muted-foreground mb-1 block">E-mail</label>
              <input type="email" value={form.email} onChange={(e) => set("email", e.target.value)}
                className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors" />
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

const CustomersPage = () => {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [editCustomer, setEditCustomer] = useState<Customer | null | undefined>(undefined);
  const [search, setSearch] = useState("");

  const { data: customers = [], isLoading } = useQuery({
    queryKey: ["customers", search],
    queryFn: () => customersApi.list(search || undefined),
    placeholderData: (prev: any) => prev,
  });

  const createMutation = useMutation({
    mutationFn: (d: Omit<Customer, "id" | "created_at">) => customersApi.create(d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["customers"] }); toast({ description: "Купац додат" }); },
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка при додавању" }),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, d }: { id: number; d: Omit<Customer, "id" | "created_at"> }) => customersApi.update(id, d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["customers"] }); toast({ description: "Купац измењен" }); },
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка при измени" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => customersApi.delete(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["customers"] }); toast({ description: "Купац обрисан" }); },
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка при брисању" }),
  });

  async function handleSave(data: Omit<Customer, "id" | "created_at">) {
    if (editCustomer === null) await createMutation.mutateAsync(data);
    else if (editCustomer) await updateMutation.mutateAsync({ id: editCustomer.id, d: data });
  }

  function handleDelete(c: Customer) {
    if (!confirm(`Обриши купца "${c.name}"?`)) return;
    deleteMutation.mutate(c.id);
  }

  return (
    <div className="flex flex-col h-[calc(100vh-48px)] overflow-hidden p-4 lg:p-6 gap-4">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground font-display">Купци</h1>
          <p className="text-sm text-muted-foreground">{customers.length} купаца</p>
        </div>
        <button
          onClick={() => setEditCustomer(null)}
          className="flex items-center gap-2 rounded-lg gradient-primary px-4 py-2.5 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all touch-target glow-primary"
        >
          <UserPlus className="h-4 w-4" />
          Нови купац
        </button>
      </div>

      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Претрага по имену или фирми..."
          className="w-full rounded-lg border border-border bg-card pl-10 pr-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors touch-target"
        />
      </div>

      <div className="flex-1 overflow-auto rounded-xl border border-border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-secondary/50 sticky top-0">
            <tr>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground">Назив</th>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground hidden sm:table-cell">ПИБ / ЈМБГ</th>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground hidden md:table-cell">Место</th>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground hidden lg:table-cell">Телефон</th>
              <th className="px-4 py-3 w-20"></th>
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr><td colSpan={5} className="text-center py-8 text-muted-foreground text-sm">Учитавање...</td></tr>
            )}
            {!isLoading && customers.length === 0 && (
              <tr>
                <td colSpan={5}>
                  <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
                    <Users className="h-12 w-12 mb-3 opacity-30" />
                    <p className="text-sm">Нема купаца</p>
                  </div>
                </td>
              </tr>
            )}
            {customers.map((c, idx) => (
              <motion.tr
                key={c.id}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: idx * 0.02 }}
                className="border-t border-border hover:bg-secondary/30 transition-colors"
              >
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <div className={`h-7 w-7 rounded-full flex items-center justify-center shrink-0 ${c.is_company ? "bg-primary/20" : "bg-secondary"}`}>
                      {c.is_company ? <Building2 className="h-3.5 w-3.5 text-primary" /> : <User className="h-3.5 w-3.5 text-muted-foreground" />}
                    </div>
                    <div>
                      <p className="font-medium text-foreground">{c.name}</p>
                      {c.company_name && <p className="text-xs text-muted-foreground">{c.company_name}</p>}
                    </div>
                  </div>
                </td>
                <td className="px-4 py-3 font-mono text-xs text-muted-foreground hidden sm:table-cell">
                  {c.pib || c.jmbg || "—"}
                </td>
                <td className="px-4 py-3 text-muted-foreground hidden md:table-cell">{c.city || "—"}</td>
                <td className="px-4 py-3 font-mono text-xs text-muted-foreground hidden lg:table-cell">{c.phone || "—"}</td>
                <td className="px-4 py-3">
                  <div className="flex items-center justify-end gap-1">
                    <button onClick={() => setEditCustomer(c)}
                      className="rounded-md p-1.5 text-muted-foreground hover:text-foreground hover:bg-muted transition-colors">
                      <Edit2 className="h-4 w-4" />
                    </button>
                    <button onClick={() => handleDelete(c)}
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

      <CustomerDialog
        key={editCustomer?.id ?? "new"}
        open={editCustomer !== undefined}
        onClose={() => setEditCustomer(undefined)}
        onSave={handleSave}
        initial={editCustomer ?? null}
      />
    </div>
  );
};

export default CustomersPage;
