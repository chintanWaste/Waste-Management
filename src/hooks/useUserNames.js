import { useEffect, useMemo, useState } from "react";
import { USERS, isDriveConfigured } from "../config/driveSchema";
import { readTab } from "../services/sheetsApi";

/**
 * Resolve the User_Id stored in Created_By and Updated_By to the person's name.
 *
 * Every record keeps the id rather than the name, so that renaming a user does
 * not rewrite history. A screen showing "U3" tells the reader nothing, so the
 * Users tab is read once and the id looked up for display.
 *
 * The lookup fails softly: if the tab cannot be read, or the id belongs to a
 * user who has since been removed, the id itself is shown rather than a blank.
 */
export function useUserNames() {
  const [users, setUsers] = useState([]);

  useEffect(() => {
    if (!isDriveConfigured()) return undefined;

    let live = true;
    readTab(USERS.tab)
      .then((rows) => { if (live) setUsers(rows); })
      .catch(() => { /* a name is a nicety; the id still shows */ });

    return () => { live = false; };
  }, []);

  return useMemo(() => {
    const byId = {};
    for (const u of users) {
      const name = u.Full_Name || u.Username;
      if (u.User_Id && name) byId[String(u.User_Id).trim()] = name;
    }
    return {
      nameOf: (id) => {
        const key = String(id ?? "").trim();
        if (!key) return "";
        return byId[key] || key;
      },
    };
  }, [users]);
}
