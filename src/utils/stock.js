/**
 * Stock (specification section 13 and the formula in 5.1).
 *
 * Stock is kept separately for each source type and is never mixed. For a date
 * range the screen shows four columns: opening (at the start date), collected
 * and dispatched (within the range) and closing (at the end date).
 *
 * MMRF stock is a total per centre, with no categories. BWG category stock
 * comes from the daily vendor characterisation, pooled across all vendors.
 */

import { parseDate, toInputDate } from "./format";

const num = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

const live = (row) => String(row.Status || "Active").toLowerCase() !== "deleted";

const before = (value, boundary) => {
  const d = parseDate(value);
  return d && boundary ? d < parseDate(boundary) : false;
};

const within = (value, from, to) => {
  const d = parseDate(value);
  if (!d) return false;
  if (from && d < parseDate(from)) return false;
  if (to && d > parseDate(to)) return false;
  return true;
};

const onOrBefore = (value, boundary) => {
  const d = parseDate(value);
  return d && boundary ? d <= parseDate(boundary) : false;
};

/**
 * Category-level stock for one categorised source type.
 *
 * Returns a flat list of { categoryId, name, group, stream, opening, collected,
 * dispatched, closing } plus an "Uncategorised" figure: inward totals whose
 * entries have not been broken into categories and so cannot be dispatched.
 */
export function categoryStock({
  sourceType, entryCategories, dispatch, dispatchLines, from, to,
}) {
  const lines = entryCategories.filter((l) => l.Source_Type === sourceType);

  const dispatchDates = new Map(
    dispatch
      .filter((d) => live(d) && d.Source_Type === sourceType)
      .map((d) => [d.Dispatch_Code, d.Dispatch_Date])
  );

  const rows = new Map();

  const touch = (id, line) => {
    if (!rows.has(id)) {
      rows.set(id, {
        categoryId: id,
        name: line.Waste_Category || id,
        group: line.Material_Group || "Unspecified",
        stream: line.Waste_Stream || "Unspecified",
        opening: 0, collected: 0, dispatched: 0,
      });
    }
    return rows.get(id);
  };

  for (const line of lines) {
    const row = touch(line.Category_Id, line);
    const kg = num(line.Quantity_Kg);
    if (before(line.Collection_Date, from)) row.opening += kg;
    if (within(line.Collection_Date, from, to)) row.collected += kg;
  }

  for (const line of dispatchLines) {
    const when = dispatchDates.get(line.Dispatch_Code);
    if (!when) continue;
    const row = touch(line.Category_Id, line);
    const kg = num(line.Quantity_Kg);
    if (before(when, from)) row.opening -= kg;
    if (within(when, from, to)) row.dispatched += kg;
  }

  return [...rows.values()]
    .map((r) => ({ ...r, closing: r.opening + r.collected - r.dispatched }))
    .filter((r) => r.opening || r.collected || r.dispatched || r.closing);
}

/** The flat category rows nested as stream > material group > category. */
export function groupStock(rows) {
  const streams = new Map();

  for (const row of rows) {
    if (!streams.has(row.stream)) {
      streams.set(row.stream, {
        name: row.stream, opening: 0, collected: 0, dispatched: 0, closing: 0,
        groups: new Map(),
      });
    }
    const stream = streams.get(row.stream);

    if (!stream.groups.has(row.group)) {
      stream.groups.set(row.group, {
        name: row.group, opening: 0, collected: 0, dispatched: 0, closing: 0, items: [],
      });
    }
    const group = stream.groups.get(row.group);

    group.items.push(row);
    for (const key of ["opening", "collected", "dispatched", "closing"]) {
      group[key] += row[key];
      stream[key] += row[key];
    }
  }

  return [...streams.values()].map((s) => ({ ...s, groups: [...s.groups.values()] }));
}

/**
 * Inward that has been recorded but not categorised, so it cannot be dispatched
 * by category (section 5.1).
 *
 * `keyOf` says what an entry is known by in Entry_Categories, for a source
 * whose id is not a single column. MMRF is one: its rows are categorised as a
 * batch — one area and date together — and a row saved before batches were
 * stamped has no Batch_Id of its own, so the area and date stand in for it,
 * exactly as the categorisation tab keys them.
 */
