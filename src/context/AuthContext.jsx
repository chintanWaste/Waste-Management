import {
  createContext, useCallback, useContext, useEffect, useMemo, useState,
} from "react";
import { ROLES, roleReaches } from "../config/appConfig";
import * as authService from "../services/authService";
import { setAuditUser } from "../services/sheetsApi";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => authService.currentSession());
  const [busy, setBusy] = useState(false);

  const signIn = useCallback(async (username, password) => {
    setBusy(true);
    try {
      const session = await authService.login(username, password);
      setUser(session);
      return session;
    } finally {
      setBusy(false);
    }
  }, []);

  const signOut = useCallback(() => {
    authService.logout();
    setUser(null);
  }, []);

  /**
   * Pick up a change a Super Admin has made to this account.
   *
   * Role and assignments are copied into the session at sign-in, so without
   * this a Supervisor whose sources were just assigned would keep seeing "you
   * have no source types assigned" until they happened to sign out and in.
   * Runs once on load; a deactivated or deleted account is signed out.
   */
  useEffect(() => {
    let cancelled = false;
    if (!authService.currentSession()) return undefined;

    authService.refreshSession().then((fresh) => {
      if (!cancelled) setUser(fresh);
    });

    return () => { cancelled = true; };
  }, []);

  /*
   * The audit log records who made each change, and the writes go through
   * sheetsApi, which has no way to ask React who is signed in. Handing the
   * session over as it changes is what lets every write carry a name.
   */
  useEffect(() => { setAuditUser(user); }, [user]);

  const value = useMemo(() => {
    const role = user?.role || "";

    /**
     * Two questions, deliberately kept apart.
     *
     * `isAdmin` is "not a field supervisor": full data across every source and
     * area, every operations screen, set-up and certificates. `isSuperAdmin`
     * is narrower and gates the Administration section alone. Most screens
     * want the first — using the second there would lock an Admin out of work
     * they are meant to do.
     */
    const isAdmin = roleReaches(role, ROLES.ADMIN);
    const isSuperAdmin = roleReaches(role, ROLES.SUPER_ADMIN);

    return {
      user,
      busy,
      signIn,
      signOut,
      role,
      isAdmin,
      isSuperAdmin,
      /** Section 3.2 — a Supervisor works only on assigned source types. */
      canUseSource: (sourceKey) =>
        isAdmin || Boolean(user?.sources?.includes(sourceKey)),
      /** Blank assigned areas means all areas. */
      canUseArea: (area) =>
        isAdmin || !user?.areas?.length || user.areas.includes(area),
    };
  }, [user, busy, signIn, signOut]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
