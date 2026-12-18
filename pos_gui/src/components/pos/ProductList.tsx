import { useEffect, useRef } from "react";
import { Product } from "@/data/products";

interface ProductListProps {
  products: Product[];
  onAddToCart: (product: Product) => void;
  /** Index of the arrow-key-navigated row (see Index.tsx), highlighted so
   * Enter's target is visible without a mouse, and auto-scrolled into view. */
  selectedIndex?: number | null;
}

// Dense, keyboard-first alternative to ProductGrid's big touch tiles - one
// row per item instead of a tile, so many more fit on screen at once and a
// cashier can scan ID/barcode/stock without hovering each tile.
export function ProductList({ products, onAddToCart, selectedIndex = null }: ProductListProps) {
  const selectedRef = useRef<HTMLTableRowElement>(null);

  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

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

  return (
    <table className="w-full border-collapse text-sm">
      <thead className="sticky top-0 bg-card z-10">
        <tr className="border-b border-border text-left text-xs text-muted-foreground">
          <th className="px-3 py-2 font-medium w-16">ID</th>
          <th className="px-3 py-2 font-medium">Артикал</th>
          <th className="px-3 py-2 font-medium w-32">Баркод</th>
          <th className="px-3 py-2 font-medium w-28 text-right">Цена</th>
          <th className="px-3 py-2 font-medium w-24 text-right">Стање</th>
        </tr>
      </thead>
      <tbody>
        {products.map((product, index) => {
          const isSelected = selectedIndex === index;
          return (
            <tr
              key={product.id}
              ref={isSelected ? selectedRef : undefined}
              onClick={() => onAddToCart(product)}
              className={`cursor-pointer border-b border-border/50 transition-colors ${
                isSelected ? "bg-primary/20" : "hover:bg-secondary/50"
              }`}
            >
              <td className="px-3 py-2 font-mono text-muted-foreground">{product.id}</td>
              <td className="px-3 py-2 font-medium text-foreground">{product.name}</td>
              <td className="px-3 py-2 font-mono text-xs text-muted-foreground">{product.barcode}</td>
              <td className="px-3 py-2 font-mono text-right text-primary font-bold">
                {product.price.toLocaleString("sr-RS")}
              </td>
              <td
                className={`px-3 py-2 font-mono text-right ${
                  product.stock <= 5 ? "text-destructive font-semibold" : "text-foreground"
                }`}
              >
                {product.stock}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
