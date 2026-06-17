import { lazy, Suspense } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider } from "@/context/AuthContext";
import { LanguageProvider } from "@/context/LanguageContext";
import ProtectedRoute from "@/components/auth/ProtectedRoute";
import PublicLayout from "@/components/layout/PublicLayout";
import DashboardLayout from "@/components/layout/DashboardLayout";
import SuperadminLayout from "@/components/layout/SuperadminLayout";
import StaffLayout from "@/components/layout/StaffLayout";
import { isTireLoanEnabled } from "@/lib/featureFlags";

/* ── Lazy page imports ─────────────────────────────────────── */
const Index          = lazy(() => import("./pages/Index"));
const NotFound       = lazy(() => import("./pages/NotFound"));
const Shop           = lazy(() => import("./pages/Shop"));
const Offers         = lazy(() => import("./pages/Offers"));
const About          = lazy(() => import("./pages/About"));
const Contact        = lazy(() => import("./pages/Contact"));
const Faq            = lazy(() => import("./pages/Faq"));
const Legal          = lazy(() => import("./pages/Legal"));
const Unauthorized   = lazy(() => import("./pages/Unauthorized"));
const FinanceApply   = lazy(() => import("./pages/FinanceApply"));
const FinanceContract = lazy(() => import("./pages/FinanceContract"));

// Tire search flows (TireConnect-widget-powered)
const TiresByVehicle = lazy(() => import("./pages/search/TiresByVehicle"));
const TiresBySize    = lazy(() => import("./pages/search/TiresBySize"));

const Login          = lazy(() => import("./pages/auth/Login"));
const Signup         = lazy(() => import("./pages/auth/Signup"));
const ForgotPassword = lazy(() => import("./pages/auth/ForgotPassword"));
const ResetPassword  = lazy(() => import("./pages/auth/ResetPassword"));
const Onboarding     = lazy(() => import("./pages/auth/Onboarding"));

const DashboardHome     = lazy(() => import("./pages/dashboard/DashboardHome"));
// Named-export lazy helpers
const DashboardProfile  = lazy(() => import("./pages/dashboard/DashboardPages").then((m) => ({ default: m.DashboardProfile })));
const DashboardOrders   = lazy(() => import("./pages/dashboard/DashboardPages").then((m) => ({ default: m.DashboardOrders })));
const DashboardVehicles = lazy(() => import("./pages/dashboard/DashboardPages").then((m) => ({ default: m.DashboardVehicles })));
const DashboardWishlist = lazy(() => import("./pages/dashboard/DashboardPages").then((m) => ({ default: m.DashboardWishlist })));
const DashboardSettings = lazy(() => import("./pages/dashboard/DashboardPages").then((m) => ({ default: m.DashboardSettings })));

const SuperadminOverview = lazy(() => import("./pages/superadmin/SuperadminOverview"));
const AdminUsers         = lazy(() => import("./pages/superadmin/SuperadminPages").then((m) => ({ default: m.AdminUsers })));
const AdminProducts      = lazy(() => import("./pages/superadmin/SuperadminPages").then((m) => ({ default: m.AdminProducts })));
const AdminOrders        = lazy(() => import("./pages/superadmin/SuperadminPages").then((m) => ({ default: m.AdminOrders })));
const AdminAnalytics     = lazy(() => import("./pages/superadmin/SuperadminPages").then((m) => ({ default: m.AdminAnalytics })));
const AdminApi           = lazy(() => import("./pages/superadmin/SuperadminPages").then((m) => ({ default: m.AdminApi })));
const AdminContent       = lazy(() => import("./pages/superadmin/SuperadminPages").then((m) => ({ default: m.AdminContent })));
const AdminSettings      = lazy(() => import("./pages/superadmin/SuperadminPages").then((m) => ({ default: m.AdminSettings })));
const StaffLoans = lazy(() => import("./pages/staff/StaffLoans"));

