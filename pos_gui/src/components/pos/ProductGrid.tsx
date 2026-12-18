import { motion } from "framer-motion";
import { Product } from "@/data/products";
import { Pin, Plus } from "lucide-react";

interface ProductGridProps {
  products: Product[];
  onAddToCart: (product: Product) => void;
  showPinButton?: boolean;
  pinnedIds?: Set<number>;
  onTogglePin?: (productId: number) => void;
  pinPosition?: "top-left" | "top-right";
  /** Keyboard-mode-only: index of the arrow-key-navigated tile (see Index.tsx),
   * highlighted so Enter's target is visible without a mouse. */
  selectedIndex?: number | null;
}

export function ProductGrid({
  products,
  onAddToCart,
  showPinButton = false,
  pinnedIds,
  onTogglePin,
  pinPosition = "top-left",
  selectedIndex = null,
}: ProductGridProps) {
  if (products.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center text-muted-foreground">
        <div className="text-center">
          <p className="text-4xl mb-3">🔍</p>
          <p className="text-lg font-medium">Нема резултата</p>
          <p className="text-sm">Покушајте другу претрагу</p>
        </div>
      </div>
    );
  }

  const pinOnRight = pinPosition === "top-right";

  return (
    <div
      className="grid gap-3"
      style={{ gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))" }}
    >
      {products.map((product, index) => {
        const numId = Number(product.id);
        const isPinned = pinnedIds?.has(numId) ?? false;
        const isSelected = selectedIndex === index;
        return (
          <motion.button
            key={product.id}
            whileTap={{ scale: 0.93 }}
            onClick={() => onAddToCart(product)}
            className={`group relative flex flex-col items-center rounded-xl border bg-card p-4 shadow-card transition-all hover:border-primary/50 hover:glow-primary active:bg-secondary touch-target ${
              isSelected ? "border-primary ring-2 ring-primary glow-primary" : "border-border"
            }`}
          >
            <span className="text-4xl mb-2 group-hover:scale-110 transition-transform">
              {product.icon}
            </span>
            <span className="text-sm font-medium text-foreground text-center leading-tight line-clamp-2 mb-2">
              {product.name}
            </span>
            <span className="font-mono text-base font-bold text-primary">
              {product.price.toLocaleString("sr-RS")} РСД
            </span>

            {/* Add-to-cart indicator (shares the top-right corner with the pin
                button, so only one of the two is shown there) */}
            {!(showPinButton && pinOnRight) && (
              <div className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity">
                <div className="rounded-full bg-primary p-1">
                  <Plus className="h-3 w-3 text-primary-foreground" />
                </div>
              </div>
            )}

            {/* Pin button (top-sellers mode) */}
            {showPinButton && onTogglePin && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onTogglePin(numId);
                }}
                title={isPinned ? "Откачи" : "Закачи на врх"}
                className={`absolute top-2 ${pinOnRight ? "right-2" : "left-2"} rounded-full p-1 transition-all ${
                  isPinned
                    ? "bg-amber-400/90 text-amber-900 opacity-100"
                    : "bg-muted/80 text-muted-foreground opacity-0 group-hover:opacity-100"
                }`}
              >
                <Pin className={`h-3 w-3 ${isPinned ? "fill-amber-900" : ""}`} />
              </button>
            )}

            {/* Low-stock badge (only when the same corner isn't used by the pin button) */}
            {!(showPinButton && !pinOnRight) && product.stock <= 5 && (
              <span className="absolute top-2 left-2 text-xs bg-destructive/20 text-destructive px-1.5 py-0.5 rounded-md font-medium">
                {product.stock} ком
              </span>
            )}
          </motion.button>
        );
      })}
    </div>
  );
}
