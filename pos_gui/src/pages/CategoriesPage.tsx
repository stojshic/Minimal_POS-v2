import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { Plus, Edit2, Trash2, X, Check, Tag } from "lucide-react";
import { inventoryApi, Category, MenuGroup } from "@/api/inventory";
import { settingsApi } from "@/api/settings";
import { useToast } from "@/hooks/use-toast";

interface CategoryForm {
  name: string;
  icon: string;
  display_order: string;
  menu_group: MenuGroup | null;
}

const emptyForm: CategoryForm = { name: "", icon: "", display_order: "0", menu_group: null };

// Restaurant mode deals in menu items (food/drink) - kitchen & bar emoji.
const RESTAURANT_ICON_CHOICES = [
  "🥗", "🍲", "🍛", "🍜", "🍝", "🍳", "🥘", "🍗", "🥩", "🍖",
  "🥓", "🧆", "🥙", "🌮", "🌯", "🫓", "🥪", "🌭", "🍔", "🍕",
  "🥟", "🍣", "🍱", "🍤", "🦐", "🐟", "🍟", "🥬",
  "🍰", "🧁", "🍩", "🍪", "🍮", "🍦", "🍨", "🥧", "🍫",
  "☕", "🍵", "🧋", "🥤", "🧃", "🥛", "💧",
  "🍺", "🍻", "🍷", "🥂", "🍸", "🍹", "🥃", "🧉", "🍾",
];

// Shop/retail mode deals in product categories, not menu items.
const SHOP_ICON_CHOICES = [
  "📦", "🛒", "🏷️", "🎁",
  "🍔", "🍕", "🥤", "🍷", "🍺", "🍫", "🍬", "🚬",
  "💡", "🔌", "🔋", "🧰", "🛠️", "🔧", "🪛", "🪚", "🧲",
  "👕", "👖", "👗", "👟", "👜", "🧢", "🧣", "🧤", "🕶️", "👛", "💍",
  "💄", "🧴", "🧼", "🧻", "🧹", "🧺", "🪣", "🧽", "🚿",
  "💊", "🩹", "🌡️", "🩺",
  "📱", "💻", "⌚", "🎧", "📷", "🖨️",
  "🐾", "🪵", "🔩",
];

