/**
 * The dashboard's alerts (section 6.4).
 *
 * The Alerts tab holds alerts somebody recorded, and the application never
 * writes to it — so on a live Sheet the panel sat empty however much was
 * overdue. These are worked out from the records themselves, every time the
 * dashboard loads, against the thresholds in Settings: an expired document is
 * an alert because the date has passed, not because a row was written when it
 * passed. Nothing has to be generated in advance, and an alert disappears of
 * its own accord once the thing it is about is dealt with.
 *
 * A derived alert therefore cannot be closed — it is a condition, not a
 * message, and closing it would only hide it until the next reload. Rows from
 * the Alerts tab keep their Close button.
 *
 * Alerts answer "now", so unlike every other figure on the screen they ignore
 * the period: a licence that expired last month is still expired today. The
 * area filter does apply, to the records that carry an area.
 */

import { EXPIRY_STATE, expiryState, vehicleDocuments } from "./expiry";
import { daysBetween, date as fmtDate, parseDate, today, toInputDate } from "./format";
import { isActive, kgOf } from "./metrics";

const SEVERITY = { DANGER: "danger", WARN: "warn", INFO: "info" };

const WHOLE_DAY = "ALL";

/** Expired beats expiring soon, which beats anything merely worth knowing. */
const RANK = { danger: 3, warn: 2, info: 1 };

const kgText = (value) => `${value.toFixed(2)} kg`;

/**
 * One line per document that needs attention: "Insurance expired on
 * 12-03-2026", "PUC expires in 9 days", "Fitness date is missing".
 */
function documentProblems(documents, warnDays) {
  const problems = [];
  let severity = "";

  for (const [label, validTo] of documents) {
    const state = expiryState(validTo, warnDays);

    if (!validTo) {
      problems.push(`${label} date is missing`);
      severity = severity && RANK[severity] > RANK.warn ? severity : SEVERITY.WARN;
      continue;
    }
    if (state === EXPIRY_STATE.EXPIRED) {
      problems.push(`${label} expired on ${fmtDate(validTo)}`);
      severity = SEVERITY.DANGER;
      continue;
    }
    if (state === EXPIRY_STATE.SOON) {
      const days = daysBetween(today(), validTo);
      problems.push(
        `${label} expires ${days === 0 ? "today" : `in ${days} day${days === 1 ? "" : "s"}`}`
      );
      severity = severity === SEVERITY.DANGER ? severity : SEVERITY.WARN;
    }
  }

  return { problems, severity };
}

/** The oldest date among a set, which is when the alert first became true. */
const earliest = (dates) => {
  const parsed = dates.map(parseDate).filter(Boolean).sort((a, b) => a - b);
  return parsed.length ? toInputDate(parsed[0]) : today();
};

/* ------------------------------------------------------------ the rules */

/** Vehicle insurance, PUC, fitness and registration (sections 10.1, 10.3). */
function vehicleAlerts(vehicles, warnDays) {
  const out = [];

  for (const vehicle of vehicles.filter(isActive)) {
    const documents = vehicleDocuments(vehicle);
    const { problems, severity } = documentProblems(documents, warnDays);
    if (!problems.length) continue;

    const name = vehicle.Registration_Number || vehicle.Vehicle_Code;
    out.push({
      id: `vehicle-docs-${vehicle.Vehicle_Code}`,
      severity,
      title:
        severity === SEVERITY.DANGER
          ? `Vehicle documents expired — ${name}`
          : `Vehicle documents due — ${name}`,
      message: `${problems.join(", ")}. The vehicle cannot be used for inward entry until it is renewed.`,
      raisedOn: earliest(documents.map(([, d]) => d)),
    });
  }

  return out;
}

/** A driving licence, by the same rule (section 10.3). */
function driverAlerts(drivers, warnDays) {
  const out = [];

  for (const driver of drivers.filter(isActive)) {
    const documents = [["Licence", driver.Licence_Validity_Date]];
    const { problems, severity } = documentProblems(documents, warnDays);
    if (!problems.length) continue;

    const name = driver.Driver_Name || driver.Driver_Code;
    out.push({
      id: `driver-licence-${driver.Driver_Code}`,
      severity,
      title:
        severity === SEVERITY.DANGER
          ? `Licence expired — ${name}`
          : `Licence due — ${name}`,
      message: `${problems.join(", ")}. The driver cannot be chosen on an inward entry until it is renewed.`,
      raisedOn: driver.Licence_Validity_Date || today(),
    });
  }

  return out;
}

