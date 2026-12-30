import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";

import { motion } from "framer-motion";
import { Save, Store, Receipt, ShieldCheck, KeyRound, RefreshCw, Cpu, Printer, Smartphone, Tags, Keyboard, Download, LogOut } from "lucide-react";
import { settingsApi, PosPreferences, DEFAULT_POS_PREFERENCES, PrinterMode, BillPrinter, ShortcutBindings, DEFAULT_SHORTCUTS, OnScreenKeyboardMode, PrinterConnection } from "@/api/settings";
import { authApi } from "@/api/auth";
import { licenseApi } from "@/api/license";
import { updatesApi, UpdateStatus } from "@/api/updates";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { useHiddenMode } from "@/contexts/HiddenModeContext";
import { useFeatures } from "@/hooks/useFeatures";

export const ALL_BILLS = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
const MAX_QUICK_AMOUNTS = 8;

const SHORTCUT_LABELS: Record<keyof ShortcutBindings, string> = {
  checkout: "Наплати (отвори плаћање)",
  confirm_payment: "Потврди плаћање",
  toggle_cart_slot: "Промени корпу А/Б",
  clear_cart: "Испразни корпу",
  toggle_pin: "Закачи / откачи изабрани артикал",
  select_buyer: "Изабери купца",
  payment_cash: "Начин плаћања: Готовина",
  payment_card: "Начин плаћања: Картица",
  payment_combo: "Начин плаћања: Комбо",
  payment_wire_transfer: "Начин плаћања: Уплата",
  reveal_hidden_mode: "Откриј скривени режим",
  secret_action: "Скривена акција",
};

const CODE_DISPLAY: Record<string, string> = {
  NumpadAdd: "Num +",
  NumpadSubtract: "Num -",
  NumpadEnter: "Num Enter",
  NumpadDecimal: "Num .",
  Slash: "/",
  Minus: "-",
  Backslash: "\\",
  Space: "Space",
};

/** KeyboardEvent.code values for the modifier keys themselves - held alone,
 * these aren't a usable base key, so capture keeps waiting past them. */
const MODIFIER_CODES = new Set([
  "ControlLeft", "ControlRight", "AltLeft", "AltRight",
  "ShiftLeft", "ShiftRight", "MetaLeft", "MetaRight",
]);

function formatBaseCode(code: string): string {
  if (CODE_DISPLAY[code]) return CODE_DISPLAY[code];
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  return code;
}

/** Renders a stored binding like "Ctrl+Alt+Slash" as "Ctrl + Alt + /". */
function formatShortcutCode(binding: string): string {
  const parts = binding.split("+");
  const base = formatBaseCode(parts[parts.length - 1]);
  const modifiers = parts.slice(0, -1);
  return [...modifiers, base].join(" + ");
}

/** Encodes whichever of Ctrl/Alt/Shift were held during capture as a
 * "Ctrl+Alt+Slash"-style prefix - see useShortcuts.ts's parser. */
