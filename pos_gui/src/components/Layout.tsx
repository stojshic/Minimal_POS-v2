import { ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import { useLocation, useNavigate, Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Monitor, FileText, BarChart3, Palette, Package, RefreshCw, Users, Settings, LogOut, Tag, History, UserCheck, AlertTriangle, LayoutGrid, Truck, Repeat } from "lucide-react";
import { motion } from "framer-motion";
import { useTheme } from "@/components/ThemeProvider";
import { useAuth } from "@/contexts/AuthContext";
import { licenseApi, LicenseFeatures } from "@/api/license";
import { useFeatures } from "@/hooks/useFeatures";
import { settingsApi } from "@/api/settings";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";

function ThemeSwitcher() {
  const { currentTheme, themes, setTheme } = useTheme();
  const current = themes.find((t) => t.id === currentTheme);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-muted transition-colors">
          <Palette className="h-4 w-4" />
          <span className="hidden sm:inline">{current?.name}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-64 overflow-y-auto">
        {themes.map((theme) => (
          <DropdownMenuItem
            key={theme.id}
            onClick={() => setTheme(theme.id)}
            className={currentTheme === theme.id ? "bg-accent text-accent-foreground" : ""}
          >
            {theme.name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function UserMenu() {
  const { user, logout, isAdmin } = useAuth();
  const { features } = useFeatures();
  const navigate = useNavigate();

  async function switchUser() {
    await logout();
    navigate("/login", { replace: true });
  }

  // A license without multi_cashier is genuinely single-user (admin-only,
  // period - see pos_api.py's create_user) - no account to show, switch, or
  // log out of, and nothing to manage on /users, so just a plain link to
  // Settings, not a dropdown pretending there's an identity or other
  // accounts here. Read live, not from how this session got its token, so
  // upgrading the license shows the real menu again immediately, with no
  // re-login needed.
  if (!features.multi_cashier) {
    return (
      <Link
        to="/settings"
        className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
      >
        <Settings className="h-4 w-4" />
        <span className="hidden md:inline">Подешавања</span>
      </Link>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-muted transition-colors">
          <div className="h-6 w-6 rounded-full gradient-primary flex items-center justify-center">
            <span className="text-xs font-bold text-primary-foreground">
              {(user?.full_name || user?.username || "?").charAt(0).toUpperCase()}
            </span>
          </div>
          <span className="hidden md:inline max-w-[120px] truncate">{user?.full_name || user?.username}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <div className="px-2 py-1.5">
          <p className="text-sm font-medium text-foreground">{user?.full_name || user?.username}</p>
          <p className="text-xs text-muted-foreground capitalize">{isAdmin ? "Администратор" : "Касир"}</p>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/settings" className="flex items-center gap-2">
            <Settings className="h-4 w-4" /> Подешавања
          </Link>
        </DropdownMenuItem>
        {isAdmin && (
          <DropdownMenuItem asChild>
            <Link to="/users" className="flex items-center gap-2">
              <Users className="h-4 w-4" /> Корисници
            </Link>
          </DropdownMenuItem>
        )}
        {features.multi_cashier && (
          <DropdownMenuItem onClick={switchUser}>
            <Repeat className="h-4 w-4 mr-2" /> Промени корисника
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => logout()} className="text-destructive focus:text-destructive">
          <LogOut className="h-4 w-4 mr-2" /> Одјава
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const mainNav = [
  { path: "/", label: "Каса", icon: Monitor },
  { path: "/inventory", label: "Залихе", icon: Package },
  { path: "/sales", label: "Историја", icon: History },
  { path: "/refunds", label: "Повраћај", icon: RefreshCw },
  { path: "/reports", label: "Извештаји", icon: BarChart3 },
];

const adminNav: { path: string; label: string; icon: any; feature?: keyof LicenseFeatures }[] = [
  { path: "/invoice", label: "Пријем", icon: FileText, feature: "quantities" },
  { path: "/customers", label: "Купци", icon: UserCheck, feature: "b2b" },
  { path: "/suppliers", label: "Добављачи", icon: Truck, feature: "quantities" },
  { path: "/categories", label: "Категорије", icon: Tag },
  { path: "/tables", label: "Столови", icon: LayoutGrid, feature: "tables" },
];

function LicenseBanner() {
  const { data } = useQuery({
    queryKey: ["license-status"],
    queryFn: licenseApi.getStatus,
    staleTime: 60 * 60 * 1000, // checked server-side at most once/day anyway
  });

  if (!data?.warning) return null;

  return (
    <div
      className={`flex items-center justify-center gap-2 px-4 py-1.5 text-xs font-medium shrink-0 ${
        data.fiscal_mode
          ? "bg-amber-500/15 text-amber-700 dark:text-amber-400"
          : "bg-destructive/15 text-destructive"
      }`}
    >
      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
      <span>{data.warning}</span>
    </div>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { isAdmin, logout } = useAuth();
  const { features } = useFeatures();
  const { data: settings } = useQuery({
    queryKey: ["settings"],
    queryFn: () => settingsApi.get(),
    staleTime: 5 * 60_000,
  });
  const topbarRef = useRef<HTMLDivElement>(null);
  const lastEscapeAtHome = useRef<number | null>(null);

  // Global shortcut: Escape jumps back to the main screen (floor plan in
  // restaurant mode, the sales screen in shop mode) from anywhere in the app.
  // A second Escape within DOUBLE_ESCAPE_MS of the first, while already on
  // that screen, logs out - a quick double-Escape is the fast way to end a
  // shift, but a single stray press must never log anyone out. The logout
  // half is skipped on a single-user (no multi_cashier) license - there's no
  // shift to end, and logging out would just strand the single admin on a
  // real login screen (the silent kiosk-login only ever runs once per
  // session reset) - the jump-home half stays on either way.
  useEffect(() => {
    const DOUBLE_ESCAPE_MS = 600;
    const handler = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (location.pathname !== "/") {
        lastEscapeAtHome.current = null;
        navigate("/");
        return;
      }
      if (!features.multi_cashier) return;
      const now = Date.now();
      if (lastEscapeAtHome.current && now - lastEscapeAtHome.current <= DOUBLE_ESCAPE_MS) {
        lastEscapeAtHome.current = null;
        logout().then(() => navigate("/login", { replace: true }));
      } else {
        lastEscapeAtHome.current = now;
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [location.pathname, navigate, logout, features.multi_cashier]);

  // Pages size their content against a hardcoded header height - when the
  // license banner shows (or anything else ever adds to this area), measure
  // the real height instead of letting that pushed-down content get cut off.
  // Set on the document root, not this element, so it reaches the <main>
  // content sibling too (a CSS variable only cascades to descendants).
  useLayoutEffect(() => {
    const el = topbarRef.current;
    if (!el) return;
    const update = () => document.documentElement.style.setProperty("--topbar-h", `${el.offsetHeight}px`);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const visibleAdminNav = isAdmin
    ? adminNav.filter((item) =>
        (!item.feature || features[item.feature]) &&
        // Tables are a restaurant-only concept - hide the nav item in shop
        // mode even if the license's "tables" feature happens to be on
        // (e.g. a full-package shop customer).
        (item.path !== "/tables" || settings?.store_type === "restaurant")
      )
    : [];
  const navItems = isAdmin
    ? [...mainNav, ...visibleAdminNav, { path: "/users", label: "Корисници", icon: Users }, { path: "/settings", label: "Подешавања", icon: Settings }]
    : mainNav;

  return (
    <div className="flex flex-col h-screen bg-background">
      <div ref={topbarRef} className="shrink-0">
      {/* Top bar */}
      <header className="h-12 border-b border-border bg-card flex items-center justify-between px-4 shrink-0">
        <div className="flex items-center gap-3">
          <Link to="/" className="flex items-center gap-2">
            <div className="h-7 w-7 rounded-lg gradient-primary flex items-center justify-center">
              <span className="text-xs font-bold text-primary-foreground font-mono">M</span>
            </div>
            <span className="font-display font-bold text-foreground text-sm tracking-tight">
              MinimalPOS
            </span>
          </Link>
          <div className="h-5 w-px bg-border mx-1 hidden sm:block" />
          <nav className="hidden sm:flex items-center gap-1">
            {[...mainNav, ...visibleAdminNav].map((item) => {
              const isActive = location.pathname === item.path;
              return (
                <Link
                  key={item.path}
                  to={item.path}
                  className={`relative flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                    isActive
                      ? "text-primary"
                      : "text-muted-foreground hover:text-foreground hover:bg-muted"
                  }`}
                >
                  <item.icon className="h-4 w-4" />
                  {item.label}
                  {isActive && (
                    <motion.div
                      layoutId="nav-indicator"
                      className="absolute -bottom-[13px] left-0 right-0 h-0.5 gradient-primary rounded-full"
                      transition={{ type: "spring", bounce: 0.2, duration: 0.4 }}
                    />
                  )}
                </Link>
              );
            })}
          </nav>
        </div>
        <div className="flex items-center gap-2">
          <div className="text-xs text-muted-foreground font-mono hidden md:block">
            {new Date().toLocaleDateString("sr-RS", {
              weekday: "long",
              year: "numeric",
              month: "long",
              day: "numeric",
            })}
          </div>
          <ThemeSwitcher />
          <UserMenu />
        </div>
      </header>

      <LicenseBanner />
      </div>

      {/* Content */}
      <main className="flex-1 overflow-hidden">{children}</main>

      {/* Mobile nav */}
      <nav className="sm:hidden flex items-center border-t border-border bg-card shrink-0 overflow-x-auto">
        {navItems.map((item) => {
          const isActive = location.pathname === item.path;
          return (
            <Link
              key={item.path}
              to={item.path}
              className={`flex-1 flex flex-col items-center gap-0.5 py-2.5 text-xs font-medium transition-colors touch-target min-w-[60px] ${
                isActive ? "text-primary" : "text-muted-foreground"
              }`}
            >
              <item.icon className="h-5 w-5" />
              {item.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