export function uncategorised({
  sourceType, inwardRows, amountColumn, idColumn, entryCategories, from, to,
  keyOf = (row) => row[idColumn],
}) {
  const categorised = new Set(
    entryCategories
      .filter((l) => l.Source_Type === sourceType)
      .map((l) => String(l.Entry_Ref_Id))
  );

  let opening = 0;
  let collected = 0;

  for (const row of inwardRows) {
    if (!live(row)) continue;
    if (categorised.has(String(keyOf(row)))) continue;
    const kg = num(row[amountColumn]);
    if (before(row.Collection_Date, from)) opening += kg;
    if (within(row.Collection_Date, from, to)) collected += kg;
  }

  return { opening, collected, dispatched: 0, closing: opening + collected };
}

/**
 * What a BWG characterisation's Vendor_Code holds when a whole day was
 * characterised at once rather than one BWG of it. Spelled out here rather
 * than imported, so this file stays free of the write services.
 */
const WHOLE_DAY = "ALL";

/**
 * BWG inward that is not yet broken into categories.
 *
 * The day's collection is the BWG daily entry, not the characterisation
 * record: a BWG that was collected from but never opened for categorisation
 * has no record at all, so measuring the uncategorised figure against the
 * characterisation tab left that collection out of stock altogether — a day
 * of 270 kg showed as 90 because only three of its BWGs had a record.
 *
 * A daily row drops out of this figure once its own BWG — or the whole day,
 * when it was characterised as one — has category lines against it, because
 * those kilos are then counted by category instead.
 */
export function bwgUncategorised({ inwardBwg, bwgCharacterisation, entryCategories, from, to }) {
  const withLines = new Set(
    entryCategories.filter((l) => l.Source_Type === "BWG").map((l) => String(l.Entry_Ref_Id))
  );

  // Dates are keyed through parseDate: the two tabs are read as separate CSVs
  // and the same day can come back written differently in each.
  const key = (date, code) => `${toInputDate(date)}|${code}`;

  const categorised = new Set();
  for (const row of bwgCharacterisation) {
    if (!live(row) || !parseDate(row.Collection_Date)) continue;
    if (!withLines.has(String(row.Characterisation_Id))) continue;
    categorised.add(key(row.Collection_Date, row.Vendor_Code));
  }

  let opening = 0;
  let collected = 0;

  for (const row of inwardBwg) {
    if (!live(row) || !row.BWG_Code || !parseDate(row.Collection_Date)) continue;
    if (categorised.has(key(row.Collection_Date, row.BWG_Code))) continue;
    if (categorised.has(key(row.Collection_Date, WHOLE_DAY))) continue;

    const kg = num(row.Waste_Collected_Kg);
    if (before(row.Collection_Date, from)) opening += kg;
    if (within(row.Collection_Date, from, to)) collected += kg;
  }

  return { opening, collected, dispatched: 0, closing: opening + collected };
}

/**
 * What MMRF dispatches made before the change take out, before the period and
 * within it.
 *
 * MMRF is dispatched by material group now, and those dispatches carry
 * category lines that `categoryStock` deducts group by group like any other
 * source's. What this counts is the older kind: a centre and a total, with no
 * lines under it, from when a centre's total was all MMRF stock amounted to.
 * None of it can be attributed to a group, so the stock tree shows it on a
 * line of its own — and `before` is what keeps the opening figure honest:
 * kilos that left earlier are gone, however the collection they came out of
 * was categorised.
 *
 * A dispatch is judged by whether it has lines, not by its source type, so
 * the two kinds can sit in the sheet together without being counted twice.
 */
export function mmrfDispatchTotals({ dispatch, dispatchLines = [], from, to }) {
  let earlier = 0;
  let inPeriod = 0;

  const withLines = new Set(dispatchLines.map((l) => String(l.Dispatch_Code)));

  for (const row of dispatch) {
    if (!live(row) || row.Source_Type !== "MMRF") continue;
    if (withLines.has(String(row.Dispatch_Code))) continue;
    const amount = num(row.Total_Quantity_Kg);
    if (before(row.Dispatch_Date, from)) earlier += amount;
    else if (within(row.Dispatch_Date, from, to)) inPeriod += amount;
  }

  return { before: earlier, dispatched: inPeriod };
}

