import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { X, CreditCard, Banknote, ArrowLeftRight, Check, Printer, UserPlus, Landmark } from "lucide-react";
import { Payment } from "@/api/sales";
import { settingsApi, DEFAULT_POS_PREFERENCES } from "@/api/settings";
import { CustomerPickerDialog } from "@/components/pos/CustomerPickerDialog";
import { customerDisplayName, customerTaxId, isBudgetUser, isLoyaltyBuyer, SelectedBuyer } from "@/lib/customer";
import { useShortcuts } from "@/hooks/useShortcuts";

interface PaymentDialogProps {
  open: boolean;
  total: number;
  onClose: () => void;
  onConfirm: (payment: Payment) => Promise<void>;
  /** Optional touch-friendly alternate entry for a screen's own hidden
   * action: when provided, tapping the total box twice in quick succession
   * calls it. Nothing in the UI hints at it - the caller decides (e.g. by
   * license) whether to pass it at all. */
  onSecretDoubleTap?: () => void;
  /** Keyboard alternate for the same action (secret_action binding). Works
   * even when the double-tap gesture is switched off. */
  onSecretKey?: () => void;
}

const DOUBLE_TAP_MS = 450;

type Method = "cash" | "card" | "combo" | "wire_transfer";

// Keeps only digits and a single decimal point, so paste/IME input can
// never sneak in "e", "+", "-" or extra dots that type="number" alone
// still lets through on some touch keyboards.
function sanitizeAmountInput(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, "");
  const firstDot = cleaned.indexOf(".");
  if (firstDot === -1) return cleaned;
  return cleaned.slice(0, firstDot + 1) + cleaned.slice(firstDot + 1).replace(/\./g, "");
}

