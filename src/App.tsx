import { lazy, Suspense, useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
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
import CatalogLandingPage from "./features/storefront/CatalogLandingPage";
import NewsletterConfirmPage from "./features/storefront/NewsletterConfirmPage";
import TradeInPage from "./features/storefront/TradeInPage";
import FinancePage from "./features/storefront/FinancePage";
import AlertsPage from "./features/storefront/AlertsPage";
import ComparePage from "./features/storefront/ComparePage";
import GalleryPage from "./features/storefront/GalleryPage";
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
const Pos = lazy(() => import("./features/admin/pages/Pos"));
const TradeIns = lazy(() => import("./features/admin/pages/TradeIns"));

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
                {renderStorefrontRoutes()}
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
                  <Route path="pos" element={<Pos />} />
                  <Route path="trade-ins" element={<TradeIns />} />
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
                <Route path="/en" element={<StripEnRedirect />} />
                <Route path="/en/*" element={<StripEnRedirect />} />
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

function StripEnRedirect() {
  const location = useLocation();
  const target = (location.pathname.replace(/^\/en(?=\/|$)/, "") || "/") + location.search + location.hash;
  return <Navigate to={target} replace />;
}

function renderStorefrontRoutes(): ReactNode {
  const prefixes = ["", "/fr", "/ar"];
  const out: ReactNode[] = [];
  prefixes.forEach((prefix) => {
    const home = prefix || "/";
    const sub = (path: string) => `${prefix}${path}`;
    out.push(
      <Route key={`${prefix || "en"}-home`} path={home} element={<StorefrontPage />} />,
      <Route key={`${prefix || "en"}-product`} path={sub("/product/:slug")} element={<StorefrontShell><ProductPage /></StorefrontShell>} />,
      <Route key={`${prefix || "en"}-cat`} path={sub("/c/:slug")} element={<StorefrontShell><CatalogLandingPage kind="category" /></StorefrontShell>} />,
      <Route key={`${prefix || "en"}-brand`} path={sub("/brand/:slug")} element={<StorefrontShell><CatalogLandingPage kind="brand" /></StorefrontShell>} />,
      <Route key={`${prefix || "en"}-build`} path={sub("/build")} element={<StorefrontShell><BuildQuotePage /></StorefrontShell>} />,
      <Route key={`${prefix || "en"}-track`} path={sub("/track")} element={<StorefrontShell><TrackPage /></StorefrontShell>} />,
      <Route key={`${prefix || "en"}-legal-slug`} path={sub("/legal/:slug")} element={<StorefrontShell><LegalPage /></StorefrontShell>} />,
      <Route key={`${prefix || "en"}-legal`} path={sub("/legal")} element={<Navigate to={sub("/legal/privacy")} replace />} />,
      <Route key={`${prefix || "en"}-guides`} path={sub("/guides")} element={<StorefrontShell><GuidesPage /></StorefrontShell>} />,
      <Route key={`${prefix || "en"}-guide`} path={sub("/guides/:slug")} element={<StorefrontShell><GuidePage /></StorefrontShell>} />,
      <Route key={`${prefix || "en"}-contact`} path={sub("/contact")} element={<StorefrontShell><ContactPage /></StorefrontShell>} />,
      <Route key={`${prefix || "en"}-unsub`} path={sub("/unsubscribe")} element={<StorefrontShell><UnsubscribePage /></StorefrontShell>} />,
      <Route key={`${prefix || "en"}-nlconf`} path={sub("/newsletter-confirm")} element={<StorefrontShell><NewsletterConfirmPage /></StorefrontShell>} />,
      <Route key={`${prefix || "en"}-reprise`} path={sub("/reprise")} element={<StorefrontShell><TradeInPage /></StorefrontShell>} />,
      <Route key={`${prefix || "en"}-financement`} path={sub("/financement")} element={<StorefrontShell><FinancePage /></StorefrontShell>} />,
      <Route key={`${prefix || "en"}-alerts`} path={sub("/alerts")} element={<StorefrontShell><AlertsPage /></StorefrontShell>} />,
      <Route key={`${prefix || "en"}-compare`} path={sub("/compare")} element={<StorefrontShell><ComparePage /></StorefrontShell>} />,
      <Route key={`${prefix || "en"}-gallery`} path={sub("/gallery")} element={<StorefrontShell><GalleryPage /></StorefrontShell>} />,
    );
  });
  return out;
}
