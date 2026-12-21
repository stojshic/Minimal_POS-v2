import { useState, FormEvent, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { Lock, User, Eye, EyeOff, Delete, ArrowLeft, KeyRound } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { authApi } from "@/api/auth";

type Mode = "pin-grid" | "pin-pad" | "password";

function PasswordForm({ onSwitchToPin, showSwitchLink }: { onSwitchToPin: () => void; showSwitchLink: boolean }) {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await login(username, password);
      navigate("/", { replace: true });
    } catch (err: any) {
      setError(err?.message || "Погрешно корисничко име или лозинка");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="rounded-2xl border border-border bg-card p-6 shadow-card space-y-4">
      <div>
        <label className="text-xs font-medium text-muted-foreground mb-1.5 block">
          Корисничко име
        </label>
        <div className="relative">
          <User className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <input
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="admin"
            required
            autoFocus
            data-osk-managed
            className="w-full touch-target rounded-lg border border-border bg-secondary pl-10 pr-4 py-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors"
          />
        </div>
      </div>

      <div>
        <label className="text-xs font-medium text-muted-foreground mb-1.5 block">
          Лозинка
        </label>
        <div className="relative">
          <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <input
            type={showPass ? "text" : "password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            required
            data-osk-managed
            className="w-full touch-target rounded-lg border border-border bg-secondary pl-10 pr-10 py-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors"
          />
          <button
            type="button"
            onClick={() => setShowPass(!showPass)}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
          >
            {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {error && (
        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2"
        >
          {error}
        </motion.p>
      )}

      <button
        type="submit"
        disabled={loading}
        className="w-full touch-target rounded-lg gradient-primary py-3 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all disabled:opacity-50 disabled:cursor-not-allowed glow-primary"
      >
        {loading ? "Пријављивање..." : "Пријави се"}
      </button>

      {showSwitchLink && (
        <button
          type="button"
          onClick={onSwitchToPin}
          className="w-full flex items-center justify-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors pt-1"
        >
          <KeyRound className="h-3.5 w-3.5" />
          Брза пријава (ПИН)
        </button>
      )}
    </form>
  );
}

const LoginPage = () => {
  const { loginWithPin } = useAuth();
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>("pin-grid");
  const [selected, setSelected] = useState<{ id: number; full_name: string } | null>(null);
  const [pin, setPin] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const { data: pinUsers = [], isLoading: pinUsersLoading } = useQuery({
    queryKey: ["pin-users"],
    queryFn: () => authApi.pinUsers(),
  });

  // No cashier has a PIN set up yet - go straight to the password form,
  // there's nothing useful to show on a quick-switch tile grid.
  useEffect(() => {
    if (!pinUsersLoading && pinUsers.length === 0) setMode("password");
  }, [pinUsersLoading, pinUsers.length]);

  async function submitPin() {
    if (!selected || !pin) return;
    setError("");
    setLoading(true);
    try {
      await loginWithPin(selected.id, pin);
      navigate("/", { replace: true });
    } catch (err: any) {
      setError(err?.message || "Погрешан ПИН");
      setPin("");
    } finally {
      setLoading(false);
    }
  }

  function pressDigit(d: string) {
    setError("");
    setPin((p) => (p.length < 8 ? p + d : p));
  }

  // Let a physical keyboard drive the PIN pad too (digits, Backspace, Enter).
  useEffect(() => {
    if (mode !== "pin-pad") return;
    const handler = (e: KeyboardEvent) => {
      if (e.key >= "0" && e.key <= "9") pressDigit(e.key);
      else if (e.key === "Backspace") setPin((p) => p.slice(0, -1));
      else if (e.key === "Enter") submitPin();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, pin, selected]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <motion.div
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
        className="w-full max-w-sm"
      >
        {/* Logo */}
        <div className="flex flex-col items-center mb-8">
          <div className="h-14 w-14 rounded-2xl gradient-primary flex items-center justify-center mb-4 shadow-lg glow-primary">
            <span className="text-2xl font-bold text-primary-foreground font-mono">M</span>
          </div>
          <h1 className="text-2xl font-bold text-foreground font-display">MinimalPOS</h1>
          <p className="text-sm text-muted-foreground mt-1">Пријавите се да бисте наставили</p>
        </div>

        <AnimatePresence mode="wait">
          {mode === "pin-grid" && (
            <motion.div
              key="pin-grid"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="rounded-2xl border border-border bg-card p-6 shadow-card space-y-4"
            >
              <p className="text-sm text-muted-foreground text-center">Изаберите своје име</p>
              <div className="grid grid-cols-2 gap-3">
                {pinUsers.map((u) => (
                  <button
                    key={u.id}
                    onClick={() => { setSelected(u); setPin(""); setError(""); setMode("pin-pad"); }}
                    className="flex flex-col items-center gap-2 rounded-xl border border-border bg-secondary/30 p-4 text-sm font-medium text-foreground hover:border-primary hover:bg-secondary transition-colors touch-target"
                  >
                    <div className="h-10 w-10 rounded-full gradient-primary flex items-center justify-center">
                      <span className="text-sm font-bold text-primary-foreground">
                        {u.full_name.charAt(0).toUpperCase()}
                      </span>
                    </div>
                    <span className="truncate w-full text-center">{u.full_name}</span>
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setMode("password")}
                className="w-full text-xs text-muted-foreground hover:text-foreground transition-colors pt-1"
              >
                Пријава лозинком
              </button>
            </motion.div>
          )}

          {mode === "pin-pad" && selected && (
            <motion.div
              key="pin-pad"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="rounded-2xl border border-border bg-card p-6 shadow-card space-y-4"
            >
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => { setMode("pin-grid"); setPin(""); setError(""); }}
                  className="rounded-lg p-1.5 text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <p className="text-sm font-medium text-foreground">{selected.full_name}</p>
              </div>

              <div className="flex items-center justify-center gap-2 py-2">
                {Array.from({ length: Math.max(pin.length, 1) }).map((_, i) => (
                  <span
                    key={i}
                    className={`h-3 w-3 rounded-full ${i < pin.length ? "bg-primary" : "bg-secondary border border-border"}`}
                  />
                ))}
              </div>

              {error && (
                <motion.p
                  initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                  className="text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2 text-center"
                >
                  {error}
                </motion.p>
              )}

              <div className="grid grid-cols-3 gap-2">
                {["1","2","3","4","5","6","7","8","9"].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => pressDigit(d)}
                    className="rounded-lg bg-secondary py-3.5 text-lg font-mono font-medium text-foreground hover:bg-muted transition-colors touch-target"
                  >
                    {d}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setPin((p) => p.slice(0, -1))}
                  className="rounded-lg bg-secondary py-3.5 flex items-center justify-center text-foreground hover:bg-muted transition-colors touch-target"
                >
                  <Delete className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => pressDigit("0")}
                  className="rounded-lg bg-secondary py-3.5 text-lg font-mono font-medium text-foreground hover:bg-muted transition-colors touch-target"
                >
                  0
                </button>
                <button
                  type="button"
                  onClick={submitPin}
                  disabled={loading || !pin}
                  className="rounded-lg gradient-primary py-3.5 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all disabled:opacity-40 disabled:cursor-not-allowed touch-target glow-primary"
                >
                  ОК
                </button>
              </div>
            </motion.div>
          )}

          {mode === "password" && (
            <motion.div key="password" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <PasswordForm
                showSwitchLink={pinUsers.length > 0}
                onSwitchToPin={() => setMode("pin-grid")}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
};

export default LoginPage;
