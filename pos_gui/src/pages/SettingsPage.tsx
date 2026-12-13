import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";

import { motion } from "framer-motion";
import { Save, Store, Receipt, ShieldCheck, KeyRound, RefreshCw } from "lucide-react";
import { settingsApi, PosPreferences, DEFAULT_POS_PREFERENCES } from "@/api/settings";
import { authApi } from "@/api/auth";
import { licenseApi } from "@/api/license";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { useFeatures } from "@/hooks/useFeatures";

export const ALL_BILLS = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
const MAX_QUICK_AMOUNTS = 8;

const RECEIPT_CLOSE_OPTIONS = [
  { value: 2000, label: "2 секунде" },
  { value: 3000, label: "3 секунде" },
  { value: 5000, label: "5 секунди" },
  { value: 10000, label: "10 секунди" },
  { value: 0, label: "Не затварај" },
];

function MyAccountCard({
  isAdmin, onChangePassword, onChangePin,
}: {
  isAdmin: boolean;
  onChangePassword: (current: string, next: string) => Promise<any>;
  onChangePin: (current: string, pin: string) => Promise<any>;
}) {
  const { toast } = useToast();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [clearPin, setClearPin] = useState(false);
  const [saving, setSaving] = useState(false);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!currentPassword) {
      toast({ variant: "destructive", description: "Унесите тренутну лозинку" });
      return;
    }
    if (!newPassword && !newPin && !clearPin) {
      toast({ variant: "destructive", description: "Нема измена за чување" });
      return;
    }
    if (newPassword && newPassword !== confirmPassword) {
      toast({ variant: "destructive", description: "Лозинке се не поклапају" });
      return;
    }
    if (newPin && newPin !== confirmPin) {
      toast({ variant: "destructive", description: "ПИН-ови се не поклапају" });
      return;
    }
    setSaving(true);
    try {
      if (newPassword) await onChangePassword(currentPassword, newPassword);
      if (newPin) await onChangePin(currentPassword, newPin);
      else if (clearPin) await onChangePin(currentPassword, "");
      setCurrentPassword(""); setNewPassword(""); setConfirmPassword("");
      setNewPin(""); setConfirmPin(""); setClearPin(false);
    } catch {
      // error toast already shown by the mutation's onError
    } finally {
      setSaving(false);
    }
  }

  return (
    <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 }}
      className="rounded-xl border border-border bg-card p-5 shadow-card">
      <div className="flex items-center gap-2 mb-5">
        <KeyRound className="h-4 w-4 text-primary" />
        <h3 className="font-semibold text-foreground">Мој налог</h3>
      </div>
      <form onSubmit={handleSave} className="space-y-4">
        <div>
          <label className="text-xs text-muted-foreground mb-1 block">Тренутна лозинка *</label>
          <input type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)}
            className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors touch-target" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">Нова лозинка</label>
            <input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)}
              className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors touch-target" />
          </div>
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">Потврди лозинку</label>
            <input type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors touch-target" />
          </div>
        </div>

        {!isAdmin && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Нови ПИН (1-8 цифара)</label>
              <input
                type="password" inputMode="numeric" pattern="[0-9]*"
                value={newPin}
                onChange={(e) => { setNewPin(e.target.value.replace(/\D/g, "").slice(0, 8)); setClearPin(false); }}
                className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors touch-target font-mono" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Потврди ПИН</label>
              <input
                type="password" inputMode="numeric" pattern="[0-9]*"
                value={confirmPin}
                onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, "").slice(0, 8))}
                className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors touch-target font-mono" />
            </div>
            <label className="col-span-2 flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
              <input type="checkbox" checked={clearPin}
                onChange={(e) => { setClearPin(e.target.checked); if (e.target.checked) { setNewPin(""); setConfirmPin(""); } }}
                className="h-3.5 w-3.5 rounded border-border accent-destructive" />
              Уклони ПИН за брзу пријаву
            </label>
          </div>
        )}

        <button type="submit" disabled={saving}
          className="w-full flex items-center justify-center gap-2 rounded-lg gradient-primary py-3 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all disabled:opacity-50 glow-primary touch-target">
          <Save className="h-4 w-4" />
          {saving ? "Чување..." : "Сачувај"}
        </button>
      </form>
    </motion.div>
  );
}

