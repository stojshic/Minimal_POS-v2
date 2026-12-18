import { createContext, useContext, useState, useEffect, useCallback, ReactNode } from "react";
import { Product } from "@/data/products";
import { useAuth } from "@/contexts/AuthContext";

export interface CartItem {
  product: Product;
  quantity: number;
}

export type CartSlot = "A" | "B";

interface StoredCart {
  A: CartItem[];
  B: CartItem[];
  activeSlot: CartSlot;
}

const EMPTY_CART: StoredCart = { A: [], B: [], activeSlot: "A" };

function storageKey(userId: number | undefined): string {
  return `pos-cart-${userId ?? "anon"}`;
}

function loadCart(userId: number | undefined): StoredCart {
  try {
    const raw = localStorage.getItem(storageKey(userId));
    if (!raw) return EMPTY_CART;
    const parsed = JSON.parse(raw);
    return {
      A: Array.isArray(parsed.A) ? parsed.A : [],
      B: Array.isArray(parsed.B) ? parsed.B : [],
      activeSlot: parsed.activeSlot === "B" ? "B" : "A",
    };
  } catch {
    return EMPTY_CART;
  }
}

interface CartContextValue {
  items: CartItem[];
  total: number;
  itemCount: number;
  activeSlot: CartSlot;
  addItem: (product: Product, quantity?: number) => void;
  removeItem: (productId: string) => void;
  updateQuantity: (productId: string, quantity: number) => void;
  clearCart: () => void;
  toggleSlot: () => void;
  setActiveSlot: (slot: CartSlot) => void;
}

const CartContext = createContext<CartContextValue | null>(null);

// Mounted above the router (in App.tsx) so switching screens never throws
// the basket away - only a fresh `npm run dev` reload or a different
// identity (see below) resets it. Backed by localStorage, keyed per logged
// in user id: two terminals never share a browser profile, and two
// cashiers sharing one terminal still get separate baskets by key, not
// just by habit.
export function CartProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [stored, setStored] = useState<StoredCart>(() => loadCart(user?.id));

  // A different cashier logging in on the same shared terminal must not
  // see the previous one's basket - mirrors AuthContext's own "wipe
  // everything on identity change" handling (there: the query cache),
  // applied here to this client-only store instead.
  useEffect(() => {
    setStored(loadCart(user?.id));
  }, [user?.id]);

  useEffect(() => {
    localStorage.setItem(storageKey(user?.id), JSON.stringify(stored));
  }, [stored, user?.id]);

  const activeSlot = stored.activeSlot;
  const items = stored[activeSlot];

  const addItem = useCallback((product: Product, quantity: number = 1) => {
    setStored((prev) => {
      const list = prev[prev.activeSlot];
      const existing = list.find((i) => i.product.id === product.id);
      const nextList = existing
        ? list.map((i) => (i.product.id === product.id ? { ...i, quantity: i.quantity + quantity } : i))
        : [...list, { product, quantity }];
      return { ...prev, [prev.activeSlot]: nextList };
    });
  }, []);

  const removeItem = useCallback((productId: string) => {
    setStored((prev) => ({
      ...prev,
      [prev.activeSlot]: prev[prev.activeSlot].filter((i) => i.product.id !== productId),
    }));
  }, []);

  const updateQuantity = useCallback((productId: string, quantity: number) => {
    setStored((prev) => {
      const list = prev[prev.activeSlot];
      const nextList =
        quantity <= 0
          ? list.filter((i) => i.product.id !== productId)
          : list.map((i) => (i.product.id === productId ? { ...i, quantity } : i));
      return { ...prev, [prev.activeSlot]: nextList };
    });
  }, []);

  const clearCart = useCallback(() => {
    setStored((prev) => ({ ...prev, [prev.activeSlot]: [] }));
  }, []);

  const toggleSlot = useCallback(() => {
    setStored((prev) => ({ ...prev, activeSlot: prev.activeSlot === "A" ? "B" : "A" }));
  }, []);

  const setActiveSlot = useCallback((slot: CartSlot) => {
    setStored((prev) => ({ ...prev, activeSlot: slot }));
  }, []);

  const total = items.reduce((sum, i) => sum + i.product.price * i.quantity, 0);
  const itemCount = items.reduce((sum, i) => sum + i.quantity, 0);

  return (
    <CartContext.Provider
      value={{ items, total, itemCount, activeSlot, addItem, removeItem, updateQuantity, clearCart, toggleSlot, setActiveSlot }}
    >
      {children}
    </CartContext.Provider>
  );
}

export function useCartContext(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCartContext must be used within a CartProvider");
  return ctx;
}