function encodeShortcutBinding(e: KeyboardEvent): string {
  const modifiers: string[] = [];
  if (e.ctrlKey) modifiers.push("Ctrl");
  if (e.altKey) modifiers.push("Alt");
  if (e.shiftKey) modifiers.push("Shift");
  return [...modifiers, e.code].join("+");
}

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
  const { revealed: hiddenModeRevealed } = useHiddenMode();
  const qc = useQueryClient();
  const { data: licenseStatus } = useQuery({
    queryKey: ["license-status"],
    queryFn: licenseApi.getStatus,
    staleTime: 60 * 60 * 1000,
    enabled: isAdmin,
  });
  const [form, setForm] = useState({
    name: "", address: "", pib: "", mb: "", pfr_number: "", pin: "",
    fiscal_device_ip: "", fiscal_printer_width: 40 as 40 | 48, printer_mode: "dual" as PrinterMode,
    bill_printer: "kitchen" as BillPrinter,
    // undefined = not touched, so saving the form leaves the choice as it was
    print_bar_orders: undefined as boolean | undefined,
    printer_kitchen_ip: "", printer_bar_ip: "",
    printer_kitchen_connection: "lan" as PrinterConnection, printer_kitchen_usb_path: "",
    printer_bar_connection: "lan" as PrinterConnection, printer_bar_usb_path: "",
    printer_kitchen_width: 32, printer_bar_width: 32,
  });
  const [topSellersLimit, setTopSellersLimit] = useState<string>(String(DEFAULT_POS_PREFERENCES.top_sellers_limit));
  const [quickAmounts, setQuickAmounts] = useState<number[]>(DEFAULT_POS_PREFERENCES.quick_amounts);
  const [onScreenKeyboard, setOnScreenKeyboard] = useState<OnScreenKeyboardMode>(DEFAULT_POS_PREFERENCES.on_screen_keyboard);
  const [receiptCloseMs, setReceiptCloseMsState] = useState<number>(DEFAULT_POS_PREFERENCES.receipt_close_ms);
  const [secretDoubleTap, setSecretDoubleTap] = useState<boolean>(DEFAULT_POS_PREFERENCES.secret_double_tap);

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
      setOnScreenKeyboard(posPrefs.on_screen_keyboard);
      setSecretDoubleTap(posPrefs.secret_double_tap ?? true);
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
      on_screen_keyboard: onScreenKeyboard,
      secret_double_tap: secretDoubleTap,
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

  const { data: localVersion } = useQuery({
    queryKey: ["update-local-version"],
    queryFn: () => updatesApi.getLocalVersion(),
    enabled: isAdmin,
    staleTime: Infinity, // only changes when the app itself updates/restarts
  });

  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null);

  const checkUpdatesMutation = useMutation({
    mutationFn: () => updatesApi.checkStatus(),
    onSuccess: (data) => {
      setUpdateStatus(data);
      toast({
        description: data.update_available
          ? `Доступна је нова верзија: ${data.latest_version}`
          : `Имате најновију верзију (${data.current_version}).`,
      });
    },
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка при провери ажурирања" }),
  });

  const applyUpdateMutation = useMutation({
    mutationFn: () => updatesApi.apply(),
    onSuccess: (data) => toast({ description: data.message }),
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка при ажурирању" }),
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

  const { data: orderEditPermission } = useQuery({
    queryKey: ["order-edit-permission"],
    queryFn: () => settingsApi.getOrderEditPermission(),
    enabled: isAdmin,
  });

  const orderEditPermissionMutation = useMutation({
    mutationFn: (value: "forbidden" | "allowed" | "allowed_with_reason") => settingsApi.setOrderEditPermission(value),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["order-edit-permission"] });
      toast({ description: "Подешавање сачувано" });
    },
    onError: () => toast({ variant: "destructive", description: "Грешка при чувању" }),
  });

  const { data: reportsInternalRevealPermission } = useQuery({
    queryKey: ["reports-internal-reveal-permission"],
    queryFn: () => settingsApi.getReportsInternalRevealPermission(),
    enabled: isAdmin,
  });

  const { data: forceDemoMode } = useQuery({
    queryKey: ["force-demo-mode"],
    queryFn: () => settingsApi.getForceDemoMode(),
    enabled: isAdmin,
  });

  const forceDemoModeMutation = useMutation({
    mutationFn: (value: boolean) => settingsApi.setForceDemoMode(value),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["force-demo-mode"] });
      qc.invalidateQueries({ queryKey: ["license-status"] });
      toast({ description: "Подешавање сачувано" });
    },
    onError: () => toast({ variant: "destructive", description: "Грешка при чувању" }),
  });

  const reportsInternalRevealPermissionMutation = useMutation({
    mutationFn: (value: "everyone" | "admin") => settingsApi.setReportsInternalRevealPermission(value),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["reports-internal-reveal-permission"] });
      toast({ description: "Подешавање сачувано" });
    },
    onError: () => toast({ variant: "destructive", description: "Грешка при чувању" }),
  });

  const touchScreenModeMutation = useMutation({
    mutationFn: (value: boolean) => settingsApi.update({ touch_screen_mode: value }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["settings"] });
      toast({ description: "Подешавање сачувано" });
    },
    onError: () => toast({ variant: "destructive", description: "Грешка при чувању" }),
  });

  const useCategoriesMutation = useMutation({
    mutationFn: (value: boolean) => settingsApi.update({ use_categories: value }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["settings"] });
      qc.invalidateQueries({ queryKey: ["categories"] });
      toast({ description: "Подешавање сачувано" });
    },
    onError: () => toast({ variant: "destructive", description: "Грешка при чувању" }),
  });

  const allowNegativeStockMutation = useMutation({
    mutationFn: (value: boolean) => settingsApi.update({ allow_negative_stock: value }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["settings"] });
      toast({ description: "Подешавање сачувано" });
    },
    onError: () => toast({ variant: "destructive", description: "Грешка при чувању" }),
  });

  const [autoLogoutSeconds, setAutoLogoutSeconds] = useState("");
  const savedAutoLogoutSeconds = serverSettings?.auto_logout_seconds;
  useEffect(() => {
    if (savedAutoLogoutSeconds !== undefined) setAutoLogoutSeconds(String(savedAutoLogoutSeconds));
  }, [savedAutoLogoutSeconds]);
  const autoLogoutMutation = useMutation({
    mutationFn: (value: number) => settingsApi.update({ auto_logout_seconds: value }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["settings"] });
      toast({ description: "Подешавање сачувано" });
    },
    onError: () => toast({ variant: "destructive", description: "Грешка при чувању" }),
  });
  // Saved on blur/Enter, not per keystroke - typing "120" must not pass
  // through a live 1-second logout on the way.
  function saveAutoLogoutSeconds() {
    const n = Number(autoLogoutSeconds);
    if (!/^\d+$/.test(autoLogoutSeconds) || n > 86400) {
      setAutoLogoutSeconds(String(savedAutoLogoutSeconds ?? ""));
      toast({ variant: "destructive", description: "Унесите цео број секунди од 0 до 86400" });
      return;
    }
    if (n !== savedAutoLogoutSeconds) autoLogoutMutation.mutate(n);
  }

  // Per-cashier, not admin-gated - each logged-in user picks their own
  // bindings, same as quick-amounts/receipt-timeout above.
  const { data: shortcuts } = useQuery({
    queryKey: ["shortcuts"],
    queryFn: () => settingsApi.getShortcuts(),
  });
  const shortcutsMutation = useMutation({
    mutationFn: (data: ShortcutBindings) => settingsApi.setShortcuts(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["shortcuts"] });
      toast({ description: "Пречица сачувана" });
    },
    onError: () => toast({ variant: "destructive", description: "Грешка при чувању" }),
  });
  const [capturingAction, setCapturingAction] = useState<keyof ShortcutBindings | null>(null);

  useEffect(() => {
    if (!capturingAction) return;
    function handler(e: KeyboardEvent) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        setCapturingAction(null);
        return;
      }
      // A lone Ctrl/Alt/Shift press isn't a usable binding by itself (it's
      // meant to be held *with* a base key) - keep waiting for that key
      // instead of saving something like "Ctrl+ControlLeft".
      if (MODIFIER_CODES.has(e.code)) return;
      const current = { ...DEFAULT_SHORTCUTS, ...(shortcuts ?? {}) };
      shortcutsMutation.mutate({ ...current, [capturingAction as keyof ShortcutBindings]: encodeShortcutBinding(e) });
      setCapturingAction(null);
    }
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [capturingAction, shortcuts, shortcutsMutation]);

  useEffect(() => {
    if (serverSettings) {
      setForm({
        name: serverSettings.name || "",
        address: serverSettings.address || "",
        pib: serverSettings.pib || "",
        mb: serverSettings.mb || "",
        pfr_number: serverSettings.pfr_number || "",
        pin: "",
        fiscal_device_ip: serverSettings.fiscal_device_ip || "",
        fiscal_printer_width: serverSettings.fiscal_printer_width || 40,
        printer_mode: serverSettings.printer_mode || "dual",
        bill_printer: serverSettings.bill_printer || "kitchen",
        print_bar_orders: undefined,
        printer_kitchen_ip: serverSettings.printer_kitchen_ip || "",
        printer_bar_ip: serverSettings.printer_bar_ip || "",
        printer_kitchen_connection: serverSettings.printer_kitchen_connection || "lan",
        printer_kitchen_usb_path: serverSettings.printer_kitchen_usb_path || "",
        printer_bar_connection: serverSettings.printer_bar_connection || "lan",
        printer_bar_usb_path: serverSettings.printer_bar_usb_path || "",
        printer_kitchen_width: serverSettings.printer_kitchen_width || 32,
        printer_bar_width: serverSettings.printer_bar_width || 32,
      });
    }
  }, [serverSettings]);

  const saveMutation = useMutation({
    mutationFn: () => settingsApi.update(form),
    onSuccess: () => {
      toast({ description: "Подешавања сачувана" });
      setForm((prev) => ({ ...prev, pin: "" }));
      qc.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: () => toast({ variant: "destructive", description: "Грешка при чувању" }),
  });

  const { data: systemPrinters } = useQuery({
    queryKey: ["system-printers"],
    queryFn: () => settingsApi.getSystemPrinters(),
    enabled: isAdmin,
  });

  const testPrinterMutation = useMutation({
    mutationFn: (data: { connection: PrinterConnection; ip: string; usb_path: string; width: number }) => settingsApi.testPrinter(data),
    onSuccess: (result) =>
      toast(result.success
        ? { description: "Тест је послат на штампач" }
        : { variant: "destructive", description: result.message }),
    onError: (e: any) => toast({ variant: "destructive", description: e?.response?.data?.detail || "Грешка при тесту штампача" }),
  });

  const testConnectionMutation = useMutation({
    mutationFn: () => settingsApi.testFiscalDeviceConnection({ ip: form.fiscal_device_ip, pin: form.pin || undefined }),
    onSuccess: (result) => {
      if (!result.reachable) {
        toast({ variant: "destructive", description: result.message });
        return;
      }
      toast({
        variant: result.pin_ok ? "default" : "destructive",
        description: result.pin_ok
          ? `Уређај је доступан (${result.device?.model ?? "фискални уређај"}) - ПИН исправан.`
          : `Уређај је доступан, али: ${result.message}`,
      });
    },
    onError: () => toast({ variant: "destructive", description: "Грешка при провери конекције" }),
  });

  function set(field: string, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  const billPrinterOptions: { value: BillPrinter; label: string }[] = [
    { value: "fiscal", label: "Фискални уређај" },
    ...(form.printer_mode === "dual"
      ? [
          { value: "kitchen" as const, label: "Штампач у кухињи" },
          { value: "bar" as const, label: "Штампач у шанку" },
        ]
      : [{ value: "kitchen" as const, label: "Исти штампач као наруџбине" }]),
  ];
  const printBarOrders = form.print_bar_orders ?? serverSettings?.drink_tickets ?? false;
  // Same fallback as the server: a bar choice means nothing without two printers.
  const billPrinter = billPrinterOptions.some((o) => o.value === form.bill_printer) ? form.bill_printer : "kitchen";

  function renderPrinterChannelFields(channel: "kitchen" | "bar", label: string) {
    const connectionField = channel === "kitchen" ? "printer_kitchen_connection" : "printer_bar_connection";
    const ipField = channel === "kitchen" ? "printer_kitchen_ip" : "printer_bar_ip";
    const usbPathField = channel === "kitchen" ? "printer_kitchen_usb_path" : "printer_bar_usb_path";
    const widthField = channel === "kitchen" ? "printer_kitchen_width" : "printer_bar_width";
    const connection = form[connectionField];
    const usbPath = form[usbPathField];
    const windowsPrinters = systemPrinters?.windows ? systemPrinters.printers : null;
    return (
      <div className="space-y-2">
        <div className="grid grid-cols-2 gap-2">
          {([
            { value: "lan" as PrinterConnection, label: `${label} преко мреже (LAN)` },
            { value: "usb" as PrinterConnection, label: `${label} преко USB-а` },
          ]).map(({ value, label: optLabel }) => (
            <button
              key={value}
              onClick={() => set(connectionField, value)}
              className={`rounded-lg border px-3 py-2.5 text-xs font-medium transition-all touch-target ${
                connection === value
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border bg-secondary/30 text-foreground hover:bg-secondary"
              }`}
            >
              {optLabel}
            </button>
          ))}
        </div>
        {connection === "usb" && windowsPrinters ? (
          <select
            value={usbPath}
            onChange={(e) => set(usbPathField, e.target.value)}
            className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground font-mono focus:outline-none focus:border-primary transition-colors touch-target"
          >
            <option value="">Изаберите штампач...</option>
            {usbPath && !windowsPrinters.includes(usbPath) && (
              <option value={usbPath}>{usbPath} (није пронађен)</option>
            )}
            {windowsPrinters.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
        ) : connection === "usb" ? (
          <input
            value={form[usbPathField]}
            onChange={(e) => set(usbPathField, e.target.value)}
            placeholder="/dev/usb/lp0"
            className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground font-mono focus:outline-none focus:border-primary transition-colors touch-target"
          />
        ) : (
          <input
            value={form[ipField]}
            onChange={(e) => set(ipField, e.target.value)}
            placeholder="192.168.1.100"
            className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground font-mono focus:outline-none focus:border-primary transition-colors touch-target"
          />
        )}
        <label className="text-xs text-muted-foreground block pt-1">Ширина траке</label>
        <div className="grid grid-cols-2 gap-2">
          {[
            { value: 32, label: "58mm (32 карактера)" },
            { value: 48, label: "80mm (48 карактера)" },
          ].map(({ value, label: widthLabel }) => (
            <button
              key={value}
              onClick={() => setForm((prev) => ({ ...prev, [widthField]: value }))}
              className={`rounded-lg border px-3 py-2.5 text-xs font-medium transition-all touch-target ${
                form[widthField] === value
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border bg-secondary/30 text-foreground hover:bg-secondary"
              }`}
            >
              {widthLabel}
            </button>
          ))}
        </div>
        <button
          onClick={() => testPrinterMutation.mutate({ connection, ip: form[ipField], usb_path: usbPath, width: form[widthField] })}
          disabled={testPrinterMutation.isPending || !(connection === "usb" ? usbPath : form[ipField])}
          className="w-full flex items-center justify-center gap-2 rounded-lg border border-border py-2.5 text-sm font-medium text-foreground hover:bg-muted transition-colors touch-target disabled:opacity-50"
        >
          <Printer className="h-4 w-4" />
          {testPrinterMutation.isPending ? "Штампам..." : "Пробна штампа"}
        </button>
      </div>
    );
  }

  function handleReceiptCloseChange(ms: number) {
    setReceiptCloseMsState(ms);
    savePosPrefs({ receipt_close_ms: ms });
  }

  function handleKeyboardChange(mode: OnScreenKeyboardMode) {
    setOnScreenKeyboard(mode);
    savePosPrefs({ on_screen_keyboard: mode });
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
                  { field: "mb", label: "МБ (матични број)" },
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

          {/* Fiscal register (PFR/PIN/device IP) - admin only */}
          {isAdmin && (
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.03 }}
              className="rounded-xl border border-border bg-card p-5 shadow-card">
              <div className="flex items-center gap-2 mb-5">
                <Cpu className="h-4 w-4 text-primary" />
                <h3 className="font-semibold text-foreground">Подаци о фискалној каси</h3>
              </div>
              <div className="space-y-4">
                <div>
                  <label className="text-xs text-muted-foreground mb-1 block">Број ПФР</label>
                  <input
                    value={form.pfr_number}
                    onChange={(e) => set("pfr_number", e.target.value)}
                    className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground font-mono focus:outline-none focus:border-primary transition-colors touch-target"
                  />
                  <p className="text-xs text-muted-foreground/70 mt-1">
                    Идентитет повезаног уређаја (нпр. „WHKV8WJH-WHKV8WJH") - фискализација се блокира ако се не поклапа са уређајем. Унесите <span className="font-mono">DEMO</span> за демо режим без стварног уређаја и лиценце. Истекла лиценца се такође понаша као DEMO.
                  </p>
                </div>
                <div>
                  <label className="text-xs text-muted-foreground mb-1 block">
                    ПИН фискалног уређаја {serverSettings?.pin_configured ? "(сачуван)" : "(није подешен)"}
                  </label>
                  <input
                    type="password"
                    value={form.pin}
                    onChange={(e) => set("pin", e.target.value.replace(/\D/g, "").slice(0, 4))}
                    placeholder={serverSettings?.pin_configured ? "••••" : ""}
                    className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground font-mono focus:outline-none focus:border-primary transition-colors touch-target"
                  />
                  <p className="text-xs text-muted-foreground/70 mt-1">
                    Оставите празно да задржите тренутни ПИН.
                  </p>
                </div>
                <div>
                  <label className="text-xs text-muted-foreground mb-1 block">ИП адреса уређаја</label>
                  <input
                    value={form.fiscal_device_ip}
                    onChange={(e) => set("fiscal_device_ip", e.target.value)}
                    placeholder="192.168.0.237"
                    className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground font-mono focus:outline-none focus:border-primary transition-colors touch-target"
                  />
                  <p className="text-xs text-muted-foreground/70 mt-1">
                    Порт 8086 се увек користи и није потребно уносити га.
                  </p>
                </div>
                <div>
                  <label className="text-xs text-muted-foreground mb-2 block">Ширина траке (за слободан текст)</label>
                  <div className="grid grid-cols-2 gap-2">
                    {([
                      { value: 40 as const, label: "58mm (40 карактера)" },
                      { value: 48 as const, label: "80mm (48 карактера, FP-700MX)" },
                    ]).map(({ value, label }) => (
                      <button
                        key={value}
                        onClick={() => setForm((prev) => ({ ...prev, fiscal_printer_width: value }))}
                        className={`rounded-lg border px-3 py-2.5 text-xs font-medium transition-all touch-target ${
                          form.fiscal_printer_width === value
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border bg-secondary/30 text-foreground hover:bg-secondary"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground/70 mt-1">
                    Важи за наруџбине, предрачун и извештаје када се штампају на фискалном уређају. Фискалне рачуне уређај сам прилагођава својој траци.
                  </p>
                </div>
              </div>
              <button
                onClick={() => testConnectionMutation.mutate()}
                disabled={testConnectionMutation.isPending || !form.fiscal_device_ip}
                className="mt-5 w-full flex items-center justify-center gap-2 rounded-lg border border-border bg-secondary/30 py-3 text-sm font-bold text-foreground hover:bg-secondary transition-all disabled:opacity-50 touch-target"
              >
                <RefreshCw className={`h-4 w-4 ${testConnectionMutation.isPending ? "animate-spin" : ""}`} />
                {testConnectionMutation.isPending ? "Проверавам..." : "Провери конекцију"}
              </button>
              <p className="text-xs text-muted-foreground/70 mt-1">
                Шаље прави ПИН уређају - не понављајте ако је ПИН погрешан (превише погрешних покушаја трајно закључава картицу).
              </p>
              <button
                onClick={() => saveMutation.mutate()}
                disabled={saveMutation.isPending}
                className="mt-3 w-full flex items-center justify-center gap-2 rounded-lg gradient-primary py-3 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all disabled:opacity-50 glow-primary touch-target"
              >
                <Save className="h-4 w-4" />
                {saveMutation.isPending ? "Чување..." : "Сачувај подешавања"}
              </button>

              <div className="mt-5 pt-5 border-t border-border">
                <label className="text-xs text-muted-foreground mb-2 block">
                  Принудни DEMO режим (штампа само „Обука Продаја", и са важећом лиценцом)
                </label>
                <div className="grid grid-cols-1 gap-2">
                  {([
                    { value: false, label: "Искључено (нормалан рад)" },
                    { value: true, label: "Укључено" },
                  ]).map(({ value, label }) => (
                    <button
                      key={String(value)}
                      onClick={() => forceDemoModeMutation.mutate(value)}
                      disabled={forceDemoModeMutation.isPending}
                      className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-sm font-medium transition-all touch-target disabled:opacity-50 ${
                        (forceDemoMode?.value ?? false) === value
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border bg-secondary/30 text-foreground hover:bg-secondary"
                      }`}
                    >
                      {label}
                      {(forceDemoMode?.value ?? false) === value && (
                        <span className="ml-auto text-xs text-primary font-normal">Активно</span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            </motion.div>
          )}

          {/* Order (kitchen/bar) printer routing - admin + restaurant mode only */}
          {isAdmin && features.tables && (
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.06 }}
              className="rounded-xl border border-border bg-card p-5 shadow-card">
              <div className="flex items-center gap-2 mb-5">
                <Printer className="h-4 w-4 text-primary" />
                <h3 className="font-semibold text-foreground">Штампа наруџбина</h3>
              </div>
              <div className="space-y-4">
                <div>
                  <label className="text-xs text-muted-foreground mb-2 block">Начин штампе кухиња/шанк наруџбина</label>
                  <div className="grid grid-cols-1 gap-2">
                    {([
                      { value: "dual" as const, label: "Два штампача (кухиња и шанк одвојено)" },
                      { value: "single" as const, label: "Један штампач (кухиња и шанк на одвојеним папирима)" },
                      { value: "fiscal" as const, label: "Фискални уређај (слободан текст, без посебног штампача)" },
                    ]).map(({ value, label }) => (
                      <button
                        key={value}
                        onClick={() => setForm((prev) => ({ ...prev, printer_mode: value }))}
                        className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-sm font-medium transition-all touch-target ${
                          form.printer_mode === value
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border bg-secondary/30 text-foreground hover:bg-secondary"
                        }`}
                      >
                        {label}
                        {form.printer_mode === value && <span className="ml-auto text-xs text-primary font-normal">Активно</span>}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="text-xs text-muted-foreground mb-2 block">Штампа наруџбина за шанк (пића)</label>
                  <div className="grid grid-cols-2 gap-2">
                    {([
                      { value: true, label: "Штампај" },
                      { value: false, label: "Не штампај" },
                    ]).map(({ value, label }) => (
                      <button
                        key={label}
                        onClick={() => setForm((prev) => ({ ...prev, print_bar_orders: value }))}
                        aria-pressed={printBarOrders === value}
                        className={`rounded-lg border px-4 py-3 text-sm font-medium transition-all touch-target ${
                          printBarOrders === value
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border bg-secondary/30 text-foreground hover:bg-secondary"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {form.printer_mode === "single" && (
                  <div>
                    <label className="text-xs text-muted-foreground mb-1 block">Штампач</label>
                    {renderPrinterChannelFields("kitchen", "Штампач")}
                  </div>
                )}

                {form.printer_mode === "dual" && (
                  <>
                    <div>
                      <label className="text-xs text-muted-foreground mb-1 block">Штампач (кухиња)</label>
                      {renderPrinterChannelFields("kitchen", "Кухиња")}
                    </div>
                    <div>
                      <label className="text-xs text-muted-foreground mb-1 block">Штампач (шанк)</label>
                      {renderPrinterChannelFields("bar", "Шанк")}
                    </div>
                  </>
                )}

                {form.printer_mode !== "fiscal" && (
                  <div>
                    <label className="text-xs text-muted-foreground mb-2 block">Предрачун и извештаји се штампају на</label>
                    <div className="grid grid-cols-1 gap-2">
                      {billPrinterOptions.map(({ value, label }) => (
                        <button
                          key={value}
                          onClick={() => setForm((prev) => ({ ...prev, bill_printer: value }))}
                          className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-sm font-medium transition-all touch-target ${
                            billPrinter === value
                              ? "border-primary bg-primary/10 text-primary"
                              : "border-border bg-secondary/30 text-foreground hover:bg-secondary"
                          }`}
                        >
                          {label}
                          {billPrinter === value && <span className="ml-auto text-xs text-primary font-normal">Активно</span>}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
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

          {/* Keyboard shortcuts - everyone */}
          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 }}
            className="rounded-xl border border-border bg-card p-5 shadow-card">
            <div className="flex items-center gap-2 mb-5">
              <Keyboard className="h-4 w-4 text-primary" />
              <h3 className="font-semibold text-foreground">Кратки тастери тастатуре</h3>
            </div>
            <div className="space-y-1.5">
              {(Object.keys(SHORTCUT_LABELS) as (keyof ShortcutBindings)[])
                .filter((action) => (action !== "reveal_hidden_mode" && action !== "secret_action") || hiddenModeRevealed)
                .map((action) => {
                const current = { ...DEFAULT_SHORTCUTS, ...(shortcuts ?? {}) };
                const isCapturing = capturingAction === action;
                return (
                  <div
                    key={action}
                    className="flex items-center justify-between gap-3 rounded-lg border border-border bg-secondary/30 px-3 py-2"
                  >
                    <span className="text-sm text-foreground">{SHORTCUT_LABELS[action]}</span>
                    <button
                      onClick={() => setCapturingAction(action)}
                      className={`rounded-md px-3 py-1.5 text-xs font-mono font-semibold transition-colors touch-target ${
                        isCapturing
                          ? "bg-primary text-primary-foreground animate-pulse"
                          : "bg-muted text-foreground hover:bg-primary/15 hover:text-primary"
                      }`}
                    >
                      {isCapturing ? "Притисни тастер..." : formatShortcutCode(current[action])}
                    </button>
                  </div>
                );
              })}
            </div>
          </motion.div>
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
                  <span className={
                    licenseStatus?.demo
                      ? "text-blue-500 font-medium"
                      : licenseStatus?.fiscal_mode
                      ? "text-success font-medium"
                      : "text-destructive font-medium"
                  }>
                    {licenseStatus?.demo ? "DEMO" : licenseStatus?.fiscal_mode ? "Активна" : "Неактивна / истекла"}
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
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Врста</span>
                  <span className="text-foreground text-xs text-right">
                    {serverSettings?.store_type === "restaurant" ? "Ресторан" : serverSettings?.store_type === "shop" ? "Продавница" : "—"}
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

          {/* Software updates - admin only */}
          {isAdmin && (
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.07 }}
              className="rounded-xl border border-border bg-card p-5 shadow-card">
              <div className="flex items-center gap-2 mb-5">
                <Download className="h-4 w-4 text-primary" />
                <h3 className="font-semibold text-foreground">Ажурирања</h3>
              </div>
              <div className="space-y-1.5 text-sm mb-4">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Тренутна верзија</span>
                  <span className="text-foreground font-mono text-xs">{localVersion?.current_version ?? "—"}</span>
                </div>
                {updateStatus && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Најновија верзија</span>
                    <span className={`font-mono text-xs ${updateStatus.update_available ? "text-primary font-medium" : "text-foreground"}`}>
                      {updateStatus.latest_version}
                    </span>
                  </div>
                )}
              </div>
              <button
                onClick={() => checkUpdatesMutation.mutate()}
                disabled={checkUpdatesMutation.isPending || applyUpdateMutation.isPending}
                className="w-full flex items-center justify-center gap-2 rounded-lg border border-border py-2.5 text-sm font-medium text-foreground hover:bg-muted transition-colors touch-target disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${checkUpdatesMutation.isPending ? "animate-spin" : ""}`} />
                {checkUpdatesMutation.isPending ? "Проверавам..." : "Провери ажурирања"}
              </button>
              {updateStatus?.update_available && (
                <button
                  onClick={() => applyUpdateMutation.mutate()}
                  disabled={applyUpdateMutation.isPending}
                  className="mt-3 w-full flex items-center justify-center gap-2 rounded-lg gradient-primary py-3 text-sm font-bold text-primary-foreground hover:opacity-90 transition-all disabled:opacity-50 glow-primary touch-target"
                >
                  <Download className="h-4 w-4" />
                  {applyUpdateMutation.isPending ? "Покрећем ажурирање..." : `Ажурирај на ${updateStatus.latest_version}`}
                </button>
              )}
              {applyUpdateMutation.data?.started && (
                <p className="text-xs text-muted-foreground/70 mt-2">
                  Апликација се поново покреће - сачекајте неколико секунди и освежите страницу.
                </p>
              )}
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

              <div>
                <label className="text-xs text-muted-foreground mb-2 flex items-center gap-1.5">
                  <Keyboard className="h-3.5 w-3.5" /> Екранска тастатура при претрази артикала
                </label>
                <div className="grid grid-cols-1 gap-2">
                  {([
                    { value: "under_search" as OnScreenKeyboardMode, label: "Укључено (испод претраге)" },
                    { value: "bottom" as OnScreenKeyboardMode, label: "Укључено (доњи део екрана)" },
                    { value: "off" as OnScreenKeyboardMode, label: "Искључено (користи се физичка тастатура)" },
                  ]).map(({ value, label }) => (
                    <button
                      key={value}
                      onClick={() => handleKeyboardChange(value)}
                      disabled={posPrefsMutation.isPending}
                      className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-sm font-medium transition-all touch-target disabled:opacity-50 ${
                        onScreenKeyboard === value
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border bg-secondary/30 text-foreground hover:bg-secondary"
                      }`}
                    >
                      {label}
                      {onScreenKeyboard === value && (
                        <span className="ml-auto text-xs text-primary font-normal">Активно</span>
                      )}
                    </button>
                  ))}
                </div>
              </div>

              {hiddenModeRevealed && (
                <div>
                  <label className="text-xs text-muted-foreground mb-2 flex items-center gap-1.5">
                    <Smartphone className="h-3.5 w-3.5" /> Двоструки додир на износ
                  </label>
                  <div className="grid grid-cols-1 gap-2">
                    {([
                      { value: true, label: "Укључено" },
                      { value: false, label: "Искључено" },
                    ]).map(({ value, label }) => (
                      <button
                        key={String(value)}
                        onClick={() => { setSecretDoubleTap(value); savePosPrefs({ secret_double_tap: value }); }}
                        disabled={posPrefsMutation.isPending}
                        className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-sm font-medium transition-all touch-target disabled:opacity-50 ${
                          secretDoubleTap === value
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border bg-secondary/30 text-foreground hover:bg-secondary"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {isAdmin && serverSettings && (
                <>
                  <div className="pt-1 border-t border-border">
                    <label className="text-xs text-muted-foreground mb-2 mt-4 flex items-center gap-1.5">
                      <Smartphone className="h-3.5 w-3.5" /> Touch-screen мод
                    </label>
                    <div className="grid grid-cols-1 gap-2">
                      {([
                        { value: true, label: "Укључено (велики циљеви за додир)" },
                        { value: false, label: "Искључено (оријентисано на тастатуру/миша)" },
                      ]).map(({ value, label }) => (
                        <button
                          key={String(value)}
                          onClick={() => touchScreenModeMutation.mutate(value)}
                          disabled={touchScreenModeMutation.isPending}
                          className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-sm font-medium transition-all touch-target disabled:opacity-50 ${
                            serverSettings.touch_screen_mode === value
                              ? "border-primary bg-primary/10 text-primary"
                              : "border-border bg-secondary/30 text-foreground hover:bg-secondary"
                          }`}
                        >
                          {label}
                          {serverSettings.touch_screen_mode === value && (
                            <span className="ml-auto text-xs text-primary font-normal">Активно</span>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>

                  {serverSettings.store_type === "restaurant" && features.multi_cashier && features.tables && (
                  <div>
                    <label htmlFor="auto-logout-seconds" className="text-xs text-muted-foreground mb-2 flex items-center gap-1.5">
                      <LogOut className="h-3.5 w-3.5" /> Аутоматска одјава касира (секунде)
                    </label>
                    <input
                      id="auto-logout-seconds"
                      type="number"
                      min={0}
                      max={86400}
                      value={autoLogoutSeconds}
                      onChange={(e) => setAutoLogoutSeconds(e.target.value)}
                      onBlur={saveAutoLogoutSeconds}
                      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                      className="w-full rounded-lg border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-primary transition-colors touch-target"
                    />
                    <p className="text-xs text-muted-foreground mt-1.5">
                      Касир се одјављује после оволико секунди без додира на екрану са столовима. 0 = никад. Администратор се не одјављује.
                    </p>
                  </div>
                  )}

                  <div>
                    <label className="text-xs text-muted-foreground mb-2 flex items-center gap-1.5">
                      <Tags className="h-3.5 w-3.5" /> Користи категорије
                    </label>
                    <div className="grid grid-cols-1 gap-2">
                      {([
                        { value: true, label: "Укључено (картице категорија и филтери)" },
                        { value: false, label: "Искључено (једна равна листа артикала)" },
                      ]).map(({ value, label }) => (
                        <button
                          key={String(value)}
                          onClick={() => useCategoriesMutation.mutate(value)}
                          disabled={useCategoriesMutation.isPending}
                          className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-sm font-medium transition-all touch-target disabled:opacity-50 ${
                            serverSettings.use_categories === value
                              ? "border-primary bg-primary/10 text-primary"
                              : "border-border bg-secondary/30 text-foreground hover:bg-secondary"
                          }`}
                        >
                          {label}
                          {serverSettings.use_categories === value && (
                            <span className="ml-auto text-xs text-primary font-normal">Активно</span>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          </motion.div>

          {isAdmin && (
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }}
              className="rounded-xl border border-border bg-card p-5 shadow-card">
              <div className="flex items-center gap-2 mb-5">
                <ShieldCheck className="h-4 w-4 text-primary" />
                <h3 className="font-semibold text-foreground">Дозволе</h3>
              </div>
              <div>
                <label className="text-xs text-muted-foreground mb-2 block">
                  Откривање скривеног интерног извештаја продаје у Извештајима
                </label>
                <div className="grid grid-cols-1 gap-2">
                  {([
                    { value: "everyone" as const, label: "Дозвољено касирима" },
                    { value: "admin" as const, label: "Само администратор" },
                  ]).map(({ value, label }) => (
                    <button
                      key={value}
                      onClick={() => reportsInternalRevealPermissionMutation.mutate(value)}
                      disabled={reportsInternalRevealPermissionMutation.isPending}
                      className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-sm font-medium transition-all touch-target disabled:opacity-50 ${
                        (reportsInternalRevealPermission?.value ?? "everyone") === value
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border bg-secondary/30 text-foreground hover:bg-secondary"
                      }`}
                    >
                      {label}
                      {(reportsInternalRevealPermission?.value ?? "everyone") === value && (
                        <span className="ml-auto text-xs text-primary font-normal">Активно</span>
                      )}
                    </button>
                  ))}
                </div>
              </div>

              {features.multi_cashier && (
                <div className="mt-5">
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
                    Смањивање/уклањање закључаних ставки наруџбине (наручено у претходној посети стола или већ послато у кухињу/шанк) - ресторан режим
                  </label>
                  <div className="grid grid-cols-1 gap-2">
                    {([
                      { value: "forbidden" as const, label: "Забрањено касирима" },
                      { value: "allowed" as const, label: "Дозвољено касирима" },
                      { value: "allowed_with_reason" as const, label: "Дозвољено касирима (уз разлог)" },
                    ]).map(({ value, label }) => (
                      <button
                        key={value}
                        onClick={() => orderEditPermissionMutation.mutate(value)}
                        disabled={orderEditPermissionMutation.isPending}
                        className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-sm font-medium transition-all touch-target disabled:opacity-50 ${
                          (orderEditPermission?.value ?? "forbidden") === value
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border bg-secondary/30 text-foreground hover:bg-secondary"
                        }`}
                      >
                        {label}
                        {(orderEditPermission?.value ?? "forbidden") === value && (
                          <span className="ml-auto text-xs text-primary font-normal">Активно</span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {serverSettings && (
                <div className="mt-5">
                  <label className="text-xs text-muted-foreground mb-2 block">
                    Продаја на негативним залихама
                  </label>
                  <div className="grid grid-cols-1 gap-2">
                    {([
                      { value: true, label: "Дозвољено (продаја иде кроз и на 0 или мање залиха)" },
                      { value: false, label: "Забрањено (продаја се одбија ако нема довољно залиха)" },
                    ]).map(({ value, label }) => (
                      <button
                        key={String(value)}
                        onClick={() => allowNegativeStockMutation.mutate(value)}
                        disabled={allowNegativeStockMutation.isPending}
                        className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-sm font-medium transition-all touch-target disabled:opacity-50 ${
                          serverSettings.allow_negative_stock === value
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border bg-secondary/30 text-foreground hover:bg-secondary"
                        }`}
                      >
                        {label}
                        {serverSettings.allow_negative_stock === value && (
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
