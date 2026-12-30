import { useEffect, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowLeft, Minus, Plus, Trash2, Receipt, ShoppingCart, ChefHat, Wine, Printer, X, Crown, Send, type LucideIcon } from "lucide-react";
import { SearchBar } from "@/components/pos/SearchBar";
import { CategoryTabs } from "@/components/pos/CategoryTabs";
import { ProductGrid } from "@/components/pos/ProductGrid";
import { ProductList } from "@/components/pos/ProductList";
import { QuantityPromptDialog } from "@/components/pos/QuantityPromptDialog";
import { SifraDialog } from "@/components/pos/SifraDialog";
import { useSifraPopup } from "@/hooks/useSifraPopup";
import { OnScreenKeyboard } from "@/components/pos/OnScreenKeyboard";
import { useEscapeToClose } from "@/hooks/useEscapeToClose";
import { PaymentDialog } from "@/components/pos/PaymentDialog";
import { TicketPreview } from "@/components/pos/TicketPreview";
import { LoyaltyBuyerList } from "@/components/pos/LoyaltyBuyerList";
import { useBuyerTypeahead } from "@/hooks/useBuyerTypeahead";
import { inventoryApi, Category, InventoryItem, TopSellerItem } from "@/api/inventory";
import { tablesApi, TablePayment, TableOrderItem, OrderChangeResult, PrintResult } from "@/api/tables";
import { customersApi } from "@/api/customers";
import { settingsApi } from "@/api/settings";
import { salesApi } from "@/api/sales";
import { licenseApi } from "@/api/license";
import { Product } from "@/data/products";
import { useToast } from "@/hooks/use-toast";
import { useHiddenMode } from "@/contexts/HiddenModeContext";
import { useAuth } from "@/contexts/AuthContext";
import { useGridCapacity } from "@/hooks/useGridCapacity";
import { useFeatures } from "@/hooks/useFeatures";
import { useShortcuts } from "@/hooks/useShortcuts";
import { tableDisplayNumber } from "@/lib/tableLabel";

type PrintTarget = "kitchen" | "bar" | "bill";
const PRINT_CALLS: Record<PrintTarget, (tableId: number) => Promise<PrintResult>> = {
  kitchen: tablesApi.printKitchen,
  bar: tablesApi.printBar,
  bill: tablesApi.printBill,
};

function toProduct(item: InventoryItem, catIconMap: Record<number, string>): Product {
  return {
    id: String(item.id),
    name: item.item,
    price: item.price,
    barcode: item.barcode || "",
    sifra: item.sifra || "",
    category: String(item.category_id ?? "ostalo"),
    icon: (item.category_id && catIconMap[item.category_id]) || "🏷️",
    stock: item.quantity,
  };
}

