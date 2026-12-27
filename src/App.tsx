import { lazy, Suspense, useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { isSupabaseConfigured } from "./lib/supabase";
import { ToastProvider } from "./components/Toast";
import SetupRequired from "./components/SetupRequired";
import ErrorBoundary from "./components/ErrorBoundary";
import StorefrontPage from "./features/storefront/StorefrontPage";
import ProductPage from "./features/storefront/ProductPage";
import TrackPage from "./features/storefront/TrackPage";
import LegalPage from "./features/storefront/LegalPage";
import BuildQuotePage from "./features/storefront/BuildQuotePage";
import { GuidesPage, GuidePage } from "./features/storefront/GuidesPage";
import ContactPage from "./features/storefront/ContactPage";
import UnsubscribePage from "./features/storefront/UnsubscribePage";
import StorefrontShell from "./features/storefront/StorefrontShell";
import { useSmoothScroll } from "./lib/smoothScroll";
import { trackMetaEvent } from "./lib/metaPixel";
import {
  AdminAuthProvider,
  AdminLogin,
  RequireStaff,
  RoleGate,
  StaffSplash,
} from "./features/admin/AdminAuth";
import AdminLayout from "./features/admin/AdminLayout";
import { AdminI18nProvider } from "./features/admin/i18n";
import "./features/admin/admin.css";

// The operations pages (charts, tables, forms) are loaded on demand so the
// storefront bundle stays lean for shoppers.
const Dashboard = lazy(() => import("./features/admin/pages/Dashboard"));
const Orders = lazy(() => import("./features/admin/pages/Orders"));
const Customers = lazy(() => import("./features/admin/pages/Customers"));
const Catalog = lazy(() => import("./features/admin/pages/Catalog"));
const Inventory = lazy(() => import("./features/admin/pages/Inventory"));
const Promotions = lazy(() => import("./features/admin/pages/Promotions"));
const Delivery = lazy(() => import("./features/admin/pages/Delivery"));
const Content = lazy(() => import("./features/admin/pages/Content"));
const Reviews = lazy(() => import("./features/admin/pages/Reviews"));
const Newsletter = lazy(() => import("./features/admin/pages/Newsletter"));
const Settings = lazy(() => import("./features/admin/pages/Settings"));
const Suppliers = lazy(() => import("./features/admin/pages/Suppliers"));
const Activity = lazy(() => import("./features/admin/pages/Activity"));
const Finance = lazy(() => import("./features/admin/pages/Finance"));
const Landing = lazy(() => import("./features/admin/pages/Landing"));
const Staff = lazy(() => import("./features/admin/pages/Staff"));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      staleTime: 10_000,
    },
  },
});

function SmoothScroll() {
  useSmoothScroll();
  return null;
}

function MetaPixelTracker() {
  const { pathname } = useLocation();
  useEffect(() => {
    trackMetaEvent("PageView");
  }, [pathname]);
  return null;
}

export default function App() {
  if (!isSupabaseConfigured) {
    return (
      <ErrorBoundary>
        <SetupRequired />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <BrowserRouter>
            <SmoothScroll />
            <MetaPixelTracker />
            <AdminAuthProvider>
              <Suspense fallback={<StaffSplash />}>
                <Routes>
                <Route path="/" element={<StorefrontPage />} />
                <Route
                  path="/product/:slug"
                  element={
                    <StorefrontShell>
                      <ProductPage />
                    </StorefrontShell>
                  }
                />
                <Route
                  path="/build"
                  element={
                    <StorefrontShell>
                      <BuildQuotePage />
                    </StorefrontShell>
                  }
                />
                <Route
                  path="/track"
                  element={
                    <StorefrontShell>
                      <TrackPage />
                    </StorefrontShell>
                  }
                />
                <Route
                  path="/legal/:slug"
                  element={
                    <StorefrontShell>
                      <LegalPage />
                    </StorefrontShell>
                  }
                />
                <Route path="/legal" element={<Navigate to="/legal/privacy" replace />} />
                <Route path="/guides" element={<StorefrontShell><GuidesPage /></StorefrontShell>} />
                <Route path="/guides/:slug" element={<StorefrontShell><GuidePage /></StorefrontShell>} />
                <Route path="/contact" element={<StorefrontShell><ContactPage /></StorefrontShell>} />
                <Route path="/unsubscribe" element={<StorefrontShell><UnsubscribePage /></StorefrontShell>} />
                <Route
                  path="/admin/login"
                  element={
                    <AdminI18nProvider>
                      <AdminLogin />
                    </AdminI18nProvider>
                  }
                />
                <Route
                  path="/admin"
                  element={
                    <AdminI18nProvider>
                      <RequireStaff>
                        <AdminLayout />
                      </RequireStaff>
                    </AdminI18nProvider>
                  }
                >
                  <Route
                    index
                    element={
                      <RoleGate min="manager">
                        <Dashboard />
                      </RoleGate>
                    }
                  />
                  <Route path="orders" element={<Orders />} />
                  <Route path="customers" element={<Customers />} />
                  <Route
                    path="catalog"
                    element={
                      <RoleGate min="manager">
                        <Catalog />
                      </RoleGate>
                    }
                  />
                  <Route
                    path="inventory"
                    element={
                      <RoleGate min="manager">
                        <Inventory />
                      </RoleGate>
                    }
                  />
                  <Route
                    path="suppliers"
                    element={
                      <RoleGate min="manager">
                        <Suppliers />
                      </RoleGate>
                    }
                  />
                  <Route
                    path="promotions"
                    element={
                      <RoleGate min="manager">
                        <Promotions />
                      </RoleGate>
                    }
                  />
                  <Route
                    path="delivery"
                    element={
                      <RoleGate min="manager">
                        <Delivery />
                      </RoleGate>
                    }
                  />
                  <Route
                    path="landing"
                    element={
                      <RoleGate min="manager">
                        <Landing />
                      </RoleGate>
                    }
                  />
                  <Route
                    path="content"
                    element={
                      <RoleGate min="manager">
                        <Content />
                      </RoleGate>
                    }
                  />
                  <Route path="finance" element={<RoleGate min="manager"><Finance /></RoleGate>} />
                  <Route path="reviews" element={<Reviews />} />
                  <Route path="newsletter" element={<Newsletter />} />
                  <Route
                    path="settings"
                    element={
                      <RoleGate min="manager">
                        <Settings />
                      </RoleGate>
                    }
                  />
                  <Route
                    path="activity"
                    element={
                      <RoleGate min="manager">
                        <Activity />
                      </RoleGate>
                    }
                  />
                  <Route
                    path="staff"
                    element={
                      <RoleGate min="owner">
                        <Staff />
                      </RoleGate>
                    }
                  />
                </Route>
                <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </Suspense>
            </AdminAuthProvider>
          </BrowserRouter>
        </ToastProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
