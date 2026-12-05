import { ReactNode } from "react";
import { useLocation, Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Monitor, FileText, BarChart3, Palette, Package, RefreshCw, Users, Settings, LogOut, Tag, History, UserCheck, AlertTriangle, LayoutGrid } from "lucide-react";
import { motion } from "framer-motion";
import { useTheme } from "@/components/ThemeProvider";
import { useAuth } from "@/contexts/AuthContext";
import { licenseApi } from "@/api/license";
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
  { path: "/invoice", label: "Пријем", icon: FileText },
  { path: "/inventory", label: "Залихе", icon: Package },
  { path: "/sales", label: "Историја", icon: History },
  { path: "/refunds", label: "Повраћај", icon: RefreshCw },
  { path: "/reports", label: "Извештаји", icon: BarChart3 },
];

const adminNav = [
  { path: "/customers", label: "Купци", icon: UserCheck },
  { path: "/categories", label: "Категорије", icon: Tag },
  { path: "/tables", label: "Столови", icon: LayoutGrid },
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
      className={`flex items-center gap-2 px-4 py-1.5 text-xs font-medium shrink-0 ${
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
  const { isAdmin } = useAuth();

  const navItems = isAdmin
    ? [...mainNav, ...adminNav, { path: "/users", label: "Корисници", icon: Users }, { path: "/settings", label: "Подешавања", icon: Settings }]
    : mainNav;

  return (
    <div className="flex flex-col h-screen bg-background">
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
            {[...mainNav, ...(isAdmin ? adminNav : [])].map((item) => {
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