/** Vendor and BWG agreements running out. */
function agreementAlerts({ vendors, bwgs, area, warnDays }) {
  const out = [];

  const check = (rows, { kind, idColumn, nameColumn }) => {
    for (const row of rows.filter(isActive)) {
      if (area && row.Area && row.Area !== area) continue;

      const state = expiryState(row.MoU_End_Date, warnDays);
      if (state !== EXPIRY_STATE.EXPIRED && state !== EXPIRY_STATE.SOON) continue;

      const name = row[nameColumn] || row[idColumn];
      const expired = state === EXPIRY_STATE.EXPIRED;
      out.push({
        id: `mou-${kind}-${row[idColumn]}`,
        severity: expired ? SEVERITY.DANGER : SEVERITY.WARN,
        title: `${kind} MoU ${expired ? "expired" : "ending"} — ${name}`,
        message:
          `The MoU with ${name} ${expired ? "ended" : "ends"} on ` +
          `${fmtDate(row.MoU_End_Date)}. Renew it and update the record.`,
        raisedOn: row.MoU_End_Date,
      });
    }
  };

  check(vendors || [], { kind: "Vendor", idColumn: "Vendor_Code", nameColumn: "Vendor_Name" });
  check(bwgs || [], { kind: "BWG", idColumn: "BWG_Code", nameColumn: "BWG_Name" });

  return out;
}

/**
 * Collection recorded but never broken into categories, past the days
 * allowed for it. Uncategorised waste cannot be dispatched by category, so
 * this is counted as one alert per source type rather than per entry.
 */
function categorisationAlerts({ sheets, area, days }) {
  const categorised = new Set(
    (sheets.entryCategories || []).map((l) => `${l.Source_Type}|${l.Entry_Ref_Id}`)
  );

  const sources = [
    { key: "RRR", label: "RRR on Wheels", tab: "inwardRrr", id: "Entry_Id", amount: "Total_Waste_Collected_Kg" },
    { key: "SPECIAL", label: "Special collection", tab: "inwardSpecial", id: "Entry_Code", amount: "Total_Waste_Collected_Kg" },
  ];

  const out = [];

  for (const source of sources) {
    let count = 0;
    let kilos = 0;
    const dates = [];

    for (const row of sheets[source.tab] || []) {
      if (!isActive(row)) continue;
      if (area && row.Area && row.Area !== area) continue;

      const age = daysBetween(row.Collection_Date, today());
      if (age === null || age < days) continue;
      if (categorised.has(`${source.key}|${row[source.id]}`)) continue;

      count += 1;
      kilos += kgOf(row, source.amount);
      dates.push(row.Collection_Date);
    }

    if (!count) continue;

    out.push({
      id: `categorisation-${source.key}`,
      severity: SEVERITY.WARN,
      title: `${source.label} awaiting categorisation`,
      message:
        `${count} ${count === 1 ? "entry" : "entries"} (${kgText(kilos)}) ` +
        `${count === 1 ? "has" : "have"} been waiting more than ${days} ` +
        `${days === 1 ? "day" : "days"}. Uncategorised waste cannot be dispatched by category.`,
      raisedOn: earliest(dates),
    });
  }

  return out;
}

/**
 * BWG collection that has not been characterised, past the days allowed.
 *
 * A day's collection drops out once its own BWG — or the whole day, when it
 * was characterised as one — has category lines against it, which is the rule
 * stock counts by (`bwgUncategorised`).
 */
function characterisationAlerts({ sheets, area, days }) {
  const withLines = new Set(
    (sheets.entryCategories || [])
      .filter((l) => l.Source_Type === "BWG")
      .map((l) => String(l.Entry_Ref_Id))
  );

  const key = (collectionDate, code) => `${toInputDate(collectionDate)}|${code}`;

  const done = new Set();
  for (const row of sheets.bwgCharacterisation || []) {
    if (!isActive(row) || !parseDate(row.Collection_Date)) continue;
    if (!withLines.has(String(row.Characterisation_Id))) continue;
    done.add(key(row.Collection_Date, row.Vendor_Code));
  }

  let count = 0;
  let kilos = 0;
  const dates = [];

  for (const row of sheets.inwardBwg || []) {
    if (!isActive(row) || !row.BWG_Code || !parseDate(row.Collection_Date)) continue;
    if (area && row.Area && row.Area !== area) continue;

    const age = daysBetween(row.Collection_Date, today());
    if (age === null || age < days) continue;
    if (done.has(key(row.Collection_Date, row.BWG_Code))) continue;
    if (done.has(key(row.Collection_Date, WHOLE_DAY))) continue;

    count += 1;
    kilos += kgOf(row, "Waste_Collected_Kg");
    dates.push(row.Collection_Date);
  }

  if (!count) return [];

  return [{
    id: "characterisation-bwg",
    severity: SEVERITY.WARN,
    title: "BWG collection awaiting characterisation",
    message:
      `${count} ${count === 1 ? "day's collection" : "days of collection"} ` +
      `(${kgText(kilos)}) ${count === 1 ? "has" : "have"} been waiting more than ` +
      `${days} ${days === 1 ? "day" : "days"} to be characterised.`,
    raisedOn: earliest(dates),
  }];
}

