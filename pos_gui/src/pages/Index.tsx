import { useState, useEffect, useCallback, useRef } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { useCartContext, CartItem } from "@/contexts/CartContext";
import { SearchBar } from "@/components/pos/SearchBar";
import { CategoryTabs } from "@/components/pos/CategoryTabs";
import { ProductGrid } from "@/components/pos/ProductGrid";
import { ProductList } from "@/components/pos/ProductList";
import { CartPanel } from "@/components/pos/CartPanel";
import { PaymentDialog } from "@/components/pos/PaymentDialog";
import { QuantityPromptDialog } from "@/components/pos/QuantityPromptDialog";
import { OnScreenKeyboard } from "@/components/pos/OnScreenKeyboard";
import { useEscapeToClose } from "@/hooks/useEscapeToClose";
import { ShoppingCart, X, Receipt, Send, Crown } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { inventoryApi, InventoryItem, Category, TopSellerItem } from "@/api/inventory";
import { settingsApi, DEFAULT_POS_PREFERENCES } from "@/api/settings";
import { salesApi, Payment, SaleResult } from "@/api/sales";
import { licenseApi } from "@/api/license";
import { customersApi } from "@/api/customers";
import { useAuth } from "@/contexts/AuthContext";
import { useHiddenMode } from "@/contexts/HiddenModeContext";
import { useToast } from "@/hooks/use-toast";
import { useShortcuts } from "@/hooks/useShortcuts";
import { Product } from "@/data/products";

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
  journal?: string | null;
}

function SaleReceiptDialog({
  receipt, onClose, onFiscalized,
}: {
  receipt: SaleReceipt | null;
  onClose: () => void;
  onFiscalized: (journal: string) => void;
}) {
  const { toast } = useToast();
  const { isAdmin } = useAuth();
  const { data: posPrefs } = useQuery({
    queryKey: ["pos-preferences"],
    queryFn: () => settingsApi.getPosPreferences(),
  });
  const { data: licenseStatus } = useQuery({
    queryKey: ["license-status"],
    queryFn: licenseApi.getStatus,
    staleTime: 60 * 60 * 1000,
    enabled: !!receipt,
  });

  const fiscalizeMutation = useMutation({
    mutationFn: (saleId: number) => salesApi.fiscalizeAsTraining(saleId),
    onSuccess: (doc) => {
      toast({ description: "Послато на фискални уређај као Обука Продаја" });
      if (doc.journal) onFiscalized(doc.journal);
    },
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка при слању на уређај" }),
  });

  useEffect(() => {
    if (!receipt) return;
    const ms = posPrefs?.receipt_close_ms ?? DEFAULT_POS_PREFERENCES.receipt_close_ms;
    if (ms === 0) return;
    // A pending/just-sent training fiscalization shouldn't get yanked away
    // by the auto-close timer mid-request or right after showing its result.
    if (fiscalizeMutation.isPending || fiscalizeMutation.isSuccess) return;
    const t = setTimeout(onClose, ms);
    return () => clearTimeout(t);
  }, [receipt, onClose, posPrefs, fiscalizeMutation.isPending, fiscalizeMutation.isSuccess]);

  useEscapeToClose(!!receipt, onClose);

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

          {receipt.journal && (
            <div className="border-t border-border px-6 py-4">
              <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg bg-secondary/30 p-3 font-mono text-[11px] leading-snug text-foreground">
                {receipt.journal}
              </pre>
            </div>
          )}

          {isAdmin && licenseStatus?.demo_mode && (
            <div className="px-6 pb-4">
              <button
                onClick={() => fiscalizeMutation.mutate(receipt.saleId)}
                disabled={fiscalizeMutation.isPending || fiscalizeMutation.isSuccess}
                className="w-full touch-target flex items-center justify-center gap-2 rounded-lg border border-primary/40 bg-primary/10 py-2.5 text-xs font-semibold text-primary hover:bg-primary/15 transition-all disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                {fiscalizeMutation.isPending
                  ? "Слање..."
                  : fiscalizeMutation.isSuccess
                  ? "Послато на уређај"
                  : "Пошаљи као стварну Обука Продаја"}
              </button>
            </div>
          )}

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

