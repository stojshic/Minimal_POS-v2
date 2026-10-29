import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, CreditCard, Banknote, ArrowLeftRight, Check, Printer } from "lucide-react";
import { Payment } from "@/api/sales";
import { getQuickAmounts } from "@/pages/SettingsPage";

interface PaymentDialogProps {
  open: boolean;
  total: number;
  onClose: () => void;
  onConfirm: (payment: Payment) => Promise<void>;
}

type Method = "cash" | "card" | "combo";

export function PaymentDialog({ open, total, onClose, onConfirm }: PaymentDialogProps) {
  const [method, setMethod] = useState<Method>("cash");
  const [cashAmount, setCashAmount] = useState("");
  const [cardAmount, setCardAmount] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [loading, setLoading] = useState(false);

  const cashEmpty = cashAmount.trim() === "";
  const cashValue = parseFloat(cashAmount) || 0;
  const cardValue = parseFloat(cardAmount) || 0;
  const change = method === "cash" ? Math.max(0, (cashEmpty ? total : cashValue) - total) : 0;
  const comboValid = method !== "combo" || cashValue + cardValue >= total;
  const quickAmounts = getQuickAmounts();

  async function handleConfirm() {
    let payment: Payment;
    if (method === "cash") {
      const tendered = cashEmpty ? total : cashValue;
      payment = { payment_type: "cash", cash_amount: total, amount_tendered: tendered, change_given: Math.max(0, tendered - total) };
    } else if (method === "card") {
      payment = { payment_type: "card", card_amount: total };
    } else {
      payment = { payment_type: "split", cash_amount: cashValue, card_amount: cardValue, amount_tendered: cashValue, change_given: 0 };
    }
    setLoading(true);
    try {
      await onConfirm(payment);
      setConfirmed(true);
      setTimeout(() => {
        setConfirmed(false);
        setCashAmount("");
        setCardAmount("");
        setMethod("cash");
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

                <div className="px-6 py-4 border-b border-border bg-secondary/30">
                  <p className="text-sm text-muted-foreground mb-1">Укупно за наплату</p>
                  <p className="font-mono text-4xl font-bold text-foreground">
                    {total.toLocaleString("sr-RS")} <span className="text-lg text-muted-foreground">РСД</span>
                  </p>
                </div>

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

                <div className="px-6 py-4 space-y-4">
                  {(method === "cash" || method === "combo") && (
                    <div>
                      <label className="text-sm text-muted-foreground mb-1 block">
                        {method === "combo" ? "Готовина (РСД)" : "Примљено (РСД)"}
                      </label>
                      <input
                        type="number"
                        value={cashAmount}
                        onChange={(e) => {
                          setCashAmount(e.target.value);
                          if (method === "combo") {
                            const cash = parseFloat(e.target.value) || 0;
                            const card = Math.max(0, total - cash);
                            setCardAmount(card > 0 ? card.toFixed(2) : "");
                          }
                        }}
                        placeholder={total}
                        autoFocus
                        className="w-full touch-target rounded-lg border border-border bg-secondary px-4 py-3 font-mono text-xl text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-all"
                      />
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
                        type="number"
                        value={method === "card" ? total.toString() : cardAmount}
                        onChange={(e) => setCardAmount(e.target.value)}
                        disabled={method === "card"}
                        readOnly={method === "combo"}
                        placeholder="0"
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

                <div className="px-6 pb-6">
                  <button
                    onClick={handleConfirm}
                    disabled={loading || (method === "cash" && !cashEmpty && cashValue < total) || (method === "combo" && !comboValid)}
                    className="w-full touch-target rounded-lg gradient-primary py-4 text-base font-bold text-primary-foreground transition-all hover:opacity-90 active:scale-[0.98] disabled:opacity-30 disabled:cursor-not-allowed glow-primary"
                  >
                    {loading ? "Обрада..." : "Потврди плаћање"}
                  </button>
                </div>
              </>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