/** MMRF stock is a total per centre, with no categories (section 13.2). */
export function mmrfStock({ inwardMmrf, dispatch, from, to }) {
  const rows = new Map();

  const touch = (code) => {
    if (!rows.has(code)) {
      rows.set(code, { code, opening: 0, collected: 0, dispatched: 0 });
    }
    return rows.get(code);
  };

  for (const row of inwardMmrf) {
    if (!live(row) || !row.MMRF_Code) continue;
    const entry = touch(row.MMRF_Code);
    const kg = num(row.Waste_Collected_Kg);
    if (before(row.Collection_Date, from)) entry.opening += kg;
    if (within(row.Collection_Date, from, to)) entry.collected += kg;
  }

  for (const row of dispatch) {
    if (!live(row) || row.Source_Type !== "MMRF" || !row.Source_Ref) continue;
    const entry = touch(row.Source_Ref);
    const kg = num(row.Total_Quantity_Kg);
    if (before(row.Dispatch_Date, from)) entry.opening -= kg;
    if (within(row.Dispatch_Date, from, to)) entry.dispatched += kg;
  }

  return [...rows.values()].map((r) => ({ ...r, closing: r.opening + r.collected - r.dispatched }));
}

/**
 * Stock available to dispatch on a date (section 5.1):
 * categorised inward up to and including the dispatch date, minus all
 * dispatches up to and including it. Returns { categoryId: kg }.
 *
 * The cut-off used to be the day before, which held back anything collected
 * and categorised on the dispatch date itself. In practice a collection is
 * weighed, categorised and sent on to the vendor the same day, and waiting a
 * day to record that is not how the work runs — so what has been categorised
 * is what can go out, whether it came in today or last month.
 *
 * Dispatches still count up to and including the date, so nothing can be sent
 * out twice.
 */
export function availableOn({ sourceType, dispatchDate, entryCategories, dispatch, dispatchLines }) {
  const available = {};

  for (const line of entryCategories) {
    if (line.Source_Type !== sourceType) continue;
    if (!onOrBefore(line.Collection_Date, dispatchDate)) continue;
    available[line.Category_Id] = (available[line.Category_Id] || 0) + num(line.Quantity_Kg);
  }

  const dates = new Map(
    dispatch
      .filter((d) => live(d) && d.Source_Type === sourceType)
      .map((d) => [d.Dispatch_Code, d.Dispatch_Date])
  );

  for (const line of dispatchLines) {
    const when = dates.get(line.Dispatch_Code);
    if (!when || !onOrBefore(when, dispatchDate)) continue;
    available[line.Category_Id] = (available[line.Category_Id] || 0) - num(line.Quantity_Kg);
  }

  for (const key of Object.keys(available)) {
    available[key] = Number(available[key].toFixed(2));
    if (available[key] <= 0) delete available[key];
  }

  return available;
}

/**
 * MMRF total available to dispatch on a date, per centre.
 *
 * Counts collection up to and including the dispatch date, for the same
 * reason as availableOn above: a centre's waste can leave the day it was
 * recorded.
 */
export function mmrfAvailableOn({ mmrfCode, dispatchDate, inwardMmrf, dispatch }) {
  let total = 0;
  for (const row of inwardMmrf) {
    if (!live(row) || row.MMRF_Code !== mmrfCode) continue;
    if (onOrBefore(row.Collection_Date, dispatchDate)) total += num(row.Waste_Collected_Kg);
  }
  for (const row of dispatch) {
    if (!live(row) || row.Source_Type !== "MMRF" || row.Source_Ref !== mmrfCode) continue;
    if (onOrBefore(row.Dispatch_Date, dispatchDate)) total -= num(row.Total_Quantity_Kg);
  }

  return Number(Math.max(0, total).toFixed(2));
}