const SettingsPage = () => {
  const { toast } = useToast();
  const { isAdmin } = useAuth();
  const { features } = useFeatures();
  const qc = useQueryClient();
  const { data: licenseStatus } = useQuery({
    queryKey: ["license-status"],
    queryFn: licenseApi.getStatus,
    staleTime: 60 * 60 * 1000,
    enabled: isAdmin,
  });
  const [form, setForm] = useState({
    name: "", address: "", pib: "", pfr_number: "", cashier: "",
  });
  const [topSellersLimit, setTopSellersLimit] = useState<string>(String(DEFAULT_POS_PREFERENCES.top_sellers_limit));
  const [quickAmounts, setQuickAmounts] = useState<number[]>(DEFAULT_POS_PREFERENCES.quick_amounts);
  const [receiptCloseMs, setReceiptCloseMsState] = useState<number>(DEFAULT_POS_PREFERENCES.receipt_close_ms);

  const { data: serverSettings, isLoading } = useQuery({
    queryKey: ["settings"],
    queryFn: () => settingsApi.get(),
    enabled: isAdmin,
  });

  const { data: posPrefs } = useQuery({
    queryKey: ["pos-preferences"],
    queryFn: () => settingsApi.getPosPreferences(),
  });

  useEffect(() => {
    if (posPrefs) {
      setReceiptCloseMsState(posPrefs.receipt_close_ms);
      setTopSellersLimit(String(posPrefs.top_sellers_limit));
      setQuickAmounts(posPrefs.quick_amounts);
    }
  }, [posPrefs]);

  const posPrefsMutation = useMutation({
    mutationFn: (data: PosPreferences) => settingsApi.setPosPreferences(data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["pos-preferences"] }),
    onError: () => toast({ variant: "destructive", description: "Грешка при чувању" }),
  });

  function savePosPrefs(next: Partial<PosPreferences>) {
    posPrefsMutation.mutate({
      receipt_close_ms: receiptCloseMs,
      top_sellers_limit: parseInt(topSellersLimit, 10) || DEFAULT_POS_PREFERENCES.top_sellers_limit,
      quick_amounts: quickAmounts,
      ...next,
    });
  }

  const changePasswordMutation = useMutation({
    mutationFn: ({ current, next }: { current: string; next: string }) => authApi.changePassword(current, next),
    onSuccess: () => toast({ description: "Лозинка промењена" }),
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка" }),
  });

  const changePinMutation = useMutation({
    mutationFn: ({ current, pin }: { current: string; pin: string }) => authApi.changePin(current, pin),
    onSuccess: (_, vars) => toast({ description: vars.pin ? "ПИН сачуван" : "ПИН уклоњен" }),
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка" }),
  });

  const recheckLicenseMutation = useMutation({
    mutationFn: () => licenseApi.recheck(),
    onSuccess: (data) => {
      qc.setQueryData(["license-status"], data);
      toast({ description: data.fiscal_mode ? "Лиценца проверена - активна" : "Лиценца проверена - није активна" });
    },
    onError: () => toast({ variant: "destructive", description: "Грешка при провери лиценце" }),
  });

  const { data: paymentTypeEditPermission } = useQuery({
    queryKey: ["payment-type-edit-permission"],
    queryFn: () => settingsApi.getPaymentTypeEditPermission(),
    enabled: isAdmin,
  });

  const paymentTypeEditPermissionMutation = useMutation({
    mutationFn: (value: "admin" | "everyone") => settingsApi.setPaymentTypeEditPermission(value),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["payment-type-edit-permission"] });
      toast({ description: "Подешавање сачувано" });
    },
    onError: () => toast({ variant: "destructive", description: "Грешка при чувању" }),
  });

  const { data: reopenedOrderEditPermission } = useQuery({
    queryKey: ["reopened-order-edit-permission"],
    queryFn: () => settingsApi.getReopenedOrderEditPermission(),
    enabled: isAdmin,
  });

  const reopenedOrderEditPermissionMutation = useMutation({
    mutationFn: (value: "allowed" | "disallowed") => settingsApi.setReopenedOrderEditPermission(value),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["reopened-order-edit-permission"] });
      toast({ description: "Подешавање сачувано" });
    },
    onError: () => toast({ variant: "destructive", description: "Грешка при чувању" }),
  });

  useEffect(() => {
    if (serverSettings) {
      setForm({
        name: serverSettings.name || "",
        address: serverSettings.address || "",
        pib: serverSettings.pib || "",
        pfr_number: serverSettings.pfr_number || "",
        cashier: serverSettings.cashier || "",
      });
    }
  }, [serverSettings]);

  const saveMutation = useMutation({
    mutationFn: () => settingsApi.update(form),
    onSuccess: () => toast({ description: "Подешавања сачувана" }),
    onError: () => toast({ variant: "destructive", description: "Грешка при чувању" }),
  });

  function set(field: string, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  function handleReceiptCloseChange(ms: number) {
    setReceiptCloseMsState(ms);
    savePosPrefs({ receipt_close_ms: ms });
  }

  function handleToggleBill(bill: number) {
    const enabled = quickAmounts.includes(bill);
    let next: number[];
    if (enabled) {
      next = quickAmounts.filter((b) => b !== bill);
    } else {
      if (quickAmounts.length >= MAX_QUICK_AMOUNTS) return;
      next = [...ALL_BILLS.filter((b) => quickAmounts.includes(b) || b === bill)];
    }
    setQuickAmounts(next);
    savePosPrefs({ quick_amounts: next });
  }

  function handleTopSellersLimitChange(raw: string) {
    setTopSellersLimit(raw);
    const n = parseInt(raw, 10);
    if (!isNaN(n) && n >= 1 && n <= 200) {
      savePosPrefs({ top_sellers_limit: n });
    }
  }

  return (
    <div className="flex flex-col h-[calc(100vh-var(--topbar-h,48px))] overflow-auto p-4 lg:p-6 gap-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground font-display">Подешавања</h1>
        <p className="text-sm text-muted-foreground">Конфигурација продавнице</p>
      </div>

      {isLoading ? (
        <p className="text-muted-foreground text-sm">Учитавање...</p>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <div className="flex flex-col gap-6">
          {/* Store settings - admin only */}
          {isAdmin && (
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}
              className="rounded-xl border border-border bg-card p-5 shadow-card">
              <div className="flex items-center gap-2 mb-5">
                <Store className="h-4 w-4 text-primary" />
                <h3 className="font-semibold text-foreground">Подаци о продавници</h3>
              </div>
              <div className="space-y-4">
                {[
                  { field: "name", label: "Назив продавнице" },
                  { field: "address", label: "Адреса" },
                  { field: "pib", label: "ПИБ" },
                  { field: "pfr_number", label: "Број ПФР" },
                  { field: "cashier", label: "Подразумевани касир" },
                ].map(({ field, label }) => (
                  <div key={field}>
                    <label className="text-xs text-muted-foreground mb-1 block">{label}</label>
                    <input
                      value={(form as any)[field]}
                      onChange={(e) => set(field, e.target.value)}
                      className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors touch-target"
                    />
                  </div>
                ))}
              </div>
              <button
                onClick={() => saveMutation.mutate()}
                disabled={saveMutation.isPending}
                className="mt-5 w-full flex items-center justify-center gap-2 rounded-lg gradient-primary py-3 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all disabled:opacity-50 glow-primary touch-target"
              >
                <Save className="h-4 w-4" />
                {saveMutation.isPending ? "Чување..." : "Сачувај подешавања"}
              </button>
            </motion.div>
          )}

          {/* Self-service account - everyone */}
          <MyAccountCard
            isAdmin={isAdmin}
            onChangePassword={(current, next) => changePasswordMutation.mutateAsync({ current, next })}
            onChangePin={(current, pin) => changePinMutation.mutateAsync({ current, pin })}
          />
        </div>

        <div className="flex flex-col gap-6">
          {/* License status - admin only */}
          {isAdmin && (
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 }}
              className="rounded-xl border border-border bg-card p-5 shadow-card">
              <div className="flex items-center gap-2 mb-5">
                <ShieldCheck className="h-4 w-4 text-primary" />
                <h3 className="font-semibold text-foreground">Лиценца</h3>
              </div>
              <div className="space-y-1.5 text-sm mb-4">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Статус</span>
                  <span className={licenseStatus?.fiscal_mode ? "text-success font-medium" : "text-destructive font-medium"}>
                    {licenseStatus?.fiscal_mode ? "Активна" : "Неактивна / истекла"}
                  </span>
                </div>
                {licenseStatus?.expires_at && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Истиче</span>
                    <span className="text-foreground font-mono text-xs">{licenseStatus.expires_at.slice(0, 10)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Додаци</span>
                  <span className="text-foreground text-xs text-right">
                    {licenseStatus?.features && Object.values(licenseStatus.features).some(Boolean)
                      ? Object.entries(licenseStatus.features).filter(([, v]) => v).map(([k]) => (
                          { quantities: "Количине", tables: "Столови", multi_cashier: "Више касира", b2b: "B2B" } as Record<string, string>
                        )[k]).join(", ")
                      : "—"}
                  </span>
                </div>
              </div>
              <button
                onClick={() => recheckLicenseMutation.mutate()}
                disabled={recheckLicenseMutation.isPending}
                className="w-full flex items-center justify-center gap-2 rounded-lg border border-border py-2.5 text-sm font-medium text-foreground hover:bg-muted transition-colors touch-target disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${recheckLicenseMutation.isPending ? "animate-spin" : ""}`} />
                {recheckLicenseMutation.isPending ? "Провера..." : "Провери лиценцу сада"}
              </button>
              <p className="text-xs text-muted-foreground/70 mt-2">
                Апликација иначе сама проверава лиценцу највише једном дневно - користите ово ако сте управо платили или изменили додатке.
              </p>
            </motion.div>
          )}

          {/* POS behaviour */}
          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}
            className="rounded-xl border border-border bg-card p-5 shadow-card">
            <div className="flex items-center gap-2 mb-5">
              <Receipt className="h-4 w-4 text-primary" />
              <h3 className="font-semibold text-foreground">POS подешавања</h3>
            </div>
            <div className="space-y-5">
              <div>
                <label className="text-xs text-muted-foreground mb-2 block">
                  Аутоматско затварање рачуна
                </label>
                <div className="grid grid-cols-1 gap-2">
                  {RECEIPT_CLOSE_OPTIONS.map(({ value, label }) => (
                    <button
                      key={value}
                      onClick={() => handleReceiptCloseChange(value)}
                      className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-sm font-medium transition-all touch-target ${
                        receiptCloseMs === value
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border bg-secondary/30 text-foreground hover:bg-secondary"
                      }`}
                    >
                      {label}
                      {receiptCloseMs === value && <span className="ml-auto text-xs text-primary font-normal">Активно</span>}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-xs text-muted-foreground mb-1 block">
                  🔥 Број артикала у „Најпродаваније"
                </label>
                <p className="text-xs text-muted-foreground/70 mb-2">
                  Закачени артикли нису укључени у овај број — увек се приказују на врху.
                </p>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={topSellersLimit}
                  onChange={(e) => handleTopSellersLimitChange(e.target.value)}
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors touch-target"
                  placeholder="30"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs text-muted-foreground">Брзи износи (новчанице)</label>
                  <span className={`text-xs font-medium ${quickAmounts.length >= MAX_QUICK_AMOUNTS ? "text-destructive" : "text-muted-foreground"}`}>
                    {quickAmounts.length}/{MAX_QUICK_AMOUNTS}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground/70 mb-2">
                  Видљиви на екрану плаћања. Максимум {MAX_QUICK_AMOUNTS}.
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {ALL_BILLS.map((bill) => {
                    const active = quickAmounts.includes(bill);
                    const disabled = !active && quickAmounts.length >= MAX_QUICK_AMOUNTS;
                    return (
                      <button
                        key={bill}
                        onClick={() => handleToggleBill(bill)}
                        disabled={disabled}
                        className={`rounded-lg border px-3 py-2.5 text-sm font-mono font-medium transition-all touch-target ${
                          active
                            ? "border-primary bg-primary/10 text-primary"
                            : disabled
                            ? "border-border bg-secondary/10 text-muted-foreground/40 cursor-not-allowed"
                            : "border-border bg-secondary/30 text-foreground hover:bg-secondary"
                        }`}
                      >
                        {bill.toLocaleString("sr-RS")}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </motion.div>

          {isAdmin && (features.multi_cashier || features.tables) && (
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }}
              className="rounded-xl border border-border bg-card p-5 shadow-card">
              <div className="flex items-center gap-2 mb-5">
                <ShieldCheck className="h-4 w-4 text-primary" />
                <h3 className="font-semibold text-foreground">Дозволе</h3>
              </div>
              {features.multi_cashier && (
                <div>
                  <label className="text-xs text-muted-foreground mb-2 block">
                    Ко може да мења начин плаћања (готовина/картица) након продаје
                  </label>
                  <div className="grid grid-cols-1 gap-2">
                    {([
                      { value: "admin" as const, label: "Само администратор" },
                      { value: "everyone" as const, label: "Сви (и касири)" },
                    ]).map(({ value, label }) => (
                      <button
                        key={value}
                        onClick={() => paymentTypeEditPermissionMutation.mutate(value)}
                        disabled={paymentTypeEditPermissionMutation.isPending}
                        className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-sm font-medium transition-all touch-target disabled:opacity-50 ${
                          (paymentTypeEditPermission?.value ?? "admin") === value
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border bg-secondary/30 text-foreground hover:bg-secondary"
                        }`}
                      >
                        {label}
                        {(paymentTypeEditPermission?.value ?? "admin") === value && (
                          <span className="ml-auto text-xs text-primary font-normal">Активно</span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {features.tables && (
                <div className="mt-5">
                  <label className="text-xs text-muted-foreground mb-2 block">
                    Смањивање/уклањање ставки наручених у претходној посети столу (ресторан режим)
                  </label>
                  <div className="grid grid-cols-1 gap-2">
                    {([
                      { value: "disallowed" as const, label: "Забрањено касирима" },
                      { value: "allowed" as const, label: "Дозвољено касирима" },
                    ]).map(({ value, label }) => (
                      <button
                        key={value}
                        onClick={() => reopenedOrderEditPermissionMutation.mutate(value)}
                        disabled={reopenedOrderEditPermissionMutation.isPending}
                        className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-sm font-medium transition-all touch-target disabled:opacity-50 ${
                          (reopenedOrderEditPermission?.value ?? "disallowed") === value
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border bg-secondary/30 text-foreground hover:bg-secondary"
                        }`}
                      >
                        {label}
                        {(reopenedOrderEditPermission?.value ?? "disallowed") === value && (
                          <span className="ml-auto text-xs text-primary font-normal">Активно</span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </motion.div>
          )}
        </div>
        </div>
      )}
    </div>
  );
};

export default SettingsPage;
