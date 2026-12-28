import { useMemo } from "react";
import { WASTE_CATEGORIES } from "../config/driveSchema";
import { useSheetData } from "./useSheetData";

/**
 * The waste category master (section 4.2), read live from the Sheet.
 *
 * Screens show categories grouped by stream, then material group, in the order
 * of the master. Deactivated categories are hidden from new entries but stay in
 * history, so `all` keeps them and `categories` does not.
 */

/**
 * The id a material group is recorded under when an entry is broken up at
 * group level rather than category level (MMRF, RRR on Wheels and Special
 * collection — section 12.4).
 *
 * Entry_Categories and Dispatch_Lines are keyed on Category_Id, and stock is
 * added up per id, so a group-level line still needs an id of its own. The
 * "GRP:" prefix keeps it clear of the master's own ids (CAT1, CAT2 …), which
 * are always a prefix followed by digits, so the two can never collide and a
 * group line is recognisable on sight in the Sheet.
 */
export const groupCategoryId = (stream, group) => `GRP:${stream}|${group}`;

/** Whether an id written by `groupCategoryId` — i.e. a whole material group. */
export const isGroupCategoryId = (id) => String(id || "").startsWith("GRP:");

export function useCategories() {
  const { rows, loading, error, reload } = useSheetData(WASTE_CATEGORIES.tab);

  return useMemo(() => {
    const all = rows
      .filter((r) => r.Category_Id)
      .map((r) => ({
        id: r.Category_Id,
        no: Number(r.Serial_No) || 0,
        sort: Number(r.Sort_Order) || Number(r.Serial_No) || 0,
        stream: r.Waste_Stream,
        group: r.Material_Group,
        name: r.Waste_Category,
        unit: r.Unit || "Kg",
        certificate: r.Certificate_Requirement,
        active: String(r.Status || "Active").toLowerCase() === "active",
      }))
      .sort((a, b) => a.sort - b.sort);

    const categories = all.filter((c) => c.active);

    /** [{ stream, groups: [{ group, items: [...] }] }] in master order. */
    const grouped = [];
    for (const c of categories) {
      let stream = grouped.find((s) => s.stream === c.stream);
      if (!stream) { stream = { stream: c.stream, groups: [] }; grouped.push(stream); }
      let group = stream.groups.find((g) => g.group === c.group);
      if (!group) { group = { group: c.group, items: [] }; stream.groups.push(group); }
      group.items.push(c);
    }

    /**
     * Each material group as a category in its own right, for the screens that
     * record a total per group instead of per category.
     *
     * The unit is the group's only when every category in it is counted that
     * way — a group holding both kilos and litres has no single unit to offer,
     * so it falls back to Kg. A certificate is required for the group as soon
     * as one category in it requires one, which is the same reading
     * `certificateGroups` takes and the level certificates are issued at.
     */
    const groupCategories = grouped.flatMap((stream) =>
      stream.groups.map((g) => {
        const units = [...new Set(g.items.map((c) => c.unit))];
        return {
          id: groupCategoryId(stream.stream, g.group),
          isGroup: true,
          stream: stream.stream,
          group: g.group,
          name: g.group,
          unit: units.length === 1 ? units[0] : "Kg",
          certificate: g.items.some((c) => c.certificate === "Required")
            ? "Required"
            : "Not Required",
          items: g.items,
        };
      })
    );

    /**
     * Every id a line can be filed under: the master's own categories, and the
     * material groups. Dispatch reads a line's wording back out of here, so a
     * group-level line has to resolve as readily as a category-level one.
     */
    const byId = Object.fromEntries(
      [...all, ...groupCategories].map((c) => [c.id, c])
    );

    /** Material groups that contain at least one certificate-required category. */
    const certificateGroups = [
      ...new Set(categories.filter((c) => c.certificate === "Required").map((c) => c.group)),
    ];

    return {
      all, categories, grouped, groupCategories, byId, certificateGroups,
      streams: [...new Set(categories.map((c) => c.stream))],
      materialGroups: [...new Set(categories.map((c) => c.group))],
      loading, error, reload,
    };
  }, [rows, loading, error, reload]);
}
