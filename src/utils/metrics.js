/**
 * Pure functions that turn Google Sheet rows into the dashboard's figures.
 *
 * Every one of these returns null (not 0) when there is nothing to measure, so
 * the screen can show a dash rather than a misleading zero.
 */

import { parseDate } from "./format";
import { inPeriod } from "./period";

export const isActive = (row) =>
  String(row.Status || "Active").toLowerCase() === "active";

export const kgOf = (row, column) => {
  const n = Number(row[column]);
  return Number.isFinite(n) ? n : 0;
};

const sum = (rows, column) => rows.reduce((total, r) => total + kgOf(r, column), 0);

/** null when the list is empty, so the UI shows "—" instead of "0". */
const sumOrNull = (rows, column) => (rows.length ? sum(rows, column) : null);

/** Count of active rows, or null when the tab is empty. */
export const countActive = (rows) =>
  rows.length ? rows.filter(isActive).length : null;

/**
 * The register as it stood at the end of a period, by onboarding date.
 *
 * A vendor onboarded this month was not there last month, so counting it
 * under "last month" overstates what the period actually had. Onboarding_Date
 * is the only date that decides this.
 *
 * Created_On used to stand in where a register carries no onboarding date,
 * and that was wrong twice over: it is the day the row was typed into the
 * Sheet, not the day the vehicle or centre came into service, and the
 * registers that have no onboarding column — MMRFs, vehicles, drivers — were
 * therefore emptied for every period before the data was entered. A register
 * recorded today would read "—" for last month while BWGs, which do carry an
 * onboarding date, read normally. A row with no onboarding date is counted
 * throughout instead.
 */
export function existingBy(rows, range) {
  if (!range?.to) return rows;

  return (rows || []).filter((row) => {
    const onboarded = parseDate(row.Onboarding_Date);
    return !onboarded || onboarded <= range.to;
  });
}

/**
 * Rows in one area. Rows with no Area column at all are kept: Vendors,
 * Vehicles and Drivers are not held against an area, so filtering by one
 * must not silently empty those registers.
 */
export const inArea = (rows, area) =>
  !area ? rows : rows.filter((r) => !r.Area || r.Area === area);

export const countBy = (rows, column) => {
  const out = {};
  for (const row of rows.filter(isActive)) {
    const key = row[column] || "Unspecified";
    out[key] = (out[key] || 0) + 1;
  }
  return out;
};

/* -------------------------------------------------------- collected waste */

/**
 * Each inward tab keeps its total in a differently named column, and names its
 * own key column differently again — `id` is what Entry_Categories points at
 * through Entry_Ref_Id.
 */
export const INWARD_SOURCES = [
  { key: "MMRF", tab: "inwardMmrf", amount: "Waste_Collected_Kg", date: "Collection_Date", id: "Entry_Id" },
  { key: "RRR", tab: "inwardRrr", amount: "Total_Waste_Collected_Kg", date: "Collection_Date", id: "Entry_Id" },
  { key: "BWG", tab: "inwardBwg", amount: "Waste_Collected_Kg", date: "Collection_Date", id: "Entry_Id" },
  { key: "SPECIAL", tab: "inwardSpecial", amount: "Total_Waste_Collected_Kg", date: "Collection_Date", id: "Entry_Code" },
];

const SOURCE_KEYS = INWARD_SOURCES.map((s) => s.key);

/** Every source null, so an untouched key renders as "—" rather than 0. */
const emptyBySource = () => Object.fromEntries(SOURCE_KEYS.map((k) => [k, null]));

/**
 * Rows of one inward tab that fall inside the period and pass the filters.
 *
 * `sourceType` selects one inward tab: the others contribute nothing rather
 * than being filtered row by row, since a tab *is* its source type.
 */
export function filterInward(rows, source, { range, area, sourceType } = {}) {
  if (sourceType && source.key !== sourceType) return [];

  return rows.filter((r) => {
    if (!isActive(r)) return false;
    if (range && !inPeriod(r[source.date], range)) return false;
    if (area && r.Area && r.Area !== area) return false;
    return true;
  });
}

