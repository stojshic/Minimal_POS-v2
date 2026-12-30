import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { UserPlus, Edit2, Trash2, X, Check, Users, Shield } from "lucide-react";
import { usersApi } from "@/api/users";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { useFeatures } from "@/hooks/useFeatures";
import { suggestUsername } from "@/lib/suggestUsername";

interface UserForm {
  username: string;
  full_name: string;
  role: string;
  password: string;
  pin: string;
}

const emptyForm: UserForm = { username: "", full_name: "", role: "cashier", password: "", pin: "" };

function UserDialog({
  open, onClose, onSave, editId, initial, takenUsernames,
}: {
  open: boolean;
  onClose: () => void;
  onSave: (id: number | null, data: any) => Promise<void>;
  editId: number | null;
  initial: any | null;
  takenUsernames: string[];
}) {
  const [form, setForm] = useState<UserForm>(
    initial
      ? { username: initial.username, full_name: initial.full_name, role: initial.role, password: "", pin: "" }
      : emptyForm
  );
  // An existing username, or one typed by hand, is never replaced by a suggestion.
  const [usernameTouched, setUsernameTouched] = useState(!!editId);
  const [clearPin, setClearPin] = useState(false);
  const [loading, setLoading] = useState(false);

  function set(field: keyof UserForm, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  function setFullName(value: string) {
    setForm((prev) => ({
      ...prev,
      full_name: value,
      username: usernameTouched ? prev.username : suggestUsername(value, takenUsernames),
    }));
  }

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const data: any = { username: form.username, full_name: form.full_name, role: form.role };
      if (!editId) { data.password = form.password; }
      else if (form.password) { data.password = form.password; }
      if (form.pin) data.pin = form.pin;
      else if (clearPin) data.pin = "";
      await onSave(editId, data);
      onClose();
    } finally {
      setLoading(false);
    }
  }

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
          className="w-full max-w-md rounded-2xl border border-border bg-card shadow-card overflow-hidden"
        >
          <div className="flex items-center justify-between border-b border-border px-6 py-4">
            <h2 className="text-lg font-bold text-foreground font-display">
              {editId ? "Измени корисника" : "Нови корисник"}
            </h2>
            <button onClick={onClose} className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
              <X className="h-5 w-5" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-6 space-y-4">
            <div>
              <label htmlFor="user-full-name" className="text-xs text-muted-foreground mb-1 block">Пуно име</label>
              <input id="user-full-name" value={form.full_name} onChange={(e) => setFullName(e.target.value)} autoFocus autoComplete="off"
                className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors" />
            </div>
            <div>
              <label htmlFor="user-username" className="text-xs text-muted-foreground mb-1 block">Корисничко име *</label>
              <input id="user-username" value={form.username} required autoComplete="off" autoCapitalize="none" spellCheck={false}
                onChange={(e) => { setUsernameTouched(e.target.value !== ""); set("username", e.target.value); }}
                className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Улога</label>
              <select value={form.role} onChange={(e) => set("role", e.target.value)}
                className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors">
                <option value="cashier">Касир</option>
                <option value="admin">Администратор</option>
              </select>
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">
                {editId ? "Нова лозинка (оставити празно = без измене)" : "Лозинка *"}
              </label>
              <input type="password" value={form.password} onChange={(e) => set("password", e.target.value)}
                required={!editId}
                className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors" />
            </div>

            {form.role !== "admin" && (
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">
                  ПИН за брзу пријаву (опционо, 1-8 цифара)
                  {editId && initial?.has_pin && !form.pin && !clearPin && (
                    <span className="text-success"> · постављен</span>
                  )}
                </label>
                <input
                  type="password" inputMode="numeric" pattern="[0-9]*"
                  value={form.pin}
                  onChange={(e) => { set("pin", e.target.value.replace(/\D/g, "").slice(0, 8)); setClearPin(false); }}
                  placeholder={editId ? "Оставити празно = без измене" : "нпр. 1234"}
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors font-mono"
                />
                {editId && initial?.has_pin && (
                  <label className="flex items-center gap-2 mt-1.5 text-xs text-muted-foreground cursor-pointer">
                    <input type="checkbox" checked={clearPin}
                      onChange={(e) => { setClearPin(e.target.checked); if (e.target.checked) set("pin", ""); }}
                      className="h-3.5 w-3.5 rounded border-border accent-destructive" />
                    Уклони ПИН
                  </label>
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

const UsersPage = () => {
  const { toast } = useToast();
  const { user: me } = useAuth();
  const { features } = useFeatures();
  const qc = useQueryClient();
  const [editId, setEditId] = useState<number | null | undefined>(undefined);

  const { data: users = [], isLoading } = useQuery({
    queryKey: ["users"],
    queryFn: () => usersApi.list(),
  });

  // No free first cashier - a license without multi_cashier is genuinely
  // single-user (admin-only), matching the backend's own check.
  const canAddCashier = features.multi_cashier;

  const createMutation = useMutation({
    mutationFn: (d: any) => usersApi.create(d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["users"] }); toast({ description: "Корисник додат" }); },
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка" }),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, d }: { id: number; d: any }) => usersApi.update(id, d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["users"] }); toast({ description: "Корисник измењен" }); },
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => usersApi.delete(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["users"] }); toast({ description: "Корисник обрисан" }); },
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка" }),
  });

  async function handleSave(id: number | null, data: any) {
    if (id === null) await createMutation.mutateAsync(data);
    else await updateMutation.mutateAsync({ id, d: data });
  }

  function handleDelete(u: any) {
    if (u.id === me?.id) { toast({ variant: "destructive", description: "Не можете обрисати сопствени налог" }); return; }
    if (!confirm(`Обриши корисника "${u.username}"?`)) return;
    deleteMutation.mutate(u.id);
  }

  return (
    <div className="flex flex-col h-[calc(100vh-var(--topbar-h,48px))] overflow-hidden p-4 lg:p-6 gap-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground font-display">Корисници</h1>
          <p className="text-sm text-muted-foreground">
            Управљање налозима
            {!canAddCashier && " · Додатни касири захтевају \"Мулти-касир\" додатак"}
          </p>
        </div>
        <button
          onClick={() => setEditId(null)}
          title={!canAddCashier ? "Можете додати још само администраторски налог без \"Мулти-касир\" додатка" : undefined}
          className="flex items-center gap-2 rounded-lg gradient-primary px-4 py-2.5 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all touch-target glow-primary"
        >
          <UserPlus className="h-4 w-4" />
          Нови корисник
        </button>
      </div>

      <div className="flex-1 overflow-auto rounded-xl border border-border bg-card">
        {isLoading && (
          <div className="flex items-center justify-center py-16 text-muted-foreground text-sm">Учитавање...</div>
        )}
        {!isLoading && users.length === 0 && (
          <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
            <Users className="h-12 w-12 mb-3 opacity-30" />
            <p className="text-sm">Нема корисника</p>
          </div>
        )}
        <div className="divide-y divide-border">
          {users.map((u: any, idx: number) => (
            <motion.div
              key={u.id}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: idx * 0.05 }}
              className="flex items-center gap-4 px-6 py-4 hover:bg-secondary/30 transition-colors"
            >
              <div className="h-10 w-10 rounded-full gradient-primary flex items-center justify-center shrink-0">
                <span className="text-sm font-bold text-primary-foreground">
                  {(u.full_name || u.username || "?").charAt(0).toUpperCase()}
                </span>
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-medium text-foreground truncate">{u.full_name || u.username}</p>
                <p className="text-sm text-muted-foreground font-mono">@{u.username}</p>
              </div>
              <div className="flex items-center gap-2">
                <span className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${u.role === "admin" ? "bg-primary/20 text-primary" : "bg-secondary text-muted-foreground"}`}>
                  {u.role === "admin" && <Shield className="h-3 w-3" />}
                  {u.role === "admin" ? "Admin" : "Касир"}
                </span>
                <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${u.is_active !== false ? "bg-success/20 text-success" : "bg-muted text-muted-foreground"}`}>
                  {u.is_active !== false ? "Активан" : "Неактиван"}
                </span>
                {u.has_pin && (
                  <span className="rounded-full bg-amber-500/15 text-amber-500 px-2.5 py-1 text-xs font-medium">
                    ПИН
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button onClick={() => setEditId(u.id)}
                  className="rounded-md p-1.5 text-muted-foreground hover:text-foreground hover:bg-muted transition-colors">
                  <Edit2 className="h-4 w-4" />
                </button>
                <button onClick={() => handleDelete(u)}
                  className="rounded-md p-1.5 text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors">
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </motion.div>
          ))}
        </div>
      </div>

      <UserDialog
        key={editId === undefined ? "closed" : editId ?? "new"}
        open={editId !== undefined}
        onClose={() => setEditId(undefined)}
        onSave={handleSave}
        editId={editId ?? null}
        takenUsernames={users.map((u: any) => u.username)}
        initial={editId ? users.find((u: any) => u.id === editId) ?? null : null}
      />
    </div>
  );
};

export default UsersPage;
