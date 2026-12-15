/**
 * Left-hand menu (section 2 of the specification).
 *
 * `minRole` is the lowest role that may see an entry; anything without one is
 * open to every signed-in user. Entries a user may not use are hidden rather
 * than disabled, which is what section 3.2 asks for.
 *
 * The three roles divide the menu in two places: Set-up and Certificates are
 * closed to Supervisors, and Administration is closed to everyone but a Super
 * Admin — so an Admin sees the menu from the top down to Reports.
 *
 * The split is clean at the top: a Super Admin sees the Administration pages
 * alone, with none of the operational menu, which `visibleMenu` builds below.
 */

import {
  BadgeCheck, Boxes, Download, FileBarChart,
  LayoutDashboard, Link2, ListChecks, Settings, Truck, UserPlus,
} from "lucide-react";
import { ROLES, roleReaches } from "../../config/appConfig";

export const MENU = [
  {
    label: "Overview",
    items: [
      { key: "dashboard", label: "Dashboard", icon: LayoutDashboard, path: "/dashboard" },
    ],
  },
  {
    label: "Set-up",
    minRole: ROLES.ADMIN,
    items: [
      {
        key: "onboarding",
        label: "Onboarding",
        icon: UserPlus,
        minRole: ROLES.ADMIN,
        children: [
          { key: "vendors", label: "Vendors", path: "/onboarding/vendors" },
          { key: "bwgs", label: "BWGs", path: "/onboarding/bwgs" },
          { key: "mmrfs", label: "MMRF / RRR Centres", path: "/onboarding/mmrfs" },
          { key: "fleet", label: "RRR on Wheels", path: "/onboarding/rrr-on-wheels" },
        ],
      },
      {
        key: "linkage",
        label: "BWG–Vendor linkage",
        icon: Link2,
        path: "/linkage",
        minRole: ROLES.ADMIN,
      },
    ],
  },
  {
    label: "Operations",
    items: [
      { key: "inward", label: "Inward entry", icon: Download, path: "/inward" },
      { key: "stock", label: "Stock", icon: Boxes, path: "/stock" },
      { key: "dispatch", label: "Dispatch", icon: Truck, path: "/dispatch" },
      {
        key: "certificates",
        label: "Certificates",
        icon: BadgeCheck,
        path: "/certificates",
        minRole: ROLES.ADMIN,
      },
    ],
  },
  {
    label: "Output",
    items: [
      { key: "reports", label: "Reports", icon: FileBarChart, path: "/reports" },
      {
        key: "admin",
        label: "Administration",
        icon: Settings,
        minRole: ROLES.SUPER_ADMIN,
        children: [
          { key: "users", label: "Users", path: "/admin/users" },
          { key: "supervisors", label: "Supervisors", path: "/admin/supervisors" },
          { key: "approvals", label: "Approvals", path: "/admin/approvals" },
          { key: "deleted", label: "Deleted items", path: "/admin/deleted-items" },
          { key: "categories", label: "Waste categories", path: "/admin/waste-categories" },
          { key: "lists", label: "Master lists", path: "/admin/master-lists" },
          { key: "settings", label: "Settings", path: "/admin/settings" },
          { key: "audit", label: "Audit log", path: "/admin/audit-log" },
        ],
      },
    ],
  },
];

/** The Administration entry, found by key rather than by position. */
const adminEntry = () =>
  MENU.flatMap((group) => group.items).find((item) => item.key === "admin");

/**
 * What a Super Admin sees: the Administration pages and nothing else.
 *
 * A Super Admin administers the system rather than working in it, so the
 * operational half of the menu — Dashboard, Set-up, Operations, Reports —
 * is left to Admins and Supervisors. The Administration children are lifted
 * to the top level because they are now the whole menu, and so need no
 * collapsing entry to reach them.
 */
function superAdminMenu() {
  const admin = adminEntry();
  if (!admin?.children?.length) return [];

  return [{
    label: admin.label,
    items: admin.children.map((child) => ({ ...child })),
  }];
}

/** Keep only what this role may see. `role` is the Role column's own wording. */
export function visibleMenu(role) {
  if (roleReaches(role, ROLES.SUPER_ADMIN)) return superAdminMenu();

  const allowed = (entry) => !entry.minRole || roleReaches(role, entry.minRole);

  return MENU.filter(allowed)
    .map((group) => ({
      ...group,
      items: group.items.filter(allowed).map((item) => ({
        ...item,
        children: item.children?.filter(allowed),
      })),
    }))
    // A group whose every item was filtered out would otherwise leave its
    // heading behind with nothing under it.
    .filter((group) => group.items.length > 0);
}

/** Page title shown in the top bar, by path. */
export function titleForPath(pathname) {
  for (const group of MENU) {
    for (const item of group.items) {
      if (item.path === pathname) return { title: item.label, crumb: group.label };
      const child = item.children?.find((c) => c.path === pathname);
      if (child) return { title: child.label, crumb: item.label };
    }
  }
  return { title: "Dashboard", crumb: "Overview" };
}

/**
 * Where a role lands when it arrives at the site root or signs in.
 *
 * The Dashboard is no longer every role's home: a Super Admin's menu starts
 * at the Administration pages, so sending them to a screen their own menu
 * does not list would leave them with no way back to it.
 */
export function homePath(role) {
  const [first] = visibleMenu(role);
  return first?.items?.[0]?.path || first?.items?.[0]?.children?.[0]?.path || "/dashboard";
}
