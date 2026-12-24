import { useState } from "react";

/**
 * Which tab a page is on, remembered across a refresh.
 *
 * Kept in localStorage rather than the URL: a tab is a working position, not a
 * destination, and the pages share one route each. A remembered key that the
 * signed-in user may no longer open — their assigned sources can change, or
 * another user can sign in on the same browser — falls back to the first tab
 * they do have, so nothing renders blank.
 *
 * @param {string} name     storage key, unique per page
 * @param {string[]} keys   the tab keys open to this user, in display order
 * @param {string} [fallback] used when nothing is remembered; defaults to keys[0]
 */
export default function useStickyTab(name, keys, fallback) {
  const storageKey = `cwt.tab.${name}`;

  const [remembered, setRemembered] = useState(() => {
    try {
      return localStorage.getItem(storageKey) || "";
    } catch {
      return ""; // private browsing, or storage turned off
    }
  });

  const active = keys.includes(remembered) ? remembered : fallback ?? keys[0];

  const choose = (key) => {
    setRemembered(key);
    try {
      localStorage.setItem(storageKey, key);
    } catch {
      /* the tab still switches; it just will not survive the refresh */
    }
  };

  return [active, choose];
}