/* ── Loading spinner ───────────────────────────────────────── */
function PageLoader() {
  return (
    <div className="flex min-h-[55vh] items-center justify-center">
      <div className="relative h-10 w-10">
        <div className="absolute inset-0 animate-spin rounded-full border-2 border-border border-t-brand" />
        <div className="absolute inset-1 animate-spin rounded-full border-2 border-transparent border-t-brand/30 [animation-duration:1.4s]" />
      </div>
    </div>
  );
}

const queryClient = new QueryClient();
const tireLoanEnabled = isTireLoanEnabled();

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <BrowserRouter>
        <LanguageProvider>
          <AuthProvider>
            <Suspense fallback={<PageLoader />}>
              <Routes>
              {/* Public layout */}
              <Route element={<PublicLayout />}>
                <Route path="/" element={<Index />} />
                <Route path="/shop" element={<Shop />} />
                <Route path="/tires/by-vehicle" element={<TiresByVehicle />} />
                <Route path="/tires/by-size"    element={<TiresBySize />} />
                <Route path="/offers" element={<Offers />} />
                <Route path="/about" element={<About />} />
                <Route path="/contact" element={<Contact />} />
                <Route path="/faq" element={<Faq />} />
                {tireLoanEnabled && <Route path="/finance/apply" element={<FinanceApply />} />}
                {tireLoanEnabled && <Route path="/finance/contract" element={<FinanceContract />} />}
                <Route path="/privacy-policy" element={<Legal title="Privacy Policy" kind="privacy" />} />
                <Route path="/terms" element={<Legal title="Terms of Service" kind="terms" />} />
                <Route path="/unauthorized" element={<Unauthorized />} />
              </Route>

              {/* Auth (no public chrome) */}
              <Route path="/login" element={<Login />} />
              <Route path="/signup" element={<Signup />} />
              <Route path="/forgot-password" element={<ForgotPassword />} />
              <Route path="/reset-password" element={<ResetPassword />} />
              <Route
                path="/onboarding"
                element={
                  <ProtectedRoute>
                    <Onboarding />
                  </ProtectedRoute>
                }
              />

              {/* Customer dashboard */}
              <Route
                element={
                  <ProtectedRoute roles={["customer", "superadmin"]}>
                    <DashboardLayout />
                  </ProtectedRoute>
                }
              >
                <Route path="/dashboard"           element={<DashboardHome />} />
                <Route path="/dashboard/profile"   element={<DashboardProfile />} />
                <Route path="/dashboard/orders"    element={<DashboardOrders />} />
                <Route path="/dashboard/vehicles"  element={<DashboardVehicles />} />
                <Route path="/dashboard/wishlist"  element={<DashboardWishlist />} />
                <Route path="/dashboard/settings"  element={<DashboardSettings />} />
              </Route>

              {/* Staff portal */}
              <Route
                element={
                  <ProtectedRoute roles={["staff", "superadmin"]}>
                    <StaffLayout />
                  </ProtectedRoute>
                }
              >
                <Route path="/staff/loans" element={<StaffLoans />} />
              </Route>

              {/* Superadmin */}
              <Route
                element={
                  <ProtectedRoute roles={["superadmin"]}>
                    <SuperadminLayout />
                  </ProtectedRoute>
                }
              >
                <Route path="/superadmin"                     element={<SuperadminOverview />} />
                <Route path="/superadmin/overview"            element={<SuperadminOverview />} />
                <Route path="/superadmin/users"               element={<AdminUsers />} />
                <Route path="/superadmin/products"            element={<AdminProducts />} />
                <Route path="/superadmin/orders"              element={<AdminOrders />} />
                <Route path="/superadmin/search-analytics"    element={<AdminAnalytics />} />
                <Route path="/superadmin/api-monitoring"      element={<AdminApi />} />
                <Route path="/superadmin/content"             element={<AdminContent />} />
                <Route path="/superadmin/settings"            element={<AdminSettings />} />
              </Route>

              {/* Catch-all */}
              <Route path="*" element={<NotFound />} />
              </Routes>
            </Suspense>
          </AuthProvider>
        </LanguageProvider>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