/**
 * The categorised lines that fall in scope.
 *
 * Waste_Stream is recorded only on Entry_Categories, so a stream filter can be
 * answered from nowhere else. That tab carries no Area and no Status of its
 * own, so each line is matched back to the inward entry it came from, by
 * Entry_Ref_Id, and inherits that entry's period, area and active state.
 *
 * Waste with no categorised line has no stream, so it correctly drops out of
 * every figure once a stream is chosen.
 */
export function categorisedInScope(sheets, { range, area, sourceType, stream } = {}) {
  const refs = new Set();
  for (const source of INWARD_SOURCES) {
    for (const row of filterInward(sheets[source.tab] || [], source, { range, area, sourceType })) {
      refs.add(`${source.key}:${row[source.id]}`);
    }
  }

  return (sheets.entryCategories || []).filter((line) => {
    if (stream && line.Waste_Stream !== stream) return false;
    return refs.has(`${line.Source_Type}:${line.Entry_Ref_Id}`);
  });
}

/** { MMRF: kg, RRR: kg, BWG: kg, SPECIAL: kg } — null when a tab is empty. */
export function collectedBySource(sheets, filters = {}) {
  const out = emptyBySource();

  // A stream filter has to be answered from the categorised lines, which
  // carry the only record of which stream the waste belongs to.
  if (filters.stream) {
    for (const line of categorisedInScope(sheets, filters)) {
      const key = line.Source_Type;
      if (!(key in out)) continue;
      out[key] = (out[key] || 0) + kgOf(line, "Quantity_Kg");
    }
    return out;
  }

  for (const source of INWARD_SOURCES) {
    const rows = filterInward(sheets[source.tab] || [], source, filters);
    out[source.key] = rows.length ? sum(rows, source.amount) : null;
  }
  return out;
}

export function totalCollected(bySource) {
  const values = Object.values(bySource).filter((v) => v !== null);
  return values.length ? values.reduce((a, b) => a + b, 0) : null;
}

/** Donut data; drops sources with nothing collected. */
export function sourceMix(bySource) {
  const labels = {
    BWG: "BWGs",
    MMRF: "MMRF / RRR Centres",
    RRR: "RRR on Wheels",
    SPECIAL: "Special collection",
  };
  return Object.entries(bySource)
    .filter(([, value]) => value)
    .map(([key, value]) => ({ key, label: labels[key], value }));
}

/** Daily line chart: one point per date that has any collection. */
export function collectionTrend(sheets, filters = {}) {
  const byDate = new Map();

  const add = (dateValue, sourceKey, kg) => {
    const d = parseDate(dateValue);
    if (!d || !SOURCE_KEYS.includes(sourceKey)) return;
    const key = d.toISOString().slice(0, 10);
    if (!byDate.has(key)) byDate.set(key, { date: key, BWG: 0, MMRF: 0, RRR: 0, SPECIAL: 0 });
    byDate.get(key)[sourceKey] += kg;
  };

  if (filters.stream) {
    // Only categorised lines know their stream, so plot those instead.
    for (const line of categorisedInScope(sheets, filters)) {
      add(line.Collection_Date, line.Source_Type, kgOf(line, "Quantity_Kg"));
    }
  } else {
    for (const source of INWARD_SOURCES) {
      for (const row of filterInward(sheets[source.tab] || [], source, filters)) {
        add(row[source.date], source.key, kgOf(row, source.amount));
      }
    }
  }

  return [...byDate.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((point) => ({
      ...point,
      label: `${point.date.slice(8, 10)} ${
        ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
          [Number(point.date.slice(5, 7)) - 1]
      }`,
    }));
}

/* ------------------------------------------------------------ categorised */

/**
 * Stacked column of waste streams by month, from the categorised entries.
 *
 * Takes the whole sheet set rather than one tab because area and source type
 * live on the inward entry, not on the categorised line.
 */
export function streamsByMonth(sheets, filters = {}) {
  const byMonth = new Map();

  for (const row of categorisedInScope(sheets, filters)) {
    const d = parseDate(row.Collection_Date);
    if (!d) continue;

    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    if (!byMonth.has(key)) {
      byMonth.set(key, {
        key,
        label: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()],
        Wet: 0, Dry: 0, Sanitary: 0, "Special Care": 0, Others: 0,
      });
    }
    const bucket = byMonth.get(key);
    const stream = row.Waste_Stream;
    if (stream in bucket) bucket[stream] += kgOf(row, "Quantity_Kg");
  }

  return [...byMonth.values()].sort((a, b) => a.key.localeCompare(b.key));
}

