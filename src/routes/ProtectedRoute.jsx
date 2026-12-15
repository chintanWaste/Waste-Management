import { Navigate, useLocation } from "react-router-dom";
import { roleReaches } from "../config/appConfig";
import { useAuth } from "../context/AuthContext";

/**
 * Signed-in users only, and only those whose role reaches `minRole`.
 *
 * Hiding a menu entry is not access control on its own — the path can still be
 * typed into the address bar — so every restricted page is guarded here with
 * the same rule the menu uses, and anyone short of it is sent to the
 * Dashboard, which every signed-in user may see.
 */
export default function ProtectedRoute({ minRole = "", children }) {
  const { user, role } = useAuth();
  const location = useLocation();

  if (!user) return <Navigate to="/login" state={{ from: location }} replace />;
  if (minRole && !roleReaches(role, minRole)) {
    return <Navigate to="/dashboard" replace />;
  }

  return children;
}