export function PaymentDialog({ open, total, onClose, onConfirm, onSecretDoubleTap, onSecretKey }: PaymentDialogProps) {
  const lastTapRef = useRef(0);
  const [method, setMethod] = useState<Method>("cash");
  const [cashAmount, setCashAmount] = useState("");
  const [cardAmount, setCardAmount] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [buyer, setBuyer] = useState<SelectedBuyer | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);

  useEffect(() => {
    if (!open) {
      setBuyer(null);
      setPickerOpen(false);
    }
  }, [open]);

  const isLoyalty = buyer?.kind === "customer" && isLoyaltyBuyer(buyer.customer);
  // Wire transfer needs at least a PIB to print on the receipt - a saved
  // customer means this is unpaid debt tracked against their ledger; a
  // one-time PIB-only buyer means the transfer already happened before this
  // sale is rung up (see sell_items' `paid` flag) - either way, not the
  // separate loyalty flow.
  const canWireTransfer = !isLoyalty && buyer != null;
  const cashEmpty = cashAmount.trim() === "";
  const cashValue = parseFloat(cashAmount) || 0;
  const cardValue = parseFloat(cardAmount) || 0;
  const change = method === "cash" ? Math.max(0, (cashEmpty ? total : cashValue) - total) : 0;
  const comboValid = method !== "combo" || (cardValue < total + 0.01 && cashValue + cardValue >= total);
  const confirmDisabled =
    loading || (!isLoyalty && method === "cash" && !cashEmpty && cashValue < total) || (!isLoyalty && method === "combo" && !comboValid);

  const { matches } = useShortcuts();

  function handleAmountKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (confirmDisabled) return;
    if (e.key !== "Enter" && !matches(e, "confirm_payment")) return;
    e.preventDefault();
    handleConfirm();
  }
  const { data: posPrefs } = useQuery({
    queryKey: ["pos-preferences"],
    queryFn: () => settingsApi.getPosPreferences(),
  });
  const quickAmounts = posPrefs?.quick_amounts ?? DEFAULT_POS_PREFERENCES.quick_amounts;

  useEffect(() => {
    if (method === "wire_transfer" && !canWireTransfer) setMethod("cash");
  }, [canWireTransfer, method]);

  // Buyer/payment-type shortcuts - fire regardless of touch_screen_mode,
  // same as the global shortcuts in Index.tsx: these are deliberately
  // configured bindings, not something a stray keystroke produces.
  // Escape closes this dialog too - preventDefault (not just handling it)
  // matters here, since Layout.tsx's own Escape listener checks
  // e.defaultPrevented before jumping home/logging out, so one Escape
  // only ever does one thing. Skipped while the buyer picker is open on
  // top of this - that dialog's own Escape handler closes it first and
  // stops the event from ever reaching here. Registered on the capture
  // phase (see the addEventListener call below) so it runs before
  // Layout's bubble-phase listener regardless of which mounted first -
  // otherwise Layout's (mounted once at app start, long before this
  // dialog ever opens) would always see defaultPrevented still false and
  // navigate home a tick before this handler got the chance to set it.
  useEffect(() => {
    if (!open) return;
    function handler(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (pickerOpen) return;
        e.preventDefault();
        onClose();
      } else if (onSecretKey && matches(e, "secret_action")) {
        e.preventDefault();
        onSecretKey();
      } else if (matches(e, "select_buyer")) {
        e.preventDefault();
        setPickerOpen(true);
      } else if (!isLoyalty && matches(e, "payment_cash")) {
        e.preventDefault();
        setMethod("cash");
      } else if (!isLoyalty && matches(e, "payment_card")) {
        e.preventDefault();
        setMethod("card");
      } else if (!isLoyalty && matches(e, "payment_combo")) {
        e.preventDefault();
        setMethod("combo");
      } else if (!isLoyalty && canWireTransfer && matches(e, "payment_wire_transfer")) {
        e.preventDefault();
        setMethod("wire_transfer");
      }
    }
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [open, matches, isLoyalty, canWireTransfer, pickerOpen, onClose, onSecretKey]);

  async function handleConfirm() {
    let payment: Payment;
    if (isLoyalty && buyer?.kind === "customer") {
      payment = { payment_type: "sponsor", sponsor_buyer_id: buyer.customer.id, cash_amount: 0, card_amount: 0, amount_tendered: 0, change_given: 0 };
    } else if (method === "cash") {
      const tendered = cashEmpty ? total : cashValue;
      payment = { payment_type: "cash", cash_amount: total, amount_tendered: tendered, change_given: Math.max(0, tendered - total) };
    } else if (method === "card") {
      payment = { payment_type: "card", card_amount: total };
    } else if (method === "wire_transfer") {
      payment = { payment_type: "wire_transfer", cash_amount: 0, card_amount: 0, amount_tendered: 0, change_given: 0 };
    } else {
      // Reports sum cash_amount as money kept, so it must exclude the change.
      const cashKept = Math.round((total - cardValue) * 100) / 100;
      payment = { payment_type: "split", cash_amount: cashKept, card_amount: cardValue, amount_tendered: cashValue, change_given: Math.round((cashValue - cashKept) * 100) / 100 };
    }
    const withBuyer: Payment = {
      ...payment,
      customer_id: buyer?.kind === "customer" && !isLoyalty ? buyer.customer.id : null,
      buyer_pib: buyer?.kind === "one_time" ? buyer.pib : null,
    };
    setLoading(true);
    try {
      await onConfirm(withBuyer);
      setConfirmed(true);
      setTimeout(() => {
        setConfirmed(false);
        setCashAmount("");
        setCardAmount("");
        setMethod("cash");
        setBuyer(null);
        onClose();
      }, 1500);
    } catch {
      // error handled by caller
    } finally {
      setLoading(false);
    }
  }

  const methods = [
    { id: "cash" as const, label: "Готовина", icon: Banknote },
    { id: "card" as const, label: "Картица", icon: CreditCard },
    { id: "combo" as const, label: "Комбо", icon: ArrowLeftRight },
    ...(canWireTransfer ? [{ id: "wire_transfer" as const, label: "Безготовинско", icon: Landmark }] : []),
  ];

  return (
    <AnimatePresence>
      {open && (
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
            className="w-full max-w-lg rounded-2xl border border-border bg-card shadow-card overflow-hidden"
          >
            {confirmed ? (
              <motion.div
                initial={{ opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                className="flex flex-col items-center justify-center py-16 px-8"
              >
                <motion.div
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  transition={{ type: "spring", delay: 0.1 }}
                  className="rounded-full bg-success/20 p-4 mb-4"
                >
                  <Check className="h-12 w-12 text-success" />
                </motion.div>
                <h3 className="text-2xl font-bold text-foreground mb-1">Плаћање успешно!</h3>
                <p className="text-muted-foreground flex items-center gap-2">
                  <Printer className="h-4 w-4" /> Обрада...
                </p>
              </motion.div>
            ) : (
              <>
                <div className="flex items-center justify-between border-b border-border px-6 py-4">
                  <h2 className="text-xl font-bold text-foreground font-display">Наплата</h2>
                  <button onClick={onClose} className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <div
                  className="px-6 py-4 border-b border-border bg-secondary/30 select-none"
                  onClick={() => {
                    if (!onSecretDoubleTap || posPrefs?.secret_double_tap === false) return;
                    const now = Date.now();
                    if (now - lastTapRef.current < DOUBLE_TAP_MS) {
                      lastTapRef.current = 0;
                      onSecretDoubleTap();
                    } else {
                      lastTapRef.current = now;
                    }
                  }}
                >
                  <p className="text-sm text-muted-foreground mb-1">Укупно за наплату</p>
                  <p className="font-mono text-4xl font-bold text-foreground">
                    {total.toLocaleString("sr-RS")} <span className="text-lg text-muted-foreground">РСД</span>
                  </p>
                </div>

                <div className="px-6 pt-4">
                  {buyer ? (
                    <div className="flex items-center justify-between gap-2 rounded-lg bg-secondary/50 px-3 py-2.5">
                      <div className="min-w-0">
                        <p className="text-xs text-muted-foreground">
                          👤 {buyer.kind === "one_time" ? "Једнократни купац" : isLoyalty ? "Лојалити" : "Купац"}
                          {buyer.kind === "customer" && isBudgetUser(buyer.customer) && (
                            <span className="ml-1 bg-primary/15 text-primary text-[10px] rounded px-1.5 py-0.5">Буџетски</span>
                          )}
                        </p>
                        <p className="text-sm font-medium text-foreground truncate">
                          {buyer.kind === "customer"
                            ? isLoyalty
                              ? buyer.customer.name
                              : `${customerDisplayName(buyer.customer)} · ${customerTaxId(buyer.customer).label}: ${customerTaxId(buyer.customer).value || "—"}`
                            : `ПИБ: ${buyer.pib}`}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button onClick={() => setPickerOpen(true)} className="rounded-md px-2 py-1 text-xs font-medium text-primary hover:bg-primary/10 transition-colors">
                          Промени
                        </button>
                        <button onClick={() => setBuyer(null)} className="rounded-md p-1.5 text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors">
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      onClick={() => setPickerOpen(true)}
                      className="w-full flex items-center justify-center gap-2 rounded-lg border border-dashed border-border py-2.5 text-sm text-muted-foreground hover:text-foreground hover:border-primary transition-colors touch-target"
                    >
                      <UserPlus className="h-4 w-4" />
                      👤 Купац: Није изабран — Изабери купца
                    </button>
                  )}
                </div>

                {!isLoyalty && (
                <div className="flex gap-2 px-6 pt-4">
                  {methods.map((m) => (
                    <button
                      key={m.id}
                      onClick={() => setMethod(m.id)}
                      className={`flex-1 flex items-center justify-center gap-2 rounded-lg py-3 text-sm font-medium transition-all touch-target ${
                        method === m.id ? "bg-primary text-primary-foreground glow-primary" : "bg-secondary text-secondary-foreground hover:bg-muted"
                      }`}
                    >
                      <m.icon className="h-4 w-4" />
                      {m.label}
                    </button>
                  ))}
                </div>
                )}

                {isLoyalty && (
                  <div className="px-6 pt-4">
                    <div className="rounded-lg bg-amber-500/10 border border-amber-500/20 px-4 py-3 text-sm text-muted-foreground">
                      Без наплате — евидентира се као интерна потрошња лојалити купца.
                    </div>
                  </div>
                )}

                {!isLoyalty && method === "wire_transfer" && (
                  <div className="px-6 pt-4">
                    <div className="rounded-lg bg-primary/10 border border-primary/20 px-4 py-3 text-sm text-muted-foreground">
                      Рачун се издаје одмах, али плаћање остаје неплаћено док уплата не стигне на рачун -
                      означите га као плаћено касније у профилу купца.
                    </div>
                  </div>
                )}

                {!isLoyalty && method !== "wire_transfer" && (
                <div className="px-6 py-4 space-y-4">
                  {(method === "cash" || method === "combo") && (
                    <div>
                      <label className="text-sm text-muted-foreground mb-1 block">
                        {method === "combo" ? "Готовина (РСД)" : "Примљено (РСД)"}
                      </label>
                      <div className="relative">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={cashAmount}
                          onChange={(e) => {
                            const value = sanitizeAmountInput(e.target.value);
                            setCashAmount(value);
                            if (method === "combo") {
                              const cash = parseFloat(value) || 0;
                              const card = Math.max(0, total - cash);
                              setCardAmount(card > 0 ? card.toFixed(2) : "");
                            }
                          }}
                          placeholder={String(total)}
                          autoFocus
                          onKeyDown={handleAmountKeyDown}
                          className="w-full touch-target rounded-lg border border-border bg-secondary pl-4 pr-11 py-3 font-mono text-xl text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-all"
                        />
                        {cashAmount !== "" && (
                          <button
                            type="button"
                            onClick={() => {
                              setCashAmount("");
                              if (method === "combo") setCardAmount(total > 0 ? total.toFixed(2) : "");
                            }}
                            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-2 text-muted-foreground hover:text-foreground touch-target"
                            aria-label="Обриши износ"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                      {method === "cash" && quickAmounts.length > 0 && (() => {
                        const n = quickAmounts.length;
                        const row1Count = n > 4 ? Math.ceil(n / 2) : n;
                        const row1 = quickAmounts.slice(0, row1Count);
                        const row2 = quickAmounts.slice(row1Count);
                        const btnClass = "flex-1 rounded-md bg-muted py-2 text-sm font-mono text-foreground hover:bg-primary hover:text-primary-foreground transition-colors touch-target";
                        return (
                          <div className="flex flex-col gap-2 mt-2">
                            <div className="flex gap-2">
                              {row1.map((amt) => (
                                <button key={amt} onClick={() => setCashAmount(String(amt))} className={btnClass}>
                                  {amt.toLocaleString("sr-RS")}
                                </button>
                              ))}
                            </div>
                            {row2.length > 0 && (
                              <div className="flex gap-2">
                                {row2.map((amt) => (
                                  <button key={amt} onClick={() => setCashAmount(String(amt))} className={btnClass}>
                                    {amt.toLocaleString("sr-RS")}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  )}

                  {(method === "card" || method === "combo") && (
                    <div>
                      <label className="text-sm text-muted-foreground mb-1 block">
                        {method === "combo" ? "Картица (РСД)" : "Износ на картици"}
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={method === "card" ? total.toString() : cardAmount}
                        onChange={(e) => setCardAmount(sanitizeAmountInput(e.target.value))}
                        disabled={method === "card"}
                        readOnly={method === "combo"}
                        placeholder="0"
                        onKeyDown={handleAmountKeyDown}
                        className="w-full touch-target rounded-lg border border-border bg-secondary px-4 py-3 font-mono text-xl text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary disabled:opacity-60 read-only:opacity-80 read-only:cursor-default transition-all"
                      />
                    </div>
                  )}

                  {method === "cash" && cashValue > 0 && (
                    <div className="rounded-lg bg-success/10 border border-success/20 px-4 py-3">
                      <p className="text-sm text-muted-foreground">Кусур</p>
                      <p className="font-mono text-2xl font-bold text-success">
                        {change.toLocaleString("sr-RS")} РСД
                      </p>
                    </div>
                  )}
                </div>
                )}

                <div className="px-6 pb-6">
                  <button
                    onClick={handleConfirm}
                    disabled={confirmDisabled}
                    className="w-full touch-target rounded-lg gradient-primary py-4 text-base font-bold text-primary-foreground transition-all hover:opacity-90 active:scale-[0.98] disabled:opacity-30 disabled:cursor-not-allowed glow-primary"
                  >
                    {loading
                      ? "Обрада..."
                      : isLoyalty
                      ? "Евидентирај (без наплате)"
                      : method === "wire_transfer"
                      ? "Евидентирај (неплаћено)"
                      : "Потврди плаћање"}
                  </button>
                </div>
              </>
            )}
          </motion.div>
          <CustomerPickerDialog
            open={pickerOpen}
            selected={buyer}
            onSelect={(b) => {
              setBuyer(b);
              setPickerOpen(false);
            }}
            onClear={() => {
              setBuyer(null);
              setPickerOpen(false);
            }}
            onClose={() => setPickerOpen(false)}
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