// Hidden (Ctrl+F12) action: sell the active basket without a fiscal
// receipt, optionally attributed to a loyalty buyer - the shop-mode
// equivalent of TableOrderPage's "Затворити сто?" Crown modal.
function InternalSaleDialog({
  open,
  total,
  onClose,
  onConfirm,
  loading,
}: {
  open: boolean;
  total: number;
  onClose: () => void;
  onConfirm: (loyaltyBuyerId: number | null) => void;
  loading: boolean;
}) {
  const [loyaltyBuyerId, setLoyaltyBuyerId] = useState<number | null>(null);
  const { data: loyaltyBuyers = [] } = useQuery({
    queryKey: ["loyalty-buyers"],
    queryFn: () => customersApi.list(undefined, { loyaltyOnly: true }),
    enabled: open,
  });

  useEffect(() => {
    if (open) setLoyaltyBuyerId(null);
  }, [open]);

  useEscapeToClose(open, onClose);

  if (!open) return null;

  function fmt(n: number) {
    return n.toLocaleString("sr-RS", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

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
          initial={{ scale: 0.95, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.95, opacity: 0 }}
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-sm rounded-2xl border border-border bg-card shadow-card overflow-hidden p-6 space-y-4"
        >
          <h3 className="text-lg font-bold text-foreground font-display">Продаја без рачуна?</h3>
          <p className="text-sm text-muted-foreground">
            Укупно: <span className="font-mono font-bold text-foreground">{fmt(total)} РСД</span>
          </p>

          {loyaltyBuyers.length > 0 && (
            <div className="space-y-1.5">
              <button
                onClick={() => setLoyaltyBuyerId(null)}
                className={`w-full flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-left transition-colors ${
                  loyaltyBuyerId === null ? "bg-primary/20 border border-primary" : "bg-secondary/50 hover:bg-secondary"
                }`}
              >
                Без купца
              </button>
              {loyaltyBuyers.map((b) => (
                <button
                  key={b.id}
                  onClick={() => setLoyaltyBuyerId(b.id)}
                  className={`w-full flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-left transition-colors ${
                    loyaltyBuyerId === b.id ? "bg-primary/20 border border-primary" : "bg-secondary/50 hover:bg-secondary"
                  }`}
                >
                  <Crown className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                  {b.name}
                </button>
              ))}
            </div>
          )}

          <div className="flex gap-3">
            <button
              onClick={onClose}
              className="flex-1 rounded-lg border border-border py-2.5 text-sm font-medium text-muted-foreground hover:bg-muted transition-colors touch-target"
            >
              Откажи
            </button>
            <button
              onClick={() => onConfirm(loyaltyBuyerId)}
              disabled={loading}
              className="flex-1 rounded-lg gradient-primary py-2.5 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all disabled:opacity-50 touch-target glow-primary"
            >
              Потврди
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
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [pendingQuantityProduct, setPendingQuantityProduct] = useState<Product | null>(null);
  const [editingCartItem, setEditingCartItem] = useState<CartItem | null>(null);
  const [searchFocused, setSearchFocused] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const cart = useCartContext();
  const { revealed, hide } = useHiddenMode();
  const [internalSaleOpen, setInternalSaleOpen] = useState(false);

  const { data: settings } = useQuery({
    queryKey: ["settings"],
    queryFn: () => settingsApi.get(),
    staleTime: 5 * 60_000,
  });
  const { data: licenseStatus } = useQuery({
    queryKey: ["license-status"],
    queryFn: licenseApi.getStatus,
    staleTime: 60 * 60 * 1000,
  });
  const categoriesEnabled = settings?.use_categories !== false;
  const keyboardMode = settings?.touch_screen_mode === false;
  const { matches } = useShortcuts();

  const [activeTab, setActiveTab] = useState(TOP_SELLERS_TAB);

  const isTopSellers = categoriesEnabled && activeTab === TOP_SELLERS_TAB && !search;

  const { data: categoriesRaw = [] } = useQuery({
    queryKey: ["categories"],
    queryFn: () => inventoryApi.listCategories(),
  });

  const effectiveCategoryId = categoriesEnabled ? categoryId : null;

  const { data: inventoryData } = useQuery({
    queryKey: ["inventory", search, effectiveCategoryId],
    queryFn: () =>
      inventoryApi.list({ q: search, category_id: effectiveCategoryId, per_page: 200 }),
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
    setSearch("");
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

  // Keyboard mode treats the grid as one flat, arrow-navigable sequence
  // (not true rows/columns - simpler and robust against the grid's
  // responsive auto-fill column count, which isn't knowable from React
  // state alone). The search box stays focused throughout; arrows just
  // move a highlight instead of the text cursor.
  useEffect(() => {
    setSelectedIndex(null);
  }, [search, activeTab, categoryId]);

  // Global, mode-wide shortcuts (checkout / toggle A-B basket / clear cart) -
  // fire regardless of where focus is or touch_screen_mode, since a bound
  // key combo (the default NumpadAdd aside) is deliberately configured and
  // doesn't otherwise mean anything typed there, keyboard mode or not.
  // Suspended while the payment dialog is open so it owns the keyboard.
  useEffect(() => {
    if (paymentOpen) return;
    function handler(e: KeyboardEvent) {
      if (matches(e, "checkout")) {
        if (cart.items.length === 0) return;
        e.preventDefault();
        setPaymentOpen(true);
      } else if (matches(e, "toggle_cart_slot")) {
        e.preventDefault();
        cart.toggleSlot();
      } else if (matches(e, "clear_cart")) {
        e.preventDefault();
        cart.clearCart();
      }
    }
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [paymentOpen, matches, cart]);

  const addDirectly = useCallback(
    (product: Product, quantity: number = 1) => {
      cart.addItem(product, quantity);
      toast({
        description: `Dodat: ${product.name}${quantity > 1 ? ` ×${quantity}` : ""}`,
        duration: 1500,
      });
    },
    [cart, toast]
  );

  // A mouse click/tap always adds 1 directly - quantity is adjusted
  // afterwards via CartPanel's +/- stepper, same in both modes.
  const handleTileClick = addDirectly;

  // Keyboard mode asks "how many" via a popup instead of assuming 1 - but
  // only for a manually typed/arrow-picked item, never for a barcode scan
  // (handled separately in handleSearchKey, since nobody scans five units
  // one at a time).
  const handleAddToCart = useCallback(
    (product: Product) => {
      if (keyboardMode) {
        setPendingQuantityProduct(product);
        return;
      }
      addDirectly(product);
    },
    [keyboardMode, addDirectly]
  );

  function confirmQuantity(quantity: number) {
    if (!pendingQuantityProduct) return;
    cart.addItem(pendingQuantityProduct, quantity);
    toast({
      description: `Dodat: ${pendingQuantityProduct.name}${quantity > 1 ? ` ×${quantity}` : ""}`,
      duration: 1500,
    });
    setPendingQuantityProduct(null);
    searchRef.current?.focus();
  }

  function confirmEditQuantity(quantity: number) {
    if (!editingCartItem) return;
    cart.updateQuantity(editingCartItem.product.id, quantity);
    setEditingCartItem(null);
  }

  const handleSearchKey = useCallback(
    async (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (keyboardMode && products.length > 0 && (e.key === "ArrowDown" || e.key === "ArrowRight")) {
        e.preventDefault();
        setSelectedIndex((i) => Math.min((i ?? -1) + 1, products.length - 1));
        return;
      }
      if (keyboardMode && (e.key === "ArrowUp" || e.key === "ArrowLeft")) {
        e.preventDefault();
        setSelectedIndex((i) => (i === null ? null : Math.max(i - 1, 0)));
        return;
      }
      if (e.key !== "Enter") return;
      // Outside keyboard mode (or before any arrow navigation) Enter only
      // means anything once something's been typed - same as before. In
      // keyboard mode, an arrow-selected tile makes Enter meaningful even
      // with an empty search box (e.g. browsing "Najprodavanije" by eye).
      const trimmed = search.trim();
      if (!trimmed && selectedIndex === null) return;

      // A barcode scanner types into this same field and sends Enter right
      // after the last digit - faster than the debounced `products` query
      // (keyed on `search`) can resolve, so reading `products` here would
      // often add whatever was in the list before the scan instead of the
      // scanned item. An exact-barcode lookup bypasses that stale list
      // entirely and always adds 1 directly, same as a mouse click.
      if (trimmed) {
        const match = await inventoryApi.getByBarcode(trimmed);
        if (match) {
          addDirectly(toProduct(match, catIconMap));
          setSearch("");
          if (!keyboardMode) searchRef.current?.focus();
          return;
        }
      }

      const chosen = products[selectedIndex ?? 0];
      if (!chosen) return;
      handleAddToCart(chosen);
      setSearch("");
      if (!keyboardMode) searchRef.current?.focus();
    },
    [keyboardMode, search, products, selectedIndex, handleAddToCart, addDirectly, catIconMap]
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
      if (licenseStatus?.demo_mode) {
        setLastReceipt({ saleId: result.sale_id, items: cartSnapshot, total: totalSnapshot, payment, change, journal: result.journal });
      } else {
        toast({ description: "Prodaja uspešna" });
      }
    } catch (err: any) {
      toast({
        variant: "destructive",
        description: err?.response?.data?.detail || "Greška pri prodaji",
      });
      throw err;
    }
  }

  const internalSaleMutation = useMutation({
    mutationFn: (loyaltyBuyerId: number | null) =>
      salesApi.createInternal(
        cart.items.map((i) => ({ id: Number(i.product.id), quantity: i.quantity })),
        {
          payment_type: "cash",
          cash_amount: cart.total,
          amount_tendered: cart.total,
          change_given: 0,
          sponsor_buyer_id: loyaltyBuyerId,
        }
      ),
    onSuccess: () => {
      cart.clearCart();
      setInternalSaleOpen(false);
      hide();
      queryClient.invalidateQueries({ queryKey: ["top-sellers-items"] });
      toast({ description: "Продаја евидентирана без рачуна" });
    },
    onError: (err: any) =>
      toast({ variant: "destructive", description: err?.response?.data?.detail || "Грешка при продаји" }),
  });

  useEscapeToClose(mobileCartOpen, () => setMobileCartOpen(false));

  return (
    <div className="flex h-[calc(100vh-var(--topbar-h,48px))] overflow-hidden">
      <div className="flex-1 flex flex-col overflow-hidden p-4 gap-4">
        <SearchBar
          value={search}
          onChange={setSearch}
          inputRef={searchRef}
          onKeyDown={handleSearchKey}
          onFocusChange={setSearchFocused}
        />
        {indexPosPrefs?.on_screen_keyboard === "under_search" && searchFocused && (
          <OnScreenKeyboard
            value={search}
            onChange={setSearch}
            onEnter={() => handleSearchKey({ key: "Enter", preventDefault: () => {} } as React.KeyboardEvent<HTMLInputElement>)}
          />
        )}
        {categoriesEnabled && (
          <CategoryTabs
            active={activeTab}
            onSelect={handleCategorySelect}
            categories={apiCategories}
          />
        )}
        <div className="flex-1 overflow-y-auto pr-1">
          {keyboardMode ? (
            <ProductList products={products} onAddToCart={handleTileClick} selectedIndex={selectedIndex} />
          ) : (
            <ProductGrid
              products={products}
              onAddToCart={handleTileClick}
              showPinButton={true}
              pinnedIds={pinnedIds}
              onTogglePin={handleTogglePin}
              selectedIndex={null}
            />
          )}
        </div>
      </div>

      <div className="hidden lg:block w-[380px]">
        <CartPanel
          items={cart.items}
          total={cart.total}
          itemCount={cart.itemCount}
          onUpdateQuantity={cart.updateQuantity}
          onEditQuantity={setEditingCartItem}
          onRemoveItem={cart.removeItem}
          onClearCart={cart.clearCart}
          onCheckout={() => setPaymentOpen(true)}
          activeSlot={cart.activeSlot}
          onSelectSlot={cart.setActiveSlot}
          showInternalSale={revealed}
          onInternalSale={() => setInternalSaleOpen(true)}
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
          onEditQuantity={setEditingCartItem}
                onRemoveItem={cart.removeItem}
                onClearCart={cart.clearCart}
                onCheckout={() => { setMobileCartOpen(false); setPaymentOpen(true); }}
                activeSlot={cart.activeSlot}
                onSelectSlot={cart.setActiveSlot}
                showInternalSale={revealed}
                onInternalSale={() => { setMobileCartOpen(false); setInternalSaleOpen(true); }}
              />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <InternalSaleDialog
        open={internalSaleOpen}
        total={cart.total}
        onClose={() => setInternalSaleOpen(false)}
        onConfirm={(loyaltyBuyerId) => internalSaleMutation.mutate(loyaltyBuyerId)}
        loading={internalSaleMutation.isPending}
      />

      <QuantityPromptDialog
        label={editingCartItem ? editingCartItem.product.name : pendingQuantityProduct?.name ?? null}
        initialQuantity={editingCartItem ? editingCartItem.quantity : undefined}
        onConfirm={editingCartItem ? confirmEditQuantity : confirmQuantity}
        onCancel={() => {
          setPendingQuantityProduct(null);
          setEditingCartItem(null);
        }}
      />

      <PaymentDialog
        open={paymentOpen}
        total={cart.total}
        onClose={() => setPaymentOpen(false)}
        onConfirm={handleConfirm}
      />

      <SaleReceiptDialog
        receipt={lastReceipt}
        onClose={() => setLastReceipt(null)}
        onFiscalized={(journal) => setLastReceipt((prev) => (prev ? { ...prev, journal } : prev))}
      />

      {indexPosPrefs?.on_screen_keyboard === "bottom" && searchFocused && (
        // Matches the search/item column's own width, not the cart's - the
        // cart panel (CartPanel, w-[380px] below) only exists at lg: and up,
        // so there's nothing to leave clear of on narrower screens.
        <div className="fixed left-0 right-0 lg:right-[380px] bottom-0 z-40 border-t border-border bg-card/95 backdrop-blur-sm p-3">
          <OnScreenKeyboard
            value={search}
            onChange={setSearch}
            onEnter={() => handleSearchKey({ key: "Enter", preventDefault: () => {} } as React.KeyboardEvent<HTMLInputElement>)}
          />
        </div>
      )}
    </div>
  );
};

export default Index;
