import { Navigate, Route, Routes } from "react-router-dom";
import AppLayout from "../components/layout/AppLayout";
import { homePath } from "../components/layout/menuConfig";
import { useAuth } from "../context/AuthContext";
import { ROLES } from "../config/appConfig";
import ApprovalsPage from "../pages/admin/ApprovalsPage";
import AuditLogPage from "../pages/admin/AuditLogPage";
import DeletedItemsPage from "../pages/admin/DeletedItemsPage";
import MasterListsPage from "../pages/admin/MasterListsPage";
import SettingsPage from "../pages/admin/SettingsPage";
import SupervisorsPage from "../pages/admin/SupervisorsPage";
import UsersPage from "../pages/admin/UsersPage";
import WasteCategoriesPage from "../pages/admin/WasteCategoriesPage";
import LoginPage from "../pages/auth/LoginPage";
import CertificatesPage from "../pages/certificates/CertificatesPage";
import DashboardPage from "../pages/dashboard/DashboardPage";
import DispatchPage from "../pages/dispatch/DispatchPage";
import InwardPage from "../pages/inward/InwardPage";
import ReportsPage from "../pages/reports/ReportsPage";
import StockPage from "../pages/stock/StockPage";
import LinkagePage from "../pages/linkage/LinkagePage";
import BwgsPage from "../pages/onboarding/BwgsPage";
import FleetPage from "../pages/onboarding/FleetPage";
import MmrfsPage from "../pages/onboarding/MmrfsPage";
import VendorsPage from "../pages/onboarding/VendorsPage";
import ProtectedRoute from "./ProtectedRoute";

/**
 * Set-up and certificates: closed to Supervisors, open to Admin and above.
 *
 * These are the screens between the Dashboard and Reports that a Supervisor
 * has no business in, but which an Admin runs day to day.
 */
const ADMIN_PAGES = [
  ["/onboarding/vendors", VendorsPage],
  ["/onboarding/bwgs", BwgsPage],
  ["/onboarding/mmrfs", MmrfsPage],
  ["/onboarding/rrr-on-wheels", FleetPage],
  ["/linkage", LinkagePage],
  ["/certificates", CertificatesPage],
];

/** The Administration section (section 17) — Super Admin alone. */
const SUPER_ADMIN_PAGES = [
  ["/admin/users", UsersPage],
  ["/admin/supervisors", SupervisorsPage],
  ["/admin/approvals", ApprovalsPage],
  ["/admin/deleted-items", DeletedItemsPage],
  ["/admin/waste-categories", WasteCategoriesPage],
  ["/admin/master-lists", MasterListsPage],
  ["/admin/settings", SettingsPage],
  ["/admin/audit-log", AuditLogPage],
];

/** Screens a Supervisor may open too, filtered further by assigned sources. */
const SHARED_PAGES = [
  ["/inward", InwardPage],
  ["/stock", StockPage],
  ["/dispatch", DispatchPage],
  ["/reports", ReportsPage],
];

/** The first screen of this role’s own menu. */
function Home() {
  const { role } = useAuth();
  return <Navigate to={homePath(role)} replace />;
}

export default function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />

      <Route
        element={
          <ProtectedRoute>
            <AppLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Home />} />
        <Route path="/dashboard" element={<DashboardPage />} />

        {ADMIN_PAGES.map(([path, Page]) => (
          <Route
            key={path}
            path={path}
            element={
              <ProtectedRoute minRole={ROLES.ADMIN}>
                <Page />
              </ProtectedRoute>
            }
          />
        ))}

        {SUPER_ADMIN_PAGES.map(([path, Page]) => (
          <Route
            key={path}
            path={path}
            element={
              <ProtectedRoute minRole={ROLES.SUPER_ADMIN}>
                <Page />
              </ProtectedRoute>
            }
          />
        ))}

        {SHARED_PAGES.map(([path, Page]) => (
          <Route key={path} path={path} element={<Page />} />
        ))}
      </Route>

      <Route path="*" element={<Home />} />
    </Routes>
  );
}