/* ------------------------------------------------------------------ BWGs */

/**
 * Top 10 BWGs by kg collected, named from the BWGs tab.
 *
 * Takes the whole sheet set so a stream filter can be read off the
 * categorised lines and traced back to the BWG that produced the waste.
 */
export function topBwgs(sheets, filters = {}, limit = 10) {
  const inwardBwg = sheets.inwardBwg || [];
  const names = Object.fromEntries((sheets.bwgs || []).map((b) => [b.BWG_Code, b.BWG_Name]));
  const totals = new Map();

  const source = INWARD_SOURCES.find((s) => s.key === "BWG");
  const addTo = (code, kg) => {
    if (!code) return;
    totals.set(code, (totals.get(code) || 0) + kg);
  };

  if (filters.stream) {
    // Entry_Categories names the entry, not the BWG, so map entry → BWG first.
    const bwgOfEntry = new Map(
      filterInward(inwardBwg, source, filters).map((r) => [String(r[source.id]), r.BWG_Code])
    );
    for (const line of categorisedInScope(sheets, filters)) {
      if (line.Source_Type !== "BWG") continue;
      addTo(bwgOfEntry.get(String(line.Entry_Ref_Id)), kgOf(line, "Quantity_Kg"));
    }
  } else {
    for (const row of filterInward(inwardBwg, source, filters)) {
      addTo(row.BWG_Code, kgOf(row, "Waste_Collected_Kg"));
    }
  }

  return [...totals.entries()]
    .filter(([, value]) => value > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([code, value]) => ({ label: names[code] || code, value }));
}

/** Kg collected from BWGs in each area. */
export function bwgByArea(inwardBwg, filters) {
  const source = INWARD_SOURCES.find((s) => s.key === "BWG");
  const rows = filterInward(inwardBwg, { ...source }, { ...filters, area: "" });
  if (!rows.length) return null;

  const out = {};
  for (const row of rows) {
    const area = row.Area || "Unspecified";
    out[area] = (out[area] || 0) + kgOf(row, "Waste_Collected_Kg");
  }
  return out;
}

/* -------------------------------------------------------------- dispatch */

/**
 * Dispatched kg, split by purpose.
 *
 * Takes the whole sheet set because a stream filter has to be answered from
 * Dispatch_Lines, which is where Waste_Stream is recorded; the purpose stays
 * on the parent Dispatch row.
 */
export function filterDispatch(dispatch, { range, area, sourceType } = {}) {
  return (dispatch || []).filter((r) => {
    if (!isActive(r)) return false;
    if (range && !inPeriod(r.Dispatch_Date, range)) return false;
    if (area && r.Area && r.Area !== area) return false;
    if (sourceType && r.Source_Type && r.Source_Type !== sourceType) return false;
    return true;
  });
}

/**
 * Dispatched kg per source type, under the same filters as collection, so the
 * two can be subtracted from one another to give stock.
 */
function dispatchedBySource(sheets, filters = {}) {
  const rows = filterDispatch(sheets.dispatch, filters);
  const out = {};

  if (filters.stream) {
    // A Dispatch row's total spans every stream, so a per-stream figure has
    // to be added up from its lines instead.
    const sourceOf = new Map(rows.map((r) => [String(r.Dispatch_Code), r.Source_Type]));
    for (const line of sheets.dispatchLines || []) {
      if (line.Waste_Stream !== filters.stream) continue;
      const key = sourceOf.get(String(line.Dispatch_Code));
      if (!key) continue;
      out[key] = (out[key] || 0) + kgOf(line, "Quantity_Kg");
    }
    return out;
  }

  for (const row of rows) {
    const key = row.Source_Type || "Unspecified";
    out[key] = (out[key] || 0) + kgOf(row, "Total_Quantity_Kg");
  }
  return out;
}