function topSellerToProduct(item: TopSellerItem, catIconMap: Record<number, string>): Product {
  return {
    id: String(item.item_id),
    name: item.item,
    price: item.price,
    barcode: item.barcode || "",
    sifra: item.sifra || "",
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
  const sifraPopup = useSifraPopup(search);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [preview, setPreview] = useState<{ text: string; title: string; large?: boolean; tableClosed?: boolean } | null>(null);
  const [receiptJournal, setReceiptJournal] = useState<string | null>(null);
  const [receiptSaleId, setReceiptSaleId] = useState<number | null>(null);
  const [internalConfirmOpen, setInternalConfirmOpen] = useState(false);
  const [pendingQuantityProduct, setPendingQuantityProduct] = useState<Product | null>(null);
  const [editingOrderItem, setEditingOrderItem] = useState<TableOrderItem | null>(null);
  const [searchFocused, setSearchFocused] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const { revealed, hide } = useHiddenMode();
  const { isAdmin } = useAuth();
  const { features } = useFeatures();
  const { matches } = useShortcuts();

  // One admin-configured setting covers decreasing/removing a locked order
  // line, whichever of the two reasons it's locked for: already placed in a
  // previous visit to the table, or already sent to the kitchen/bar. A
  // reason is required in the "allowed_with_reason" state regardless of
  // role - an admin isn't exempt from typing one, only from "forbidden".
  const { data: orderEditPermission } = useQuery({
    queryKey: ["order-edit-permission"],
    queryFn: () => settingsApi.getOrderEditPermission(),
  });
  const editPermission = orderEditPermission?.value ?? "forbidden";
  const canEditLockedOrders = isAdmin || editPermission !== "forbidden";
  const [reasonPrompt, setReasonPrompt] = useState<{ orderId: number; itemName: string; newQuantity: number } | null>(null);
  const [reasonText, setReasonText] = useState("");

  const { data: loyaltyBuyers = [] } = useQuery({
    queryKey: ["loyalty-buyers"],
    queryFn: () => customersApi.list(undefined, { loyaltyOnly: true }),
    enabled: internalConfirmOpen,
  });

  // Same key RestaurantHome's table tiles use, so this page's header shows
  // the table's actual configured name instead of its raw database id, and
  // stays in sync with the same cache entry after a rename.
  const { data: tables } = useQuery({
    queryKey: ["restaurant-tables-status"],
    queryFn: () => tablesApi.status(),
  });
  const currentTable = tables?.find((t) => t.id === id);
  // id is always the group's primary when merged - keep its own name
  // rather than joining every member's ("Sto 16 + 26" reads worse than
  // just the primary's own name).
  const tableName = tableDisplayNumber(currentTable?.name ?? String(id));

  const { data: order, isLoading: orderLoading } = useQuery({
    queryKey: ["table-order", id],
    queryFn: () => tablesApi.getOrder(id),
    refetchInterval: 4000, // another cashier/waiter could be adding to the same table
    // Always refetch on mount instead of serving the global 30s-stale cache -
    // otherwise re-entering a table just paid/settled (by this or another
    // terminal) briefly shows the previous guests' already-cleared order.
    staleTime: 0,
  });
  const items = order?.items ?? [];
  const total = order?.total ?? 0;

  const { data: settings } = useQuery({
    queryKey: ["settings"],
    queryFn: () => settingsApi.get(),
  });
  const { data: posPrefs } = useQuery({
    queryKey: ["pos-preferences"],
    queryFn: () => settingsApi.getPosPreferences(),
  });
  const categoriesEnabled = settings?.use_categories !== false;
  const keyboardMode = settings?.touch_screen_mode === false;

  // With categories off there's no tab to pick one from, so skip straight to
  // the full (food/drink-filtered) list instead of the home/top-sellers view.
  const isHome = categoriesEnabled && categoryId === null && !search;
  const { ref: gridRef, capacity: gridCapacity } = useGridCapacity();

  const { data: categoriesRaw = [] } = useQuery({
    queryKey: ["categories"],
    queryFn: () => inventoryApi.listCategories(),
  });

  // Only items whose category is tagged food/drink belong on the table screen -
  // excludes shop-mode demo items (e.g. "Bez kategorije", "Duvanski proizvodi").
  const restaurantCategoryIds = new Set(
    categoriesRaw.filter((c: Category) => c.menu_group === "food" || c.menu_group === "drink").map((c: Category) => c.id)
  );
  const restaurantCategoryIdsKey = Array.from(restaurantCategoryIds).sort((a, b) => a - b).join(",");

  const { data: inventoryData } = useQuery({
    queryKey: ["inventory", search, categoryId],
    queryFn: () => inventoryApi.list({ q: search, category_id: categoryId }),
    placeholderData: (prev: any) => prev,
    enabled: !isHome,
  });

  const topSellersLimit = Math.min(Math.max(gridCapacity, 12), 200);
  const { data: topSellersData = [] } = useQuery({
    queryKey: ["top-sellers-items", "restaurant", topSellersLimit, restaurantCategoryIdsKey],
    queryFn: () => inventoryApi.getTopSellersItems(30, topSellersLimit, Array.from(restaurantCategoryIds)),
    enabled: isHome && restaurantCategoryIds.size > 0,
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

  function sortPinnedFirst(list: Product[]): Product[] {
    if (search.trim()) return list; // the server puts the best matches first
    const pinned = list.filter((p) => pinnedIds.has(Number(p.id)));
    const rest = list.filter((p) => !pinnedIds.has(Number(p.id)));
    return [...pinned, ...rest];
  }

  const products = isHome
    ? topSellersData.map((item) => topSellerToProduct(item, catIconMap))
    : sortPinnedFirst(
        (inventoryData?.items ?? [])
          .filter((item) => item.category_id != null && restaurantCategoryIds.has(item.category_id))
          .map((item) => toProduct(item, catIconMap))
      );

  // Restaurant mode: category is mandatory on every item, so there's no "Све"
  // catch-all tab. There's also no tab for the top-sellers/pinned view below -
  // it's just what you see on opening the table, before picking a category;
  // re-pressing the active category tab, or clicking empty grid space,
  // deselects it and returns here (see handleCategorySelect/handleGridBackgroundClick).
  const apiCategories = categoriesRaw
    .filter((c: Category) => c.icon && (c.is_active === undefined || !!c.is_active))
    .map((c: Category) => ({
      id: String(c.id),
      name: c.name,
      icon: c.icon || "📦",
      display_order: c.display_order ?? 0,
      menu_group: c.menu_group ?? null,
    }));

  async function handleTogglePin(productId: number) {
    const current = pinnedData?.pinned_ids ?? [];
    const newIds = current.includes(productId)
      ? current.filter((pid) => pid !== productId)
      : [...current, productId];
    await inventoryApi.setPinnedTopSellers(newIds);
    qc.invalidateQueries({ queryKey: ["top-sellers-pinned"] });
    qc.invalidateQueries({ queryKey: ["top-sellers-items"] });
  }

  const invalidateOrder = () => {
    qc.invalidateQueries({ queryKey: ["table-order", id] });
    // So the floor plan's occupied/total status is correct the instant you navigate back,
    // instead of waiting for its own background poll (refetchInterval) to tick.
    qc.invalidateQueries({ queryKey: ["restaurant-tables-status"] });
  };
  const onErr = (e: any, fallback: string) =>
    toast({ variant: "destructive", description: e?.response?.data?.detail || fallback });

  // The server voids food the kitchen already has on its own - tell the
  // cashier how that went, loudly if the kitchen didn't get it.
  function handleOrderChanged({ storno }: OrderChangeResult) {
    invalidateOrder();
    if (!storno) return;
    const [sentTo, tell] = storno.destination === "bar" ? ["у шанк", "шанку"] : ["у кухињу", "кухињи"];
    toast(storno.printed
      ? { description: `Сторно послат ${sentTo}` }
      : { variant: "destructive", description: `Сторно није одштампан - јавите ${tell}! (${storno.message})` });
    if (!storno.printed || licenseStatus?.demo_mode) {
      setPreview({ text: storno.ticket_text, large: storno.large, title: licenseStatus?.demo_mode ? "Преглед (DEMO режим)" : "Сторно није одштампан" });
    }
  }

  const addMutation = useMutation({
    mutationFn: ({ item, quantity = 1 }: { item: Product; quantity?: number }) =>
      tablesApi.addOrderItem(id, Number(item.id), quantity),
    onSuccess: invalidateOrder,
    onError: (e: any) => onErr(e, "Грешка при додавању"),
  });
  const qtyMutation = useMutation({
    mutationFn: ({ orderId, quantity, reason = "" }: { orderId: number; quantity: number; reason?: string }) =>
      tablesApi.updateOrderItem(orderId, quantity, reason),
    onSuccess: handleOrderChanged,
    onError: (e: any) => onErr(e, "Грешка при измени количине"),
  });
  const removeMutation = useMutation({
    mutationFn: ({ orderId, reason = "" }: { orderId: number; reason?: string }) =>
      tablesApi.removeOrderItem(orderId, reason),
    onSuccess: handleOrderChanged,
    onError: (e: any) => onErr(e, "Грешка при брисању"),
  });
  const closeMutation = useMutation({
    mutationFn: (payment: TablePayment) => tablesApi.close(id, payment),
    onSuccess: (r) => {
      toast({ description: "Рачун наплаћен, сто је ослобођен" });
      qc.invalidateQueries({ queryKey: ["restaurant-tables-status"] });
      qc.invalidateQueries({ queryKey: ["table-order", id] });
      // So items just sold immediately count toward "top sellers" instead of
      // waiting out the query's staleTime on the next table opened.
      qc.invalidateQueries({ queryKey: ["top-sellers-items"] });
      // Only DEMO mode shows the mock-up receipt - otherwise the real one has
      // just been printed. Closing it is what navigates back to the floor
      // plan, so it isn't unmounted out from under the cashier.
      if (r.demo_mode && r.journal) {
        setReceiptJournal(r.journal);
        setReceiptSaleId(r.sale_id);
      } else {
        finishTableSession();
      }
    },
    onError: (e: any) => onErr(e, "Грешка при наплати"),
  });

  const { data: licenseStatus } = useQuery({
    queryKey: ["license-status"],
    queryFn: licenseApi.getStatus,
    staleTime: 60 * 60 * 1000,
    enabled: !!receiptJournal,
  });

  const fiscalizeMutation = useMutation({
    mutationFn: (saleId: number) => salesApi.fiscalizeAsTraining(saleId),
    onSuccess: (doc) => {
      toast({ description: "Послато на фискални уређај као Обука Продаја" });
      if (doc.journal) setReceiptJournal(doc.journal);
    },
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка при слању на уређај" }),
  });

  // DEMO mode never actually reaches a real kitchen/fiscal printer (see
  // TicketPrintRouter.dispatch), so there's nothing physical to check - show
  // what would have been sent instead, same reasoning as the on-screen sale
  // receipt (SaleReceiptDialog) being demo-only. Outside demo mode, the
  // preview is still the existing "no printer configured" fallback.
  const printMutation = useMutation({
    mutationFn: (target: PrintTarget) => PRINT_CALLS[target](id),
    onSuccess: (r) => {
      toast({ description: r.message });
      if ((!r.printed || licenseStatus?.demo_mode) && r.ticket_text) {
        setPreview({ text: r.ticket_text, large: r.large, title: licenseStatus?.demo_mode ? "Преглед (DEMO режим)" : "Преглед (није одштампано)" });
      }
      invalidateOrder();
    },
    onError: (e: any) => onErr(e, "Грешка при штампању"),
  });
  const settleInternalMutation = useMutation({
    mutationFn: (buyerId: number | null) =>
      tablesApi.settleInternal(id, {
        payment_type: "cash",
        cash_amount: total,
        amount_tendered: total,
        change_given: 0,
        sponsor_buyer_id: buyerId,
      }),
    onSuccess: (r) => {
      toast(r.print_ok
        ? { description: "Сто ослобођен" }
        : { variant: "destructive", description: "Сто ослобођен, али предрачун није одштампан" });
      qc.invalidateQueries({ queryKey: ["restaurant-tables-status"] });
      qc.invalidateQueries({ queryKey: ["table-order", id] });
      qc.invalidateQueries({ queryKey: ["top-sellers-items"] });
      hide();
      // Same as the receipt above: closing the preview is what leaves the table.
      if (r.ticket_text && (r.demo_mode || !r.print_ok)) {
        setPreview({
          text: r.ticket_text, large: r.large, tableClosed: true,
          title: r.demo_mode ? "Преглед (DEMO режим)" : "Предрачун није одштампан",
        });
      } else {
        finishTableSession();
      }
    },
    onError: (e: any) => onErr(e, "Грешка при затварању стола"),
  });

  useEffect(() => {
    searchRef.current?.focus();
    // Marks the start of a new "visit" to this table - once, on mount, not on
    // every background poll - so orders already here become locked against
    // decrease/removal (unless the admin setting allows it).
    tablesApi.openVisit(id);
  }, [id]);

  function handleCategorySelect(catId: string) {
    const id = Number(catId);
    // Pressing the already-selected category again deselects it, back to
    // the favorites/top-sellers home view - same as clicking empty grid space.
    setCategoryId((prev) => (prev === id ? null : id));
    setSearch("");
  }

  // Clicking empty space in the item grid (not on a product card/button)
  // also deselects the category, back to favorites/top-sellers.
  function handleGridBackgroundClick(e: React.MouseEvent<HTMLDivElement>) {
    if (!(e.target as HTMLElement).closest("button")) {
      setCategoryId(null);
      setSearch("");
    }
  }

  function handleSearchKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Enter") return;
    if (!search.trim()) {
      e.preventDefault();
      if (!e.repeat) sifraPopup.show();
      return;
    }
    const first = products[0];
    if (!first) return;
    addPicked(first);
    setSearch("");
    if (!keyboardMode) searchRef.current?.focus();
  }

  // Keyboard mode asks "how many" instead of assuming 1 - same as shop
  // mode's Index.tsx. Touch mode adds 1 directly.
  function addPicked(product: Product) {
    if (keyboardMode) setPendingQuantityProduct(product);
    else addMutation.mutate({ item: product });
  }

  function confirmQuantity(quantity: number) {
    if (!pendingQuantityProduct) return;
    addMutation.mutate({ item: pendingQuantityProduct, quantity });
    setPendingQuantityProduct(null);
    searchRef.current?.focus();
  }

  function confirmEditQuantity(quantity: number) {
    if (!editingOrderItem) return;
    const it = editingOrderItem;
    setEditingOrderItem(null);
    requestQuantityChange(it, quantity);
  }

  // A reduction that drops below the previous-visit floor OR below what's
  // already been sent to the kitchen is "regulated" by the single
  // order-edit-permission setting - see TablePrintService.
  // update_order_quantity/remove_order, which enforces the same logic
  // server-side. Anything else (increases, or a decrease that stays at/
  // above both floors) goes through untouched.
  function requestQuantityChange(it: TableOrderItem, newQuantity: number) {
    const sentQuantity = it.sent_quantity || 0;
    const lockedByPreviousVisit = newQuantity < (it.locked_quantity || 0);
    const lockedBySent = newQuantity < sentQuantity;
    if (!lockedByPreviousVisit && !lockedBySent) {
      qtyMutation.mutate({ orderId: it.id, quantity: newQuantity });
      return;
    }
    if (!isAdmin && editPermission === "forbidden") {
      onErr(null, lockedByPreviousVisit
        ? "Наручено у претходној посети - само администратор то може дозволити"
        : "Смањење већ послате поруџбине - само администратор то може дозволити");
      return;
    }
    if (editPermission === "allowed_with_reason") {
      setReasonText("");
      setReasonPrompt({ orderId: it.id, itemName: it.item_name, newQuantity });
      return;
    }
    qtyMutation.mutate({ orderId: it.id, quantity: newQuantity });
  }

  function requestRemove(it: TableOrderItem) {
    const lockedByPreviousVisit = (it.locked_quantity || 0) > 0;
    const lockedBySent = (it.sent_quantity || 0) > 0;
    if (!lockedByPreviousVisit && !lockedBySent) {
      removeMutation.mutate({ orderId: it.id });
      return;
    }
    if (!isAdmin && editPermission === "forbidden") {
      onErr(null, lockedByPreviousVisit
        ? "Наручено у претходној посети - само администратор то може дозволити"
        : "Уклањање већ послате поруџбине - само администратор то може дозволити");
      return;
    }
    if (editPermission === "allowed_with_reason") {
      setReasonText("");
      setReasonPrompt({ orderId: it.id, itemName: it.item_name, newQuantity: 0 });
      return;
    }
    removeMutation.mutate({ orderId: it.id });
  }

  function confirmReasonPrompt() {
    if (!reasonPrompt || !reasonText.trim()) return;
    if (reasonPrompt.newQuantity <= 0) {
      removeMutation.mutate({ orderId: reasonPrompt.orderId, reason: reasonText.trim() });
    } else {
      qtyMutation.mutate({ orderId: reasonPrompt.orderId, quantity: reasonPrompt.newQuantity, reason: reasonText.trim() });
    }
    setReasonPrompt(null);
  }

  // Back to the floor plan, still logged in - its own idle timer
  // (RestaurantHome) logs the cashier out if nobody touches the terminal.
  function finishTableSession() {
    navigate("/", { replace: true });
  }

  function closePreview() {
    setPreview(null);
    if (preview?.tableClosed) finishTableSession();
  }

  // Same "checkout" shortcut Index.tsx (shop) binds, mirrored here so it
  // also opens payment on the table-order screen - toggle_cart_slot/
  // clear_cart don't apply here (no A/B baskets or single "clear" action
  // on a running table tab), so only checkout carries over. Suspended
  // while the payment dialog is open so it owns the keyboard, same as shop.
  useEffect(() => {
    if (paymentOpen) return;
    function handler(e: KeyboardEvent) {
      if (matches(e, "checkout")) {
        if (items.length === 0) return;
        e.preventDefault();
        setPaymentOpen(true);
      }
    }
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [paymentOpen, matches, items.length]);

  async function handlePay(payment: TablePayment) {
    await closeMutation.mutateAsync(payment);
  }

  function fmt(n: number) {
    return n.toLocaleString("sr-RS", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  // Each button prints, and counts, only what it hasn't printed yet.
  const drinkTickets = settings?.drink_tickets ?? false;
  const hasOrderTicket = (it: TableOrderItem) => it.item_type === "food" || (drinkTickets && it.item_type === "drink");
  const countUnsent = (type: string) => items.filter((it) => it.status === "ordered" && it.item_type === type).length;
  const printButtons: { target: PrintTarget; label: string; title: string; icon: LucideIcon; count: number }[] = [
    { target: "kitchen", label: "Кухиња", title: "Пошаљи нова јела у кухињу", icon: ChefHat, count: countUnsent("food") },
    ...(drinkTickets
      ? [{ target: "bar" as const, label: "Шанк", title: "Пошаљи нова пића у шанк", icon: Wine, count: countUnsent("drink") }]
      : []),
    {
      target: "bill", label: "Рачун", title: "Штампај нове ставке са ценама", icon: Printer,
      count: items.filter((it) => it.quantity > it.billed_quantity).length,
    },
  ];

  useEscapeToClose(!!preview, () => closePreview());
  useEscapeToClose(!!receiptJournal, () => { setReceiptJournal(null); setReceiptSaleId(null); finishTableSession(); });
  const confirmInternal = (buyerId: number | null) => {
    if (settleInternalMutation.isPending) return;
    setInternalConfirmOpen(false);
    settleInternalMutation.mutate(buyerId);
  };
  const { filter: buyerFilter, visible: visibleBuyers, selectedId: selectedBuyerId, pick: pickBuyer } =
    useBuyerTypeahead({ open: internalConfirmOpen, buyers: loyaltyBuyers, onConfirm: confirmInternal });

  const secretPaymentAction =
    features.hidden_mode && items.length > 0
      ? () => {
          setPaymentOpen(false);
          setInternalConfirmOpen(true);
        }
      : undefined;

  useEscapeToClose(internalConfirmOpen, () => setInternalConfirmOpen(false));
  useEscapeToClose(!!reasonPrompt, () => setReasonPrompt(null));

  return (
    <div className="flex h-[calc(100vh-var(--topbar-h,48px))] overflow-hidden">
      <div className="flex-1 flex flex-col overflow-hidden p-4 gap-3">
        {features.tables && (
          <div className="flex items-center gap-3">
            <button
              onClick={() => navigate("/")}
              className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm font-medium text-muted-foreground hover:bg-muted transition-colors touch-target"
            >
              <ArrowLeft className="h-4 w-4" />
              Столови
            </button>
            <h1 className="text-lg font-bold text-foreground font-display">Сто {tableName}</h1>
          </div>
        )}

        <SearchBar
          value={search}
          onChange={setSearch}
          inputRef={searchRef}
          onKeyDown={handleSearchKey}
          onFocusChange={setSearchFocused}
        />
        {posPrefs?.on_screen_keyboard === "under_search" && searchFocused && (
          <OnScreenKeyboard
            value={search}
            onChange={setSearch}
            onEnter={() => handleSearchKey({ key: "Enter", preventDefault: () => {} } as React.KeyboardEvent<HTMLInputElement>)}
          />
        )}
        {categoriesEnabled && (
          <CategoryTabs active={categoryId === null ? "" : String(categoryId)} onSelect={handleCategorySelect} categories={apiCategories} layout="menu-groups" />
        )}

        <div ref={gridRef} className="flex-1 overflow-auto" onClick={handleGridBackgroundClick}>
          {keyboardMode ? (
            <ProductList products={products} onAddToCart={(p) => addMutation.mutate({ item: p })} />
          ) : (
            <ProductGrid
              products={products}
              onAddToCart={(p) => addMutation.mutate({ item: p })}
              showPinButton={true}
              pinnedIds={pinnedIds}
              onTogglePin={handleTogglePin}
              pinPosition="top-right"
            />
          )}
        </div>
      </div>

      <div className="flex h-full w-80 flex-col border-l border-border bg-card shrink-0">
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
          {!drinkTickets && (
            <div className="flex items-center gap-2">
              <ShoppingCart className="h-5 w-5 text-primary" />
              <h2 className="font-display font-semibold text-foreground">Поручено</h2>
            </div>
          )}
          <div className={`flex items-center gap-2 ${drinkTickets ? "flex-1" : ""}`}>
            {printButtons.map(({ target, label, title, icon: Icon, count }) => (
              <button
                key={target}
                onClick={() => printMutation.mutate(target)}
                disabled={printMutation.isPending || count === 0}
                title={title}
                className={`relative flex items-center justify-center gap-1 rounded-md bg-secondary px-2 py-1.5 text-xs font-medium text-secondary-foreground hover:bg-muted transition-colors touch-target disabled:opacity-30 disabled:cursor-not-allowed ${drinkTickets ? "flex-1" : ""}`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
                {count > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 h-4 min-w-4 px-1 rounded-full bg-primary text-primary-foreground text-[10px] leading-4 text-center">
                    {count}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-auto px-3 py-2 space-y-2">
          {orderLoading && <p className="text-sm text-muted-foreground text-center py-8">Учитавање...</p>}
          {!orderLoading && items.length === 0 && (
            <p className="text-sm text-muted-foreground text-center py-8">Сто је празан. Додај артикле са леве стране.</p>
          )}
          <AnimatePresence>
            {items.map((it) => {
              const atFloor = canEditLockedOrders ? false : it.quantity <= it.locked_quantity;
              const removeBlocked = canEditLockedOrders ? false : it.locked_quantity > 0;
              const sentQuantity = it.sent_quantity || 0;
              const minusSentBlocked = !canEditLockedOrders && it.quantity - 1 < sentQuantity;
              const removeSentBlocked = !canEditLockedOrders && sentQuantity > 0;
              const minusDisabled = atFloor || minusSentBlocked;
              const minusTitle = atFloor
                ? "Наручено у претходној посети - само администратор то може дозволити"
                : minusSentBlocked
                ? "Смањење већ послате поруџбине - само администратор то може дозволити"
                : undefined;
              const trashDisabled = removeBlocked || removeSentBlocked;
              const trashTitle = removeBlocked
                ? "Наручено у претходној посети - само администратор то може дозволити"
                : removeSentBlocked
                ? "Уклањање већ послате поруџбине - само администратор то може дозволити"
                : undefined;
              return (
              <motion.div
                key={it.id}
                initial={{ opacity: 0, x: 10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 10 }}
                className="rounded-lg border border-border bg-secondary/30 p-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-sm font-medium text-foreground leading-tight">
                    {it.item_name}
                    {hasOrderTicket(it) && it.status !== "ordered" && (
                      <span className="ml-1.5 text-[10px] text-success align-middle">✓ послато</span>
                    )}
                    {hasOrderTicket(it) && it.status === "ordered" && it.sent_quantity > 0 && (
                      <span className="ml-1.5 text-[10px] text-success align-middle">✓ {it.sent_quantity} послато</span>
                    )}
                  </span>
                  <button
                    onClick={() => requestRemove(it)}
                    disabled={trashDisabled}
                    title={trashTitle}
                    className="text-muted-foreground hover:text-destructive transition-colors shrink-0 disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:text-muted-foreground"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                {it.notes && <p className="text-xs text-muted-foreground mt-0.5">{it.notes}</p>}
                <div className="flex items-center justify-between mt-1.5">
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => requestQuantityChange(it, it.quantity - 1)}
                      disabled={minusDisabled}
                      title={minusTitle}
                      className="rounded-md bg-muted p-1 text-foreground hover:bg-muted/70 transition-colors touch-target disabled:opacity-30 disabled:cursor-not-allowed"
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <button
                      onClick={() => setEditingOrderItem(it)}
                      disabled={atFloor}
                      title={atFloor ? "Наручено у претходној посети - само администратор то може дозволити" : undefined}
                      className="w-6 text-center text-sm font-mono rounded hover:bg-muted transition-colors disabled:hover:bg-transparent disabled:cursor-not-allowed"
                    >
                      {it.quantity}
                    </button>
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
              );
            })}
          </AnimatePresence>
        </div>

        <div className="border-t border-border p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-muted-foreground">Укупно</span>
            <span className="text-xl font-bold text-foreground font-mono">{fmt(total)} РСД</span>
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => setPaymentOpen(true)}
              disabled={items.length === 0}
              className="flex-1 flex items-center justify-center gap-2 rounded-lg gradient-primary py-3 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all disabled:opacity-30 touch-target glow-primary"
            >
              <Receipt className="h-4 w-4" />
              Наплати и ослободи сто
            </button>
            {revealed && (
              <button
                onClick={() => setInternalConfirmOpen(true)}
                disabled={items.length === 0}
                title="Продаја без рачуна"
                className="rounded-lg bg-amber-500/15 px-4 text-amber-500 hover:bg-amber-500/25 transition-colors touch-target disabled:opacity-30 disabled:cursor-not-allowed"
              >
                <Crown className="h-5 w-5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {sifraPopup.open && (
        <SifraDialog
          showKeyboard={(posPrefs?.on_screen_keyboard ?? "off") !== "off"}
          onFound={(item) => {
            sifraPopup.close();
            searchRef.current?.focus();
            addPicked(toProduct(item, catIconMap));
          }}
          onCancel={() => {
            sifraPopup.close();
            searchRef.current?.focus();
          }}
        />
      )}

      <QuantityPromptDialog
        label={editingOrderItem ? editingOrderItem.item_name : pendingQuantityProduct?.name ?? null}
        initialQuantity={editingOrderItem ? editingOrderItem.quantity : undefined}
        onConfirm={editingOrderItem ? confirmEditQuantity : confirmQuantity}
        onCancel={() => {
          setPendingQuantityProduct(null);
          setEditingOrderItem(null);
        }}
      />

      <PaymentDialog
        open={paymentOpen}
        total={total}
        onClose={() => setPaymentOpen(false)}
        onConfirm={handlePay}
        onSecretDoubleTap={secretPaymentAction}
        onSecretKey={secretPaymentAction}
      />

      <AnimatePresence>
        {preview && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm p-4"
            onClick={() => closePreview()}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-2xl border border-border bg-card shadow-card overflow-hidden max-h-[85vh] flex flex-col"
            >
              <div className="flex items-center justify-between border-b border-border px-4 py-3 shrink-0">
                <h3 className="text-sm font-bold text-foreground">{preview.title}</h3>
                <button onClick={() => closePreview()} className="text-muted-foreground hover:text-foreground">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <TicketPreview text={preview.text} large={preview.large} />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {receiptJournal && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm p-4"
            onClick={() => { setReceiptJournal(null); setReceiptSaleId(null); finishTableSession(); }}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-2xl border border-border bg-card shadow-card overflow-hidden max-h-[85vh] flex flex-col"
            >
              <div className="flex items-center justify-between border-b border-border px-4 py-3 shrink-0">
                <h3 className="text-sm font-bold text-foreground">Фискални рачун</h3>
                <button onClick={() => { setReceiptJournal(null); setReceiptSaleId(null); finishTableSession(); }} className="text-muted-foreground hover:text-foreground">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <pre className="flex-1 overflow-auto p-4 text-xs font-mono text-foreground whitespace-pre-wrap">{receiptJournal}</pre>
              {isAdmin && licenseStatus?.demo_mode && receiptSaleId != null && (
                <div className="px-4 pb-4 shrink-0">
                  <button
                    onClick={() => fiscalizeMutation.mutate(receiptSaleId)}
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
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {internalConfirmOpen && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm p-4"
            onClick={() => setInternalConfirmOpen(false)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg rounded-2xl border border-border bg-card shadow-card overflow-hidden p-6 space-y-4"
            >
              <h3 className="text-lg font-bold text-foreground font-display">Затворити сто?</h3>
              <p className="text-sm text-muted-foreground">
                Укупно: <span className="font-mono font-bold text-foreground">{fmt(total)} РСД</span>
              </p>

              {loyaltyBuyers.length > 0 && (
                <LoyaltyBuyerList buyers={visibleBuyers} filter={buyerFilter} selectedId={selectedBuyerId} onPick={pickBuyer} />
              )}

              <div className="flex gap-3">
                <button
                  data-cancel
                  onClick={() => setInternalConfirmOpen(false)}
                  className="flex-1 rounded-lg border border-border py-2.5 text-sm font-medium text-muted-foreground hover:bg-muted transition-colors touch-target"
                >
                  Откажи
                </button>
                <button
                  onClick={() => {
                    confirmInternal(selectedBuyerId);
                  }}
                  disabled={settleInternalMutation.isPending}
                  className="flex-1 rounded-lg gradient-primary py-2.5 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all disabled:opacity-50 touch-target glow-primary"
                >
                  Потврди
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {reasonPrompt && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm p-4"
            onClick={() => setReasonPrompt(null)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-2xl border border-border bg-card shadow-card overflow-hidden p-6 space-y-4"
            >
              <h3 className="text-lg font-bold text-foreground font-display">Разлог измене</h3>
              <p className="text-sm text-muted-foreground">
                {reasonPrompt.newQuantity <= 0 ? "Уклањање" : `Смањење на ${reasonPrompt.newQuantity}`} већ послатог артикла{" "}
                <span className="font-medium text-foreground">{reasonPrompt.itemName}</span> - потребан је разлог.
              </p>
              <input
                autoFocus
                value={reasonText}
                onChange={(e) => setReasonText(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && confirmReasonPrompt()}
                placeholder="Разлог..."
                className="w-full rounded-lg border border-border bg-secondary/30 px-3 py-2 text-sm text-foreground focus:outline-none focus:border-primary transition-colors"
              />
              <div className="flex gap-3">
                <button
                  onClick={() => setReasonPrompt(null)}
                  className="flex-1 rounded-lg border border-border py-2.5 text-sm font-medium text-muted-foreground hover:bg-muted transition-colors touch-target"
                >
                  Откажи
                </button>
                <button
                  onClick={confirmReasonPrompt}
                  disabled={!reasonText.trim()}
                  className="flex-1 rounded-lg gradient-primary py-2.5 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all disabled:opacity-50 touch-target glow-primary"
                >
                  Потврди
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {posPrefs?.on_screen_keyboard === "bottom" && searchFocused && (
        // Matches the search/item column's own width, not the order panel
        // (w-80, always shown here - unlike Index.tsx's cart, this one has
        // no responsive breakpoint where it disappears).
        <div className="fixed left-0 right-80 bottom-0 z-40 border-t border-border bg-card/95 backdrop-blur-sm p-3">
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

export default TableOrderPage;
