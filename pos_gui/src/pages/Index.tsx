import { useState, useEffect, useCallback, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCart } from "@/hooks/useCart";
import { SearchBar } from "@/components/pos/SearchBar";
import { CategoryTabs } from "@/components/pos/CategoryTabs";
import { ProductGrid } from "@/components/pos/ProductGrid";
import { CartPanel } from "@/components/pos/CartPanel";
import { PaymentDialog } from "@/components/pos/PaymentDialog";
import { ShoppingCart, X, Receipt } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { inventoryApi, InventoryItem, Category, TopSellerItem } from "@/api/inventory";
import { settingsApi, DEFAULT_POS_PREFERENCES } from "@/api/settings";
import { salesApi, Payment, SaleResult } from "@/api/sales";
import { useToast } from "@/hooks/use-toast";
import { Product } from "@/data/products";
import { CartItem } from "@/hooks/useCart";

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

interface SaleReceipt {
  saleId: number;
  items: CartItem[];
  total: number;
  payment: Payment;
  change: number;
}

function SaleReceiptDialog({ receipt, onClose }: { receipt: SaleReceipt | null; onClose: () => void }) {
  const { data: posPrefs } = useQuery({
    queryKey: ["pos-preferences"],
    queryFn: () => settingsApi.getPosPreferences(),
  });

  useEffect(() => {
    if (!receipt) return;
    const ms = posPrefs?.receipt_close_ms ?? DEFAULT_POS_PREFERENCES.receipt_close_ms;
    if (ms === 0) return;
    const t = setTimeout(onClose, ms);
    return () => clearTimeout(t);
  }, [receipt, onClose, posPrefs]);

  if (!receipt) return null;
  function fmt(n: number) {
    return n.toLocaleString("sr-RS", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  const methodLabel = receipt.payment.payment_type === "cash" ? "Готовина" : receipt.payment.payment_type === "card" ? "Картица" : "Комбо";
  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm p-4"
        onClick={onClose}
      >
        <motion.div
          initial={{ scale: 0.9, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.9, opacity: 0 }}
          transition={{ type: "spring", bounce: 0.2 }}
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-md rounded-2xl border border-border bg-card shadow-card overflow-hidden"
        >
          <div className="flex items-center justify-between border-b border-border px-6 py-4">
            <h2 className="text-lg font-bold text-foreground font-display flex items-center gap-2">
              <Receipt className="h-5 w-5 text-success" />
              Рачун #{receipt.saleId}
            </h2>
            <button onClick={onClose} className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="px-6 py-4 space-y-2 max-h-[50vh] overflow-y-auto">
            {receipt.items.map((item, idx) => (
              <div key={idx} className="flex items-center justify-between text-sm">
                <div className="flex-1 min-w-0">
                  <span className="text-foreground font-medium truncate block">{item.product.name}</span>
                  <span className="text-muted-foreground text-xs">{item.quantity} × {fmt(item.product.price)} РСД</span>
                </div>
                <span className="font-mono font-medium text-foreground ml-3">{fmt(item.quantity * item.product.price)} РСД</span>
              </div>
            ))}
          </div>

          <div className="border-t border-border px-6 py-4 space-y-2">
            <div className="flex justify-between text-sm text-muted-foreground">
              <span>Начин плаћања</span>
              <span>{methodLabel}</span>
            </div>
            {receipt.payment.amount_tendered != null && receipt.payment.amount_tendered > 0 && (
              <div className="flex justify-between text-sm text-muted-foreground">
                <span>Примљено</span>
                <span className="font-mono">{fmt(receipt.payment.amount_tendered)} РСД</span>
              </div>
            )}
            {receipt.change > 0 && (
              <div className="flex justify-between text-sm font-medium text-success">
                <span>Кусур</span>
                <span className="font-mono">{fmt(receipt.change)} РСД</span>
              </div>
            )}
            <div className="flex justify-between text-base font-bold text-foreground pt-1 border-t border-border">
              <span>Укупно</span>
              <span className="font-mono">{fmt(receipt.total)} РСД</span>
            </div>
          </div>

          <div className="px-6 pb-6">
            <button
              onClick={onClose}
              className="w-full touch-target rounded-lg gradient-primary py-3 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all glow-primary"
            >
              Затвори
            </button>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

const TOP_SELLERS_TAB = "top-sellers";

const Index = () => {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<SaleReceipt | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const cart = useCart();

  const [activeTab, setActiveTab] = useState(TOP_SELLERS_TAB);

  const isTopSellers = activeTab === TOP_SELLERS_TAB && !search;

  const { data: categoriesRaw = [] } = useQuery({
    queryKey: ["categories"],
    queryFn: () => inventoryApi.listCategories(),
  });

  const { data: inventoryData } = useQuery({
    queryKey: ["inventory", search, categoryId],
    queryFn: () =>
      inventoryApi.list({ q: search, category_id: categoryId, per_page: 200 }),
    placeholderData: (prev: any) => prev,
    enabled: !isTopSellers,
  });

  const { data: indexPosPrefs } = useQuery({
    queryKey: ["pos-preferences"],
    queryFn: () => settingsApi.getPosPreferences(),
  });
  const topSellersLimit = indexPosPrefs?.top_sellers_limit ?? DEFAULT_POS_PREFERENCES.top_sellers_limit;

  const { data: topSellersData = [] } = useQuery({
    queryKey: ["top-sellers-items", topSellersLimit],
    queryFn: () => inventoryApi.getTopSellersItems(30, topSellersLimit),
    enabled: isTopSellers,
    staleTime: 60_000,
  });

  const { data: pinnedData } = useQuery({
    queryKey: ["top-sellers-pinned"],
    queryFn: () => inventoryApi.getPinnedTopSellers(),
  });

  const pinnedIds = new Set<number>(pinnedData?.pinned_ids ?? []);

  const catIconMap: Record<number, string> = Object.fromEntries(
    categoriesRaw.map((c: Category) => [c.id, c.icon || ""])
  );

  function topSellerToProduct(item: TopSellerItem): Product {
    return {
      id: String(item.item_id),
      name: item.item,
      price: item.price,
      barcode: item.barcode || "",
      category: String(item.category_id ?? "ostalo"),
      icon: (item.category_id && catIconMap[item.category_id]) || "🏷️",
      stock: item.quantity,
    };
  }

  function sortPinnedFirst(items: Product[]): Product[] {
    const pinned = items.filter((p) => pinnedIds.has(Number(p.id)));
    const rest = items.filter((p) => !pinnedIds.has(Number(p.id)));
    return [...pinned, ...rest];
  }

  const rawProducts = isTopSellers
    ? topSellersData.map(topSellerToProduct)
    : (inventoryData?.items ?? []).map((item) => toProduct(item, catIconMap));

  const products = sortPinnedFirst(rawProducts);

  const apiCategories = [
    { id: TOP_SELLERS_TAB, name: "Најпродаваније", icon: "🔥", display_order: -2 },
    { id: "all", name: "Све", icon: "🏪", display_order: -1 },
    ...categoriesRaw
      .filter((c: Category) => c.icon)
      .map((c: Category) => ({
        id: String(c.id),
        name: c.name,
        icon: c.icon || "📦",
        display_order: c.display_order ?? 0,
      })),
  ];

  async function handleTogglePin(productId: number) {
    const current = pinnedData?.pinned_ids ?? [];
    const newIds = current.includes(productId)
      ? current.filter((id) => id !== productId)
      : [...current, productId];
    await inventoryApi.setPinnedTopSellers(newIds);
    queryClient.invalidateQueries({ queryKey: ["top-sellers-pinned"] });
    queryClient.invalidateQueries({ queryKey: ["top-sellers-items"] });
  }

  function handleCategorySelect(id: string) {
    setActiveTab(id);
    setCategoryId(id === "all" || id === TOP_SELLERS_TAB ? null : Number(id));
  }

  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === "INPUT") return;
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const handleSearchKey = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key !== "Enter" || !search.trim()) return;
      const first = products[0];
      if (!first) return;
      cart.addItem(first);
      setSearch("");
      toast({ description: `Dodat: ${first.name}`, duration: 1500 });
      searchRef.current?.focus();
    },
    [search, products, cart, toast]
  );

  async function handleConfirm(payment: Payment) {
    const saleItems = cart.items.map((i) => ({
      id: Number(i.product.id),
      quantity: i.quantity,
    }));
    const cartSnapshot = [...cart.items];
    const totalSnapshot = cart.total;
    try {
      const result: SaleResult = await salesApi.process(saleItems, payment);
      cart.clearCart();
      // So items just sold immediately count toward "top sellers" instead of
      // waiting out the query's staleTime.
      queryClient.invalidateQueries({ queryKey: ["top-sellers-items"] });
      const change = payment.change_given ?? 0;
      setLastReceipt({ saleId: result.sale_id, items: cartSnapshot, total: totalSnapshot, payment, change });
    } catch (err: any) {
      toast({
        variant: "destructive",
        description: err?.response?.data?.detail || "Greška pri prodaji",
      });
      throw err;
    }
  }

  return (
    <div className="flex h-[calc(100vh-var(--topbar-h,48px))] overflow-hidden">
      <div className="flex-1 flex flex-col overflow-hidden p-4 gap-4">
        <SearchBar
          value={search}
          onChange={setSearch}
          inputRef={searchRef}
          onKeyDown={handleSearchKey}
        />
        <CategoryTabs
          active={activeTab}
          onSelect={handleCategorySelect}
          categories={apiCategories}
        />
        <div className="flex-1 overflow-y-auto pr-1">
          <ProductGrid
            products={products}
            onAddToCart={cart.addItem}
            showPinButton={true}
            pinnedIds={pinnedIds}
            onTogglePin={handleTogglePin}
          />
        </div>
      </div>

      <div className="hidden lg:block w-[380px]">
        <CartPanel
          items={cart.items}
          total={cart.total}
          itemCount={cart.itemCount}
          onUpdateQuantity={cart.updateQuantity}
          onRemoveItem={cart.removeItem}
          onClearCart={cart.clearCart}
          onCheckout={() => setPaymentOpen(true)}
        />
      </div>

      <div className="lg:hidden fixed bottom-4 right-4 z-40">
        <motion.button
          whileTap={{ scale: 0.9 }}
          onClick={() => setMobileCartOpen(true)}
          className="relative rounded-full gradient-primary p-4 shadow-lg glow-primary"
        >
          <ShoppingCart className="h-6 w-6 text-primary-foreground" />
          {cart.itemCount > 0 && (
            <motion.span
              key={cart.itemCount}
              initial={{ scale: 1.5 }}
              animate={{ scale: 1 }}
              className="absolute -top-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full bg-destructive text-xs font-bold text-destructive-foreground"
            >
              {cart.itemCount}
            </motion.span>
          )}
        </motion.button>
      </div>

      <AnimatePresence>
        {mobileCartOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="lg:hidden fixed inset-0 z-50 bg-background/80 backdrop-blur-sm"
            onClick={() => setMobileCartOpen(false)}
          >
            <motion.div
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ type: "spring", bounce: 0.15 }}
              onClick={(e) => e.stopPropagation()}
              className="absolute right-0 top-0 bottom-0 w-[340px] max-w-[85vw]"
            >
              <CartPanel
                items={cart.items}
                total={cart.total}
                itemCount={cart.itemCount}
                onUpdateQuantity={cart.updateQuantity}
                onRemoveItem={cart.removeItem}
                onClearCart={cart.clearCart}
                onCheckout={() => { setMobileCartOpen(false); setPaymentOpen(true); }}
              />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <PaymentDialog
        open={paymentOpen}
        total={cart.total}
        onClose={() => setPaymentOpen(false)}
        onConfirm={handleConfirm}
      />

      <SaleReceiptDialog
        receipt={lastReceipt}
        onClose={() => setLastReceipt(null)}
      />
    </div>
  );
};

export default Index;