export function dispatchTotals(sheets, { range, area, sourceType, stream } = {}) {
  const rows = filterDispatch(sheets.dispatch, { range, area, sourceType });

  if (!rows.length) return { total: null, byPurpose: {}, diverted: null };

  const byPurpose = {};
  const addTo = (purpose, kg) => {
    const key = purpose || "Unspecified";
    byPurpose[key] = (byPurpose[key] || 0) + kg;
  };

  let total = 0;

  if (stream) {
    const purposeOf = new Map(rows.map((r) => [String(r.Dispatch_Code), r.Purpose]));
    for (const line of sheets.dispatchLines || []) {
      if (line.Waste_Stream !== stream) continue;
      const code = String(line.Dispatch_Code);
      if (!purposeOf.has(code)) continue;
      const kg = kgOf(line, "Quantity_Kg");
      addTo(purposeOf.get(code), kg);
      total += kg;
    }
    if (!total) return { total: null, byPurpose: {}, diverted: null };
  } else {
    for (const row of rows) addTo(row.Purpose, kgOf(row, "Total_Quantity_Kg"));
    total = sum(rows, "Total_Quantity_Kg");
  }

  const diverted = total - (byPurpose.Disposal || 0);
  return { total, byPurpose, diverted };
}

/** Kg dispatched for anything other than Disposal, over kg collected. */
export function diversionRate(diverted, collected) {
  if (!collected || diverted === null) return null;
  return (diverted / collected) * 100;
}

/* ---------------------------------------------------------- certificates */

/**
 * Certificate-required kg dispatched, minus kg certified (section 6.2).
 * MMRF dispatches are excluded — they are not tracked for certificates.
 */
/**
 * Certificate-required waste sent out in the period that has not come back
 * certified.
 *
 * Both sides are measured over the same period — what was dispatched in it,
 * against the certificates dated in it. Measuring one against all time made
 * the figure the same whichever period was chosen, which is the one thing a
 * dashboard card must not do.
 */
export function certificatesPending(dispatchLines, dispatch, vendorCertificates, scope = {}) {
  const tracked = new Set(
    filterDispatch(dispatch, scope)
      .filter((d) => d.Source_Type !== "MMRF")
      .map((d) => d.Dispatch_Code)
  );

  const required = dispatchLines.filter(
    (l) => l.Certificate_Requirement === "Required" && tracked.has(l.Dispatch_Code)
  );
  const certificates = (vendorCertificates || []).filter(
    (c) => isActive(c) && (!scope.range || inPeriod(c.Certificate_Date, scope.range))
  );

  // Nothing went out and nothing came back: the period has no figure to show,
  // which is a dash rather than a zero.
  if (!required.length && !certificates.length) return null;

  return Math.max(
    0,
    sum(required, "Quantity_Kg") - sum(certificates, "Quantity_Certified_Kg")
  );
}

/* --------------------------------------------------------------- stock */

/**
 * Closing stock: everything collected up to a date, minus everything
 * dispatched up to that date. Per source type, never shown below zero.
 *
 * Stock is a running balance rather than a flow, so it is not measured over
 * the chosen window — a month's collection minus that same month's dispatch
 * would ignore whatever was already on the floor when the month began.
 * `asAt` (built by the caller) therefore runs from the beginning of the
 * records to the *end* of the chosen period, which makes the figure "what was
 * standing on the floor on that date". Choosing this month still gives today's
 * stock; choosing a month before any collection correctly gives nothing.
 *
 * Area, source type and stream narrow which piles are counted, and apply to
 * collection and dispatch alike so the subtraction stays like-for-like.
 */
export function currentStock(sheets, filters = {}) {
  const collected = collectedBySource(sheets, filters);
  const sent = dispatchedBySource(sheets, filters);

  const out = {};
  let any = false;
  for (const [key, value] of Object.entries(collected)) {
    if (value === null && !sent[key]) { out[key] = null; continue; }
    any = true;
    out[key] = Math.max(0, (value || 0) - (sent[key] || 0));
  }
  return { bySource: out, total: any ? Object.values(out).reduce((a, b) => a + (b || 0), 0) : null };
}