function CategoryDialog({
  open, onClose, onSave, initial, isRestaurant,
}: {
  open: boolean;
  onClose: () => void;
  onSave: (data: Partial<Category>) => Promise<void>;
  initial?: Category | null;
  isRestaurant: boolean;
}) {
  const [form, setForm] = useState<CategoryForm>(
    initial
      ? { name: initial.name, icon: initial.icon || "", display_order: String(initial.display_order ?? 0), menu_group: initial.menu_group ?? null }
      : emptyForm
  );
  const [loading, setLoading] = useState(false);
  const iconChoices = isRestaurant ? RESTAURANT_ICON_CHOICES : SHOP_ICON_CHOICES;

  function set<K extends keyof CategoryForm>(field: K, value: CategoryForm[K]) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      await onSave({
        name: form.name,
        icon: form.icon,
        display_order: parseInt(form.display_order) || 0,
        menu_group: form.menu_group,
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
              {initial ? "Измени категорију" : "Нова категорија"}
            </h2>
            <button onClick={onClose} className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
              <X className="h-5 w-5" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-6 space-y-4">
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Назив *</label>
              <input value={form.name} onChange={(e) => set("name", e.target.value)} required autoFocus
                className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Икона (emoji)</label>
                <input value={form.icon} onChange={(e) => set("icon", e.target.value)} placeholder="🛒"
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors" />
              </div>
              <div className="col-span-2 -mt-1">
                <div className="flex flex-wrap gap-1 max-h-28 overflow-y-auto rounded-lg border border-border bg-secondary/50 p-2">
                  {iconChoices.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => set("icon", emoji)}
                      className={`rounded-md h-8 w-8 flex items-center justify-center text-lg transition-colors ${
                        form.icon === emoji ? "bg-primary/20 ring-1 ring-primary" : "hover:bg-muted"
                      }`}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Редослед</label>
                <input type="number" value={form.display_order} onChange={(e) => set("display_order", e.target.value)}
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors font-mono" />
              </div>
            </div>

            {isRestaurant && (
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Група менија</label>
                <div className="flex items-center gap-2 p-1 rounded-lg bg-secondary/50">
                  {([
                    { value: null, label: "—" },
                    { value: "food" as const, label: "Храна" },
                    { value: "drink" as const, label: "Пиће" },
                  ]).map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => set("menu_group", opt.value)}
                      className={`flex-1 rounded-md py-2 text-sm font-medium transition-all ${
                        form.menu_group === opt.value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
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

/** Deleting moves the items to "Bez kategorije", which normally isn't a food
 * category - and the kitchen only gets food. */
function deleteQuestion(cat: Category, isRestaurant: boolean): string {
  const question = `Обриши категорију "${cat.name}"?`;
  if (!cat.item_count) return question;
  const lines = [
    question,
    `Артикала у њој: ${cat.item_count}. Сви прелазе у „Bez kategorije“.`,
  ];
  if (isRestaurant && cat.menu_group === "food") {
    lines.push("ПАЖЊА: та јела можда више неће стизати у кухињу док их не пребаците у другу категорију хране.");
  }
  return lines.join("\n\n");
}

const CategoriesPage = () => {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [editCat, setEditCat] = useState<Category | null | undefined>(undefined);

  const { data: categories = [], isLoading } = useQuery({
    queryKey: ["categories-mgmt"],
    queryFn: () => inventoryApi.listCategories(),
    staleTime: 0, // item counts change in Залихе - the delete warning needs them current
  });

  const { data: settings } = useQuery({
    queryKey: ["settings"],
    queryFn: () => settingsApi.get(),
    staleTime: 5 * 60_000,
  });
  const isRestaurant = settings?.store_type === "restaurant";

  const createMutation = useMutation({
    mutationFn: (d: Partial<Category>) => inventoryApi.createCategory(d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["categories-mgmt"] }); qc.invalidateQueries({ queryKey: ["categories"] }); toast({ description: "Категорија додата" }); },
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка при додавању" }),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, d }: { id: number; d: Partial<Category> }) => inventoryApi.updateCategory(id, d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["categories-mgmt"] }); qc.invalidateQueries({ queryKey: ["categories"] }); toast({ description: "Категорија измењена" }); },
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка при измени" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => inventoryApi.deleteCategory(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["categories-mgmt"] }); qc.invalidateQueries({ queryKey: ["categories"] }); toast({ description: "Категорија обрисана" }); },
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка при брисању" }),
  });

  async function handleSave(data: Partial<Category>) {
    if (editCat === null) await createMutation.mutateAsync(data);
    else if (editCat) await updateMutation.mutateAsync({ id: editCat.id, d: data });
  }

  function handleDelete(cat: Category) {
    if (!confirm(deleteQuestion(cat, isRestaurant))) return;
    deleteMutation.mutate(cat.id);
  }

  return (
    <div className="flex flex-col h-[calc(100vh-var(--topbar-h,48px))] overflow-hidden p-4 lg:p-6 gap-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground font-display">Категорије</h1>
          <p className="text-sm text-muted-foreground">{categories.length} категорија</p>
        </div>
        <button
          onClick={() => setEditCat(null)}
          className="flex items-center gap-2 rounded-lg gradient-primary px-4 py-2.5 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all touch-target glow-primary"
        >
          <Plus className="h-4 w-4" />
          Нова категорија
        </button>
      </div>

      <div className="flex-1 overflow-auto rounded-xl border border-border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-secondary/50 sticky top-0">
            <tr>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground">Икона</th>
              <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground">Назив</th>
              <th className="text-right px-4 py-3 text-xs font-medium text-muted-foreground hidden sm:table-cell">Редослед</th>
              <th className="px-4 py-3 w-20"></th>
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr><td colSpan={4} className="text-center py-8 text-muted-foreground text-sm">Учитавање...</td></tr>
            )}
            {!isLoading && categories.length === 0 && (
              <tr>
                <td colSpan={4}>
                  <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
                    <Tag className="h-12 w-12 mb-3 opacity-30" />
                    <p className="text-sm">Нема категорија</p>
                  </div>
                </td>
              </tr>
            )}
            {categories.map((cat, idx) => (
              <motion.tr
                key={cat.id}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: idx * 0.03 }}
                className="border-t border-border hover:bg-secondary/30 transition-colors"
              >
                <td className="px-4 py-3 text-xl">{cat.icon || "—"}</td>
                <td className="px-4 py-3 font-medium text-foreground">
                  <span className="flex items-center gap-1.5">
                    {cat.name}
                    {cat.menu_group === "food" && (
                      <span className="bg-primary/15 text-primary text-[10px] rounded px-1.5 py-0.5">Храна</span>
                    )}
                    {cat.menu_group === "drink" && (
                      <span className="bg-primary/15 text-primary text-[10px] rounded px-1.5 py-0.5">Пиће</span>
                    )}
                  </span>
                </td>
                <td className="px-4 py-3 text-right text-muted-foreground font-mono hidden sm:table-cell">{cat.display_order ?? 0}</td>
                <td className="px-4 py-3">
                  <div className="flex items-center justify-end gap-1">
                    <button onClick={() => setEditCat(cat)}
                      className="rounded-md p-1.5 text-muted-foreground hover:text-foreground hover:bg-muted transition-colors">
                      <Edit2 className="h-4 w-4" />
                    </button>
                    <button onClick={() => handleDelete(cat)}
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

      <CategoryDialog
        key={editCat?.id ?? "new"}
        open={editCat !== undefined}
        onClose={() => setEditCat(undefined)}
        onSave={handleSave}
        initial={editCat ?? null}
        isRestaurant={isRestaurant}
      />
    </div>
  );
};

export default CategoriesPage;
