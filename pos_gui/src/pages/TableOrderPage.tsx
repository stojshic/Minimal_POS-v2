import { useEffect, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowLeft, Minus, Plus, Trash2, Receipt, ShoppingCart } from "lucide-react";
import { SearchBar } from "@/components/pos/SearchBar";
import { CategoryTabs } from "@/components/pos/CategoryTabs";
import { ProductGrid } from "@/components/pos/ProductGrid";
import { PaymentDialog } from "@/components/pos/PaymentDialog";
import { inventoryApi, Category, InventoryItem } from "@/api/inventory";
import { tablesApi, TablePayment } from "@/api/tables";
import { Product } from "@/data/products";
import { useToast } from "@/hooks/use-toast";

function toProduct(item: InventoryItem, catIconMap: Record<number, string>): Product {
  return {
    id: String(item.id),
    name: item.item,
    price: item.price,
    barcode: item.barcode || "",
    category: String(item.category_id ?? "ostalo"),
    icon: (item.category_id && catIconMap[item.category_id]) || "🏷️",
    stock: item.quantity,
  };
}

const TableOrderPage = () => {
  const { tableId } = useParams<{ tableId: string }>();
  const id = Number(tableId);
  const navigate = useNavigate();
  const { toast } = useToast();
  const qc = useQueryClient();

  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const { data: order, isLoading: orderLoading } = useQuery({
    queryKey: ["table-order", id],
    queryFn: () => tablesApi.getOrder(id),
    refetchInterval: 4000, // another cashier/waiter could be adding to the same table
  });

  const { data: categoriesRaw = [] } = useQuery({
    queryKey: ["categories"],
    queryFn: () => inventoryApi.listCategories(),
  });

  const { data: inventoryData } = useQuery({
    queryKey: ["inventory", search, categoryId],
    queryFn: () => inventoryApi.list({ q: search, category_id: categoryId, per_page: 200 }),
    placeholderData: (prev: any) => prev,
  });

  const catIconMap: Record<number, string> = Object.fromEntries(
    categoriesRaw.map((c: Category) => [c.id, c.icon || ""])
  );
  const products = (inventoryData?.items ?? []).map((item) => toProduct(item, catIconMap));
  const apiCategories = [
    { id: "all", name: "Све", icon: "🏪", display_order: -1 },
    ...categoriesRaw
      .filter((c: Category) => c.icon)
      .map((c: Category) => ({ id: String(c.id), name: c.name, icon: c.icon || "📦", display_order: c.display_order ?? 0 })),
  ];

  const invalidateOrder = () => {
    qc.invalidateQueries({ queryKey: ["table-order", id] });
    // So the floor plan's occupied/total status is correct the instant you navigate back,
    // instead of waiting for its own background poll (refetchInterval) to tick.
    qc.invalidateQueries({ queryKey: ["restaurant-tables-status"] });
  };
  const onErr = (e: any, fallback: string) =>
    toast({ variant: "destructive", description: e?.response?.data?.detail || fallback });

  const addMutation = useMutation({
    mutationFn: (item: Product) => tablesApi.addOrderItem(id, Number(item.id), 1),
    onSuccess: invalidateOrder,
    onError: (e: any) => onErr(e, "Грешка при додавању"),
  });
  const qtyMutation = useMutation({
    mutationFn: ({ orderId, quantity }: { orderId: number; quantity: number }) =>
      tablesApi.updateOrderItem(orderId, quantity),
    onSuccess: invalidateOrder,
    onError: (e: any) => onErr(e, "Грешка при измени количине"),
  });
  const removeMutation = useMutation({
    mutationFn: (orderId: number) => tablesApi.removeOrderItem(orderId),
    onSuccess: invalidateOrder,
    onError: (e: any) => onErr(e, "Грешка при брисању"),
  });
  const closeMutation = useMutation({
    mutationFn: (payment: TablePayment) => tablesApi.close(id, payment),
    onSuccess: () => {
      toast({ description: "Рачун наплаћен, сто је ослобођен" });
      qc.invalidateQueries({ queryKey: ["restaurant-tables-status"] });
      navigate("/");
    },
    onError: (e: any) => onErr(e, "Грешка при наплати"),
  });

  useEffect(() => {
    searchRef.current?.focus();
  }, [id]);

  function handleCategorySelect(catId: string) {
    setCategoryId(catId === "all" ? null : Number(catId));
  }

  function handleSearchKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Enter" || !search.trim()) return;
    const first = products[0];
    if (!first) return;
    addMutation.mutate(first);
    setSearch("");
    searchRef.current?.focus();
  }

  async function handlePay(payment: TablePayment) {
    await closeMutation.mutateAsync(payment);
  }

  const items = order?.items ?? [];
  const total = order?.total ?? 0;

  function fmt(n: number) {
    return n.toLocaleString("sr-RS", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  return (
    <div className="flex h-[calc(100vh-48px)] overflow-hidden">
      <div className="flex-1 flex flex-col overflow-hidden p-4 gap-3">
        <div className="flex items-center gap-3">
          <button
            onClick={() => navigate("/")}
            className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm font-medium text-muted-foreground hover:bg-muted transition-colors touch-target"
          >
            <ArrowLeft className="h-4 w-4" />
            Столови
          </button>
          <h1 className="text-lg font-bold text-foreground font-display">Сто #{id}</h1>
        </div>

        <SearchBar value={search} onChange={setSearch} inputRef={searchRef} onKeyDown={handleSearchKey} />
        <CategoryTabs active={categoryId === null ? "all" : String(categoryId)} onSelect={handleCategorySelect} categories={apiCategories} />

        <div className="flex-1 overflow-auto">
          <ProductGrid products={products} onAddToCart={(p) => addMutation.mutate(p)} />
        </div>
      </div>

      <div className="flex h-full w-80 flex-col border-l border-border bg-card shrink-0">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="flex items-center gap-2">
            <ShoppingCart className="h-5 w-5 text-primary" />
            <h2 className="font-display font-semibold text-foreground">Поручено</h2>
          </div>
        </div>

        <div className="flex-1 overflow-auto px-3 py-2 space-y-2">
          {orderLoading && <p className="text-sm text-muted-foreground text-center py-8">Учитавање...</p>}
          {!orderLoading && items.length === 0 && (
            <p className="text-sm text-muted-foreground text-center py-8">Сто је празан. Додај артикле са леве стране.</p>
          )}
          <AnimatePresence>
            {items.map((it) => (
              <motion.div
                key={it.id}
                initial={{ opacity: 0, x: 10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 10 }}
                className="rounded-lg border border-border bg-secondary/30 p-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-sm font-medium text-foreground leading-tight">{it.item_name}</span>
                  <button onClick={() => removeMutation.mutate(it.id)} className="text-muted-foreground hover:text-destructive transition-colors shrink-0">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                {it.notes && <p className="text-xs text-muted-foreground mt-0.5">{it.notes}</p>}
                <div className="flex items-center justify-between mt-1.5">
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => qtyMutation.mutate({ orderId: it.id, quantity: it.quantity - 1 })}
                      className="rounded-md bg-muted p-1 text-foreground hover:bg-muted/70 transition-colors touch-target"
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <span className="w-6 text-center text-sm font-mono">{it.quantity}</span>
                    <button
                      onClick={() => qtyMutation.mutate({ orderId: it.id, quantity: it.quantity + 1 })}
                      className="rounded-md bg-muted p-1 text-foreground hover:bg-muted/70 transition-colors touch-target"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>
                  <span className="font-mono text-sm font-bold text-primary">{fmt(it.total_price)}</span>
                </div>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>

        <div className="border-t border-border p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-muted-foreground">Укупно</span>
            <span className="text-xl font-bold text-foreground font-mono">{fmt(total)} РСД</span>
          </div>
          <button
            onClick={() => setPaymentOpen(true)}
            disabled={items.length === 0}
            className="w-full flex items-center justify-center gap-2 rounded-lg gradient-primary py-3 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all disabled:opacity-30 touch-target glow-primary"
          >
            <Receipt className="h-4 w-4" />
            Наплати и ослободи сто
          </button>
        </div>
      </div>

      <PaymentDialog open={paymentOpen} total={total} onClose={() => setPaymentOpen(false)} onConfirm={handlePay} />
    </div>
  );
};

export default TableOrderPage;
