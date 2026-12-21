import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { GlobalOnScreenKeyboard } from "@/components/pos/GlobalOnScreenKeyboard";
import { BrowserShortcutGuard } from "@/components/pos/BrowserShortcutGuard";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { Layout } from "@/components/Layout";
import { ThemeProvider } from "@/components/ThemeProvider";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";
import { HiddenModeProvider } from "@/contexts/HiddenModeContext";
import { CartProvider } from "@/contexts/CartContext";
import Index from "./pages/Index";
import RestaurantHome from "./pages/RestaurantHome";
import TableOrderPage from "./pages/TableOrderPage";
import LoginPage from "./pages/LoginPage";
import { lazy, ReactNode, Suspense } from "react";

// Everything below is reached only by navigating there after login - split
// into its own chunk so the initial load (Каса / table screen) doesn't have
// to parse code for screens a given session may never visit.
const InvoicePage = lazy(() => import("./pages/InvoicePage"));
const ReportsPage = lazy(() => import("./pages/ReportsPage"));
const InventoryPage = lazy(() => import("./pages/InventoryPage"));
const RefundsPage = lazy(() => import("./pages/RefundsPage"));
const UsersPage = lazy(() => import("./pages/UsersPage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));
const NotFound = lazy(() => import("./pages/NotFound"));
const CategoriesPage = lazy(() => import("./pages/CategoriesPage"));
const SalesHistoryPage = lazy(() => import("./pages/SalesHistoryPage"));
const CustomersPage = lazy(() => import("./pages/CustomersPage"));
const SuppliersPage = lazy(() => import("./pages/SuppliersPage"));
const TableSetupPage = lazy(() => import("./pages/TableSetupPage"));
import { useQuery } from "@tanstack/react-query";
import { settingsApi } from "@/api/settings";
import { tablesApi } from "@/api/tables";
import { useFeatures } from "@/hooks/useFeatures";
import { LicenseFeatures } from "@/api/license";

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 30_000 } },
});

function NoTablesRestaurantHome() {
  // The Tables add-on isn't licensed - behave as if exactly one table is
  // always open, with no floor plan to pick from.
  const { data: table } = useQuery({
    queryKey: ["default-table"],
    queryFn: () => tablesApi.getDefault(),
    staleTime: 60 * 60_000,
  });
  if (!table) return null;
  return <Navigate to={`/restaurant/${table.id}`} replace />;
}

function Home() {
  const { data: settings } = useQuery({
    queryKey: ["settings"],
    queryFn: () => settingsApi.get(),
    staleTime: 5 * 60_000, // store_type essentially never changes at runtime; other fields can, but a 5min lag on those is fine here
  });
  const { features } = useFeatures();
  // Default to the retail screen while settings are still loading, to avoid a flash of the wrong UI.
  if (settings?.store_type !== "restaurant") return <Index />;
  return features.tables ? <RestaurantHome /> : <NoTablesRestaurantHome />;
}

function ProtectedRoute({ children }: { children: ReactNode }) {
  const { token } = useAuth();
  if (!token) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function AdminRoute({ children }: { children: ReactNode }) {
  const { token, isAdmin } = useAuth();
  if (!token) return <Navigate to="/login" replace />;
  if (!isAdmin) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function FeatureRoute({ feature, children }: { feature: keyof LicenseFeatures; children: ReactNode }) {
  const { features, isLoading } = useFeatures();
  if (isLoading) return null;
  if (!features[feature]) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function RestaurantOnlyRoute({ children }: { children: ReactNode }) {
  const { data: settings, isLoading } = useQuery({
    queryKey: ["settings"],
    queryFn: () => settingsApi.get(),
    staleTime: 5 * 60_000,
  });
  if (isLoading) return null;
  if (settings?.store_type !== "restaurant") return <Navigate to="/" replace />;
  return <>{children}</>;
}

function AppRoutes() {
  const { token } = useAuth();

  return (
    <Routes>
      <Route path="/login" element={token ? <Navigate to="/" replace /> : <LoginPage />} />
      <Route
        path="/*"
        element={
          <ProtectedRoute>
            <Layout>
              <Suspense fallback={<div className="p-6 text-muted-foreground">Учитавање...</div>}>
                <Routes>
                  <Route path="/" element={<Home />} />
                  <Route path="/restaurant/:tableId" element={<TableOrderPage />} />
                  <Route path="/invoice" element={<AdminRoute><FeatureRoute feature="quantities"><InvoicePage /></FeatureRoute></AdminRoute>} />
                  <Route path="/reports" element={<ReportsPage />} />
                  <Route path="/inventory" element={<InventoryPage />} />
                  <Route path="/refunds" element={<RefundsPage />} />
                  <Route path="/users" element={<AdminRoute><UsersPage /></AdminRoute>} />
                  <Route path="/settings" element={<SettingsPage />} />
                  <Route path="/categories" element={<AdminRoute><CategoriesPage /></AdminRoute>} />
                  <Route path="/sales" element={<SalesHistoryPage />} />
                  <Route path="/customers" element={<AdminRoute><FeatureRoute feature="b2b"><CustomersPage /></FeatureRoute></AdminRoute>} />
                  <Route path="/suppliers" element={<AdminRoute><FeatureRoute feature="quantities"><SuppliersPage /></FeatureRoute></AdminRoute>} />
                  <Route path="/tables" element={<AdminRoute><RestaurantOnlyRoute><FeatureRoute feature="tables"><TableSetupPage /></FeatureRoute></RestaurantOnlyRoute></AdminRoute>} />
                  <Route path="*" element={<NotFound />} />
                </Routes>
              </Suspense>
            </Layout>
          </ProtectedRoute>
        }
      />
    </Routes>
  );
}

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <BrowserShortcutGuard />
      <AuthProvider>
        {/* Inside AuthProvider (gated on its own `ready`) so this never
            fires a request using a stale leftover token before the login
            gate has had a chance to apply - see AuthContext.tsx. */}
        <GlobalOnScreenKeyboard />
        <CartProvider>
          <ThemeProvider>
            <BrowserRouter>
              <HiddenModeProvider>
                <AppRoutes />
              </HiddenModeProvider>
            </BrowserRouter>
          </ThemeProvider>
        </CartProvider>
      </AuthProvider>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