/**
 * Waste dispatched for processing that the vendor has still not certified,
 * past the days allowed for it (section 15.1).
 *
 * Counted per vendor, netting every certificate that vendor has sent against
 * everything dispatched to them — a certificate is not matched to the
 * particular dispatch it covers, so the two sides only balance in total.
 * Groups the vendor has been excused from are left out: nothing is pending
 * where no certificate was ever required.
 */
function certificateAlerts({ sheets, vendorNames, excused, area, days }) {
  const overdue = new Map();

  for (const dispatch of sheets.dispatch || []) {
    if (!isActive(dispatch) || dispatch.Source_Type === "MMRF") continue;
    if (area && dispatch.Area && dispatch.Area !== area) continue;
    const age = daysBetween(dispatch.Dispatch_Date, today());
    if (age === null || age < days) continue;
    overdue.set(String(dispatch.Dispatch_Code), dispatch);
  }

  const required = new Map(); // vendor -> kg awaiting a certificate
  const dates = new Map();

  for (const line of sheets.dispatchLines || []) {
    const dispatch = overdue.get(String(line.Dispatch_Code));
    if (!dispatch) continue;
    if (line.Certificate_Requirement !== "Required") continue;

    const vendor = dispatch.Vendor_Code;
    if (!vendor) continue;
    if (excused.has(`${vendor}|${line.Material_Group}`)) continue;

    required.set(vendor, (required.get(vendor) || 0) + kgOf(line, "Quantity_Kg"));
    const oldest = dates.get(vendor);
    const when = dispatch.Dispatch_Date;
    dates.set(vendor, oldest ? earliest([oldest, when]) : when);
  }

  const certified = new Map();
  for (const certificate of sheets.vendorCertificates || []) {
    if (!isActive(certificate)) continue;
    certified.set(
      certificate.Vendor_Code,
      (certified.get(certificate.Vendor_Code) || 0) +
        kgOf(certificate, "Quantity_Certified_Kg")
    );
  }

  const out = [];
  for (const [vendor, kilos] of required) {
    const pending = kilos - (certified.get(vendor) || 0);
    if (pending <= 0.005) continue;

    const name = vendorNames[vendor] || vendor;
    out.push({
      id: `certificates-${vendor}`,
      severity: SEVERITY.WARN,
      title: `Certificates pending — ${vendor}`,
      message:
        `${kgText(pending)} dispatched to ${name} more than ${days} ` +
        `${days === 1 ? "day" : "days"} ago has not been certified. ` +
        "Record the certificate, or mark the material group as not required.",
      raisedOn: dates.get(vendor) || today(),
    });
  }

  return out;
}

/* ------------------------------------------------------------------ all */

/**
 * Every alert the dashboard shows: the rules above, worked out from the
 * records, followed by whatever the Alerts tab holds.
 *
 * `thresholds` are the Settings values the screen already reads; each falls
 * back to the default the Settings page ships with.
 */
export function deriveAlerts({ sheets, thresholds = {}, area = "", excusedGroups = [] }) {
  const {
    documentExpiryWarnDays = 30,
    categorisationPendingDays = 3,
    characterisationPendingDays = 2,
    certificatePendingDays = 30,
  } = thresholds;

  const vendorNames = Object.fromEntries(
    (sheets.vendors || []).map((v) => [v.Vendor_Code, v.Vendor_Name])
  );

  const derived = [
    ...vehicleAlerts(sheets.vehicles || [], documentExpiryWarnDays),
    ...driverAlerts(sheets.drivers || [], documentExpiryWarnDays),
    ...agreementAlerts({
      vendors: sheets.vendors, bwgs: sheets.bwgs, area, warnDays: documentExpiryWarnDays,
    }),
    ...categorisationAlerts({ sheets, area, days: categorisationPendingDays }),
    ...characterisationAlerts({ sheets, area, days: characterisationPendingDays }),
    ...certificateAlerts({
      sheets, vendorNames, excused: new Set(excusedGroups), area,
      days: certificatePendingDays,
    }),
  ].map((alert) => ({ ...alert, derived: true }));

  const recorded = (sheets.alerts || [])
    .filter((a) => String(a.Status || "Open").toLowerCase() !== "closed")
    .filter((a) => !area || !a.Area || a.Area === area)
    .map((a) => ({
      id: a.Alert_Id,
      severity: (a.Severity || "info").toLowerCase(),
      title: a.Title || a.Alert_Type,
      message: a.Message,
      raisedOn: a.Raised_On,
      derived: false,
    }));

  // Worst first, and within a severity the one that has been true longest.
  return [...derived, ...recorded].sort(
    (a, b) =>
      (RANK[b.severity] || 0) - (RANK[a.severity] || 0) ||
      String(a.raisedOn).localeCompare(String(b.raisedOn))
  );
}
