/**
 * The arithmetic behind the two-level categorisation tabs (section 12.4),
 * kept apart from the screens that show it.
 *
 * Both of the things this file decides — whether an entry's break-up still
 * agrees with the weight it was taken from, and what a sheet of typed figures
 * amounts to — are the kind that have to be right rather than merely look
 * right, so they are plain functions over plain data and can be checked
 * without rendering anything.
 */

/** Two weights that agree to within half a gram are the same weight. */
export const BALANCE_TOLERANCE = 0.005;

/** A number from a sheet cell, which may be blank, text, or already a number. */
const num = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/**
 * The saved break-up of each entry of one source type, by the id it was filed
 * under.
 *
 * Entry_Categories holds every source's lines together, so the source type has
 * to be matched as well as the reference — BWG's BC1 and an MMRF batch could
 * otherwise be read as the same entry.
 */
export function linesByEntry(entryCategories = [], sourceType) {
  const out = new Map();
  for (const line of entryCategories) {
    if (line.Source_Type !== sourceType) continue;
    const key = String(line.Entry_Ref_Id);
    if (!out.has(key)) out.set(key, []);
    out.get(key).push(line);
  }
  return out;
}

/**
 * Each entry with its break-up and the state that break-up is in.
 *
 * Three states, not two. "Does not match" is its own, because an entry's total
 * can be corrected on its entry tab after the break-up was saved and nothing
 * reopens the categorisation screen when that happens. A break-up that no
 * longer adds up has to say so, or it would read as finished while quietly
 * disagreeing with the weight it is supposed to account for.
 *
 * The state is read off the lines themselves rather than any status column:
 * the lines are what stock and the reports count, and a column can fall out of
 * step with them — the Sheet has rows marked Pending that were categorised
 * long ago.
 */
export function categorisationRows({ entries = [], entryCategories = [], sourceType }) {
  const byEntry = linesByEntry(entryCategories, sourceType);

  return entries.map((entry) => {
    const lines = byEntry.get(String(entry.refId)) || [];
    const categorisedKg = lines.reduce((sum, l) => sum + num(l.Quantity_Kg), 0);
    const totalKg = num(entry.totalKg);

    return {
      ...entry,
      id: entry.refId,
      lines,
      totalKg,
      Categorised_Kg: Number(categorisedKg.toFixed(2)),
      Categorised_By: lines[0]?.Created_By || "",
      Categorisation: !lines.length
        ? "Pending"
        : Math.abs(categorisedKg - totalKg) < BALANCE_TOLERANCE
          ? "Done"
          : "Does not match",
    };
  });
}

/** One group's entered figure converted to kg — litres take the factor. */
export function groupKg(group, entered, litreToKg) {
  const n = Number(entered);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return group.unit === "Litre" ? n * litreToKg : n;
}

/**
 * The typed figures as the lines that will be written to Entry_Categories.
 *
 * A group with nothing in it, or with something that is not a positive number,
 * is left out rather than written as a zero: a line of 0 kg would say the
 * group was sorted and found empty, which is a different claim from not having
 * been counted.
 *
 * `name` and `group` are both the group's name. Entry_Categories keeps the
 * wording of the category as it stood when the entry was made, and at this
 * level the group is the category.
 */
export function buildGroupLines({ groupCategories = [], amounts = {}, litreToKg }) {
  const out = [];
  for (const group of groupCategories) {
    const entered = amounts[group.id];
    if (entered === undefined || entered === "") continue;
    const quantityKg = groupKg(group, entered, litreToKg);
    if (quantityKg <= 0) continue;
    out.push({
      categoryId: group.id,
      name: group.group,
      group: group.group,
      stream: group.stream,
      unit: group.unit,
      quantityEntered: Number(entered),
      quantityKg: Number(quantityKg.toFixed(2)),
    });
  }
  return out;
}

/**
 * The categories of this break-up that stock has already been dispatched
 * against.
 *
 * Replacing a break-up moves its weight from one Category_Id to another, but
 * the dispatches drawn from the old one stay where they are. If 100 kg was
 * collected as Newspaper and 80 kg of Newspaper has since gone out, re-filing
 * that 100 kg under Dry > Paper leaves Newspaper at minus 80 — stock that was
 * dispatched out of a category nothing was ever collected into.
 *
 * So this answers the question worth asking before a replacement: which of
 * these categories is already spoken for. A deleted dispatch does not count,
 * because its lines no longer draw on anything.
 */
export function dispatchedCategoriesOf(lines = [], dispatch = [], dispatchLines = []) {
  const liveCodes = new Set(
    dispatch
      .filter((d) => String(d.Status || "Active").toLowerCase() !== "deleted")
      .map((d) => String(d.Dispatch_Code))
  );

  const drawnOn = new Set(
    dispatchLines
      .filter((l) => liveCodes.has(String(l.Dispatch_Code)))
      .map((l) => String(l.Category_Id))
  );

  const out = new Map();
  for (const line of lines) {
    if (!drawnOn.has(String(line.Category_Id))) continue;
    out.set(String(line.Category_Id), line.Waste_Category || line.Category_Id);
  }
  return [...out.values()];
}

/** What the lines add up to per stream, in kg. */
export function streamTotals(lines = []) {
  const totals = {};
  for (const line of lines) {
    totals[line.stream] = (totals[line.stream] || 0) + line.quantityKg;
  }
  return totals;
}

/**
 * Whether the sheet may be submitted, and by how much it is out if not.
 *
 * A total of zero is never balanced, however little has been entered against
 * it: an entry with no weight is not something to break up.
 */
export function balanceOf(lines = [], totalKg) {
  const entered = lines.reduce((sum, l) => sum + l.quantityKg, 0);
  const target = num(totalKg);
  const remaining = Number((target - entered).toFixed(2));
  return {
    entered,
    target,
    remaining,
    balanced: Math.abs(remaining) < BALANCE_TOLERANCE && target > 0,
  };
}

/**
 * Whether two sheets of typed figures say the same thing.
 *
 * A box left blank and a box holding 0 are the same claim — nothing was
 * counted into that group — so both drop out before the comparison, and
 * "399.86" and "399.860" are the same weight. Used to tell an edit that has
 * actually moved something from one that was opened and closed again, which
 * is what keeps a break-up from being rewritten, and logged, for nothing.
 */
export function sameAmounts(a = {}, b = {}) {
  const clean = (amounts) => {
    const out = new Map();
    for (const [id, value] of Object.entries(amounts)) {
      const n = Number(value);
      if (!Number.isFinite(n) || n <= 0) continue;
      out.set(id, n);
    }
    return out;
  };

  const left = clean(a);
  const right = clean(b);
  if (left.size !== right.size) return false;

  for (const [id, value] of left) {
    if (!right.has(id)) return false;
    if (Math.abs(right.get(id) - value) >= BALANCE_TOLERANCE) return false;
  }
  return true;
}

/**
 * A saved break-up as the sheet's own boxes, so re-entering one starts from
 * what is already filled in rather than from an empty sheet.
 *
 * Keyed by Category_Id, which is what both sheets key their inputs by, and
 * holding the figure as it was typed — litres for a group counted in litres,
 * not the kg it was converted to — because that is the box it goes back into.
 */
export function amountsFromLines(lines = []) {
  const out = {};
  for (const line of lines) {
    const entered = line.Quantity_Entered ?? line.Quantity_Kg;
    if (entered === undefined || entered === "") continue;
    out[String(line.Category_Id)] = String(entered);
  }
  return out;
}
