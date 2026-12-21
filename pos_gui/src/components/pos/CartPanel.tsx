import { motion, AnimatePresence } from "framer-motion";
import { Minus, Plus, Trash2, ShoppingCart, Crown } from "lucide-react";
import { CartItem, CartSlot } from "@/contexts/CartContext";

interface CartPanelProps {
  items: CartItem[];
  total: number;
  itemCount: number;
  onUpdateQuantity: (productId: string, quantity: number) => void;
  /** Tapping the quantity number opens a popup to type an exact (and
   * possibly fractional, e.g. 0.5) value instead of stepping by 1. */
  onEditQuantity?: (item: CartItem) => void;
  onRemoveItem: (productId: string) => void;
  onClearCart: () => void;
  onCheckout: () => void;
  /** Two independent baskets so a cashier can hold a second customer's
   * items while the first is still deciding - not just touch/keyboard
   * mode specific, so always shown. */
  activeSlot: CartSlot;
  onSelectSlot: (slot: CartSlot) => void;
  /** Hidden (Ctrl+F12) action: sell without a fiscal receipt - same
   * reveal TableOrderPage uses for its table-settle equivalent. */
  showInternalSale?: boolean;
  onInternalSale?: () => void;
}

const SLOT_STYLES: Record<CartSlot, { border: string; badge: string; label: string }> = {
  A: { border: "border-t-accent", badge: "bg-accent/15 text-accent", label: "Корпа А" },
  B: { border: "border-t-destructive", badge: "bg-destructive/15 text-destructive", label: "Корпа Б" },
};

export function CartPanel({
  items,
  total,
  itemCount,
  onUpdateQuantity,
  onEditQuantity,
  onRemoveItem,
  onClearCart,
  onCheckout,
  activeSlot,
  onSelectSlot,
  showInternalSale = false,
  onInternalSale,
}: CartPanelProps) {
  const slotStyle = SLOT_STYLES[activeSlot];
  return (
    <div className={`flex h-full flex-col border-l border-t-4 ${slotStyle.border} border-border bg-card`}>
      {/* Header */}
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div className="flex items-center gap-2">
          <ShoppingCart className="h-5 w-5 text-primary" />
          <h2 className="font-display font-semibold text-foreground">Рачун</h2>
          {itemCount > 0 && (
            <motion.span
              key={itemCount}
              initial={{ scale: 1.3 }}
              animate={{ scale: 1 }}
              className="rounded-full bg-primary px-2 py-0.5 text-xs font-bold text-primary-foreground"
            >
              {itemCount}
            </motion.span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-lg border border-border overflow-hidden">
            {(["A", "B"] as CartSlot[]).map((slot) => (
              <button
                key={slot}
                onClick={() => onSelectSlot(slot)}
                title={SLOT_STYLES[slot].label}
                className={`px-2.5 py-1 text-xs font-bold transition-colors ${
                  activeSlot === slot ? SLOT_STYLES[slot].badge : "text-muted-foreground hover:bg-muted"
                }`}
              >
                {slot}
              </button>
            ))}
          </div>
          {items.length > 0 && (
            <button
              onClick={onClearCart}
              className="text-xs text-muted-foreground hover:text-destructive transition-colors px-2 py-1 rounded-md hover:bg-destructive/10"
            >
              Обриши све
            </button>
          )}
        </div>
      </div>

      {/* Items */}
      <div className="flex-1 overflow-y-auto px-3 py-2">
        <AnimatePresence mode="popLayout">
          {items.length === 0 ? (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="flex h-full items-center justify-center text-muted-foreground"
            >
              <div className="text-center">
                <ShoppingCart className="mx-auto h-10 w-10 mb-2 opacity-30" />
                <p className="text-sm">Корпа је празна</p>
              </div>
            </motion.div>
          ) : (
            items.map((item) => (
              <motion.div
                key={item.product.id}
                layout
                initial={{ opacity: 0, x: 40 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -40, height: 0 }}
                transition={{ duration: 0.2 }}
                className="mb-2 rounded-lg border border-border bg-secondary/50 p-3"
              >
                <div className="flex items-start justify-between mb-2">
                  <div className="flex items-center gap-2 flex-1 min-w-0">
                    <span className="text-lg">{item.product.icon}</span>
                    <span className="text-sm font-medium text-foreground truncate">
                      {item.product.name}
                    </span>
                  </div>
                  <button
                    onClick={() => onRemoveItem(item.product.id)}
                    className="ml-2 rounded-md p-1 text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() =>
                        onUpdateQuantity(item.product.id, item.quantity - 1)
                      }
                      className="touch-target flex h-8 w-8 items-center justify-center rounded-md bg-muted text-foreground hover:bg-primary hover:text-primary-foreground transition-colors min-h-[32px] min-w-[32px]"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={() => onEditQuantity?.(item)}
                      disabled={!onEditQuantity}
                      className="w-8 text-center font-mono font-semibold text-foreground text-sm rounded-md hover:bg-muted transition-colors disabled:hover:bg-transparent"
                    >
                      {item.quantity}
                    </button>
                    <button
                      onClick={() =>
                        onUpdateQuantity(item.product.id, item.quantity + 1)
                      }
                      className="touch-target flex h-8 w-8 items-center justify-center rounded-md bg-muted text-foreground hover:bg-primary hover:text-primary-foreground transition-colors min-h-[32px] min-w-[32px]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <span className="font-mono font-bold text-primary text-sm">
                    {(item.product.price * item.quantity).toLocaleString("sr-RS")} РСД
                  </span>
                </div>
              </motion.div>
            ))
          )}
        </AnimatePresence>
      </div>

      {/* Footer */}
      <div className="border-t border-border p-4 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-sm text-muted-foreground">Укупно</span>
          <motion.span
            key={total}
            initial={{ scale: 1.1 }}
            animate={{ scale: 1 }}
            className="font-mono text-2xl font-bold text-foreground"
          >
            {total.toLocaleString("sr-RS")} <span className="text-sm text-muted-foreground">РСД</span>
          </motion.span>
        </div>
        <div className="flex gap-2">
          <button
            onClick={onCheckout}
            disabled={items.length === 0}
            className="flex-1 touch-target rounded-lg gradient-primary py-4 text-base font-bold text-primary-foreground transition-all hover:opacity-90 active:scale-[0.98] disabled:opacity-30 disabled:cursor-not-allowed glow-primary"
          >
            Наплати
          </button>
          {showInternalSale && (
            <button
              onClick={onInternalSale}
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
  );
}
