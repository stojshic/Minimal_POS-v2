import { motion } from "framer-motion";
import { Product } from "@/data/products";
import { Plus } from "lucide-react";

interface ProductGridProps {
  products: Product[];
  onAddToCart: (product: Product) => void;
}

export function ProductGrid({ products, onAddToCart }: ProductGridProps) {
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
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
      {products.map((product) => (
        <motion.button
          key={product.id}
          whileTap={{ scale: 0.93 }}
          onClick={() => onAddToCart(product)}
          className="group relative flex flex-col items-center rounded-xl border border-border bg-card p-4 shadow-card transition-all hover:border-primary/50 hover:glow-primary active:bg-secondary touch-target"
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
          <div className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity">
            <div className="rounded-full bg-primary p-1">
              <Plus className="h-3 w-3 text-primary-foreground" />
            </div>
          </div>
          {product.stock <= 5 && (
            <span className="absolute top-2 left-2 text-xs bg-destructive/20 text-destructive px-1.5 py-0.5 rounded-md font-medium">
              {product.stock} ком
            </span>
          )}
        </motion.button>
      ))}
    </div>
  );
}
