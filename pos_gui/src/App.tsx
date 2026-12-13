import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { Layout } from "@/components/Layout";
import { ThemeProvider } from "@/components/ThemeProvider";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";
import { HiddenModeProvider } from "@/contexts/HiddenModeContext";
import Index from "./pages/Index";
import InvoicePage from "./pages/InvoicePage";
import ReportsPage from "./pages/ReportsPage";
import InventoryPage from "./pages/InventoryPage";
import RefundsPage from "./pages/RefundsPage";
import UsersPage from "./pages/UsersPage";
import SettingsPage from "./pages/SettingsPage";
import LoginPage from "./pages/LoginPage";
import NotFound from "./pages/NotFound";
import CategoriesPage from "./pages/CategoriesPage";
import SalesHistoryPage from "./pages/SalesHistoryPage";
import CustomersPage from "./pages/CustomersPage";
import SuppliersPage from "./pages/SuppliersPage";
import TableSetupPage from "./pages/TableSetupPage";
import RestaurantHome from "./pages/RestaurantHome";
import TableOrderPage from "./pages/TableOrderPage";
import { ReactNode } from "react";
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
    queryKey: ["store-settings"],
    queryFn: () => settingsApi.get(),
    staleTime: 5 * 60_000, // store_type essentially never changes at runtime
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
                <Route path="/tables" element={<AdminRoute><FeatureRoute feature="tables"><TableSetupPage /></FeatureRoute></AdminRoute>} />
                <Route path="*" element={<NotFound />} />
              </Routes>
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
      <AuthProvider>
        <ThemeProvider>
          <BrowserRouter>
            <HiddenModeProvider>
              <AppRoutes />
            </HiddenModeProvider>
          </BrowserRouter>
        </ThemeProvider>
      </AuthProvider>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
