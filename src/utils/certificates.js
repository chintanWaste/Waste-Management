/**
 * Certificate calculations (specification section 15).
 *
 * Every source counts. Sections 14.2 and 15.1 kept MMRF out, and the reason
 * was sound while it lasted: a centre's total was all an MMRF dispatch
 * amounted to, and there was no material group on it to certify. MMRF is a
 * pooled, categorised source now, and its lines carry a material group and a
 * certificate requirement exactly like the others — so waste that needs a
 * certificate is chased for one whichever gate it came in at, which is what
 * the certificate is for.
 *
 * Within that, only categories whose master row says "Required" count towards
 * a material group's certificate.
 */

import { parseDate } from "./format";

/** The sources whose dispatches a vendor certificate covers, in tab order. */
export const CERTIFIED_SOURCES = ["MMRF", "RRR", "BWG", "SPECIAL"];

const CATEGORISED = new Set(CERTIFIED_SOURCES);

const num = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

const live = (row) => String(row.Status || "Active").toLowerCase() !== "deleted";

const inRange = (value, from, to) => {
  const d = parseDate(value);
  if (!d) return false;
  if (from && d < parseDate(from)) return false;
  if (to && d > parseDate(to)) return false;
  return true;
};

/**
 * What has been dispatched to one vendor, split by material group and source.
 *
 * Every figure on this screen except the MMRF one counts certificate-required
 * waste only. It used to count all of it, which put a total on the screen that
 * the table below could not account for: 60 kg "dispatched for certification"
 * over a table showing 10 kg, with nothing to say where the other 50 went. A
 * category the master marks "Not Required" is not waiting on anybody, so it is
 * not what this page is counting.
 *
 * The per-source figures therefore add up to trackedTotal exactly, which is
 * the arithmetic someone reading the cards will do.
 *
 * Returns {
 *   byGroup: { Plastic: { dispatched, required } },
 *   bySource: { MMRF: kg, RRR: kg, BWG: kg, SPECIAL: kg },
 *   trackedTotal
 * }
 */
export function vendorDispatched({ vendorCode, dispatch, dispatchLines, from, to }) {
  const tracked = new Map();

  for (const row of dispatch) {
    if (!live(row) || row.Vendor_Code !== vendorCode) continue;
    if (from || to) {
      if (!inRange(row.Dispatch_Date, from, to)) continue;
    }
    if (CATEGORISED.has(row.Source_Type)) tracked.set(row.Dispatch_Code, row);
  }

  const byGroup = {};
  const bySource = {};
  let trackedTotal = 0;

  for (const source of CATEGORISED) bySource[source] = 0;

  for (const line of dispatchLines) {
    const row = tracked.get(line.Dispatch_Code);
    if (!row) continue;

    const kg = num(line.Quantity_Kg);
    const group = line.Material_Group || "Unspecified";

    if (!byGroup[group]) byGroup[group] = { dispatched: 0, required: 0 };
    byGroup[group].dispatched += kg;

    // Only certificate-required categories count towards the certificate,
    // and so only those are counted anywhere on this screen.
    if (line.Certificate_Requirement !== "Required") continue;

    byGroup[group].required += kg;
    trackedTotal += kg;
    bySource[row.Source_Type] = (bySource[row.Source_Type] || 0) + kg;
  }

  return { byGroup, bySource, trackedTotal };
}

/** Kg certified by a vendor, per material group. */
export function vendorCertified({ vendorCode, certificates }) {
  const byGroup = {};
  for (const row of certificates) {
    if (!live(row) || row.Vendor_Code !== vendorCode) continue;
    const group = row.Material_Group || "Unspecified";
    byGroup[group] = (byGroup[group] || 0) + num(row.Quantity_Certified_Kg);
  }
  return byGroup;
}

/**
 * The two answers, worded as the waste category master words them, and what a
 * group with no answer recorded against it counts as.
 */
export const REQUIRED = "Required";
export const NOT_REQUIRED = "Not Required";

/** Read tolerantly: a Settings row can also be edited by hand in the Sheet. */
const isNotRequired = (value) =>
  String(value || "").trim().toLowerCase() === NOT_REQUIRED.toLowerCase();

/**
 * The Settings key one vendor's answer for one material group is kept under.
 *
 * The answers live in the Settings tab — a key/value tab that is in every
 * Sheet already — so no tab has to be added to the spreadsheet before the
 * question can be answered. The key carries the vendor and the group, so one
 * row is one answer and two people answering different groups never overwrite
 * each other.
 */
export const requirementKey = (vendorCode, materialGroup) =>
  `certificateRequirement:${vendorCode}:${materialGroup}`;

/** The answers held in the Settings tab, in the shape the screens read. */
export function requirementsFromSettings(settings = []) {
  const out = [];
  for (const row of settings) {
    const key = String(row.Setting_Key || "").trim();
    if (!key.startsWith("certificateRequirement:")) continue;

    const rest = key.slice("certificateRequirement:".length);
    const split = rest.indexOf(":");
    if (split < 1) continue;

    // An answer that has been cleared leaves its row behind with nothing in
    // it. That is no answer, and the group goes back to being asked about.
    const value = String(row.Setting_Value || "").trim();
    if (!value) continue;

    out.push({
      Vendor_Code: rest.slice(0, split),
      Material_Group: rest.slice(split + 1),
      Requirement: value,
      Remark: "",
      Status: "Active",
      Updated_By: row.Updated_By || "",
      Updated_On: row.Updated_On || "",
    });
  }
  return out;
}

/**
 * Whether this vendor has to certify a material group at all, by group.
 *
 * The master marks a category as certificate-required in general; this is the
 * answer for one vendor, given on the certificates screen. A group with no
 * live row is Required, which is how every group was treated before the
 * question could be answered.
 */
export function requirementByGroup({ vendorCode, requirements = [] }) {
  const byGroup = {};
  for (const row of requirements) {
    if (!live(row) || row.Vendor_Code !== vendorCode) continue;
    byGroup[row.Material_Group] = {
      requirement: isNotRequired(row.Requirement) ? NOT_REQUIRED : REQUIRED,
      remark: row.Remark || "",
      decidedBy: row.Updated_By || row.Created_By || "",
      decidedOn: row.Updated_On || row.Created_On || "",
      id: row.Requirement_Id,
    };
  }
  return byGroup;
}

/**
 * The material-group table of section 15.1 — only groups that contain at least
 * one certificate-required category, counting only those categories.
 *
 * A group answered "Not required" for this vendor keeps its dispatched figure,
 * so the waste is still visible, but nothing is pending: there is no
 * certificate to chase and none can be added against it.
 */
export function certificateRows({
  vendorCode, dispatch, dispatchLines, certificates, certificateGroups,
  requirements = [], from, to,
}) {
  const answered = requirementByGroup({ vendorCode, requirements });
  const { byGroup } = vendorDispatched({ vendorCode, dispatch, dispatchLines, from, to });
  const certified = vendorCertified({ vendorCode, certificates });

  const groups = new Set([
    ...Object.keys(byGroup).filter((g) => byGroup[g].required > 0),
    ...Object.keys(certified),
  ]);

  return [...groups]
    .filter((group) => !certificateGroups?.length || certificateGroups.includes(group))
    .map((group) => {
      const dispatched = Number((byGroup[group]?.required || 0).toFixed(2));
      const done = Number((certified[group] || 0).toFixed(2));
      const answer = answered[group] || null;
      const required = answer?.requirement !== NOT_REQUIRED;
      // Unanswered counts as Required, but is not the same as having been
      // asked: the screen asks for an answer once and then states it.
      return {
        group,
        dispatched,
        certified: done,
        pending: required ? Number(Math.max(0, dispatched - done).toFixed(2)) : 0,
        requirement: required ? REQUIRED : NOT_REQUIRED,
        required,
        answered: Boolean(answer),
        remark: answer?.remark || "",
        decidedBy: answer?.decidedBy || "",
        decidedOn: answer?.decidedOn || "",
      };
    })
    .sort((a, b) => b.pending - a.pending || a.group.localeCompare(b.group));
}

/** Quantity of one vendor certificate already used by diversion certificates. */
export function certificateUsage(certificateId, diversionCertificates) {
  return diversionCertificates
    .filter(
      (d) =>
        d.Vendor_Certificate_Id === certificateId &&
        String(d.Status || "Active").toLowerCase() !== "cancelled"
    )
    .reduce((sum, d) => sum + num(d.Quantity_Kg), 0);
}

/** Certificates with their used and remaining quantities worked out. */
export function certificatesWithRemaining(certificates, diversionCertificates) {
  return certificates.filter(live).map((row) => {
    const used = Number(certificateUsage(row.Certificate_Id, diversionCertificates).toFixed(2));
    const total = num(row.Quantity_Certified_Kg);
    return {
      ...row,
      used,
      remaining: Number(Math.max(0, total - used).toFixed(2)),
      total,
    };
  });
}

/**
 * Section 15.2 — vendor certificates a BWG's diversion certificate may draw
 * on: the right material group, with quantity left.
 *
 * A certificate from a vendor that BWG waste has actually been dispatched to
 * is the ordinary case, and `fromBwgVendor` marks it; those sort first. One
 * from a vendor with no BWG dispatch is still offered, because a certificate
 * with quantity left is a real document and the dispatch may simply not have
 * been recorded yet — the screen says which it is and warns before issuing
 * rather than hiding the certificate and leaving the person to guess why.
 */
export function eligibleCertificates({
  materialGroup, certificates, diversionCertificates, dispatch = [],
}) {
  const bwgVendors = new Set(
    dispatch
      .filter((d) => live(d) && d.Source_Type === "BWG" && d.Vendor_Code)
      .map((d) => d.Vendor_Code)
  );

  return certificatesWithRemaining(certificates, diversionCertificates)
    .filter((c) => c.Material_Group === materialGroup)
    .filter((c) => c.remaining > 0)
    .map((c) => ({ ...c, fromBwgVendor: bwgVendors.has(c.Vendor_Code) }))
    .sort(
      (a, b) =>
        Number(b.fromBwgVendor) - Number(a.fromBwgVendor) ||
        String(a.Certificate_Date).localeCompare(String(b.Certificate_Date))
    );
}

/** The purpose most used when dispatching BWG waste to a vendor. */
export function suggestedProcessingMethod({ vendorCode, dispatch }) {
  const counts = {};
  for (const row of dispatch) {
    if (!live(row) || row.Source_Type !== "BWG" || row.Vendor_Code !== vendorCode) continue;
    if (!row.Purpose) continue;
    counts[row.Purpose] = (counts[row.Purpose] || 0) + num(row.Total_Quantity_Kg);
  }
  const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : "";
}

/**
 * Section 15.2 — a warning, never a block: has this BWG been issued more
 * diversion certificates in the period than it actually gave us?
 */
export function overIssuedWarning({
  bwgCode, periodFrom, periodTo, quantity, diversionCertificates, inwardBwg,
}) {
  const collected = inwardBwg
    .filter((r) => live(r) && r.BWG_Code === bwgCode && inRange(r.Collection_Date, periodFrom, periodTo))
    .reduce((sum, r) => sum + num(r.Waste_Collected_Kg), 0);

  if (!collected) return "";

  const issued = diversionCertificates
    .filter(
      (d) =>
        d.BWG_Code === bwgCode &&
        String(d.Status || "Active").toLowerCase() !== "cancelled" &&
        inRange(d.Period_From, periodFrom, periodTo)
    )
    .reduce((sum, d) => sum + num(d.Quantity_Kg), 0);

  const total = issued + num(quantity);
  if (total <= collected) return "";

  return (
    `${bwgCode} collected ${collected.toFixed(2)} kg in this period but would have ` +
    `${total.toFixed(2)} kg of diversion certificates. Check the quantity before issuing.`
  );
}

/** Indian financial year label, e.g. "2026-27" — certificate numbers restart each year. */
export function financialYearOf(value) {
  const d = parseDate(value) || new Date();
  const start = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/** CHN/DC/2026-27/0001, restarting each financial year (section 4.3). */
export function nextDiversionNumber({ certificateDate, existing, prefix = "CHN/DC" }) {
  const fy = financialYearOf(certificateDate);
  const head = `${prefix}/${fy}/`;

  let highest = 0;
  for (const row of existing) {
    const number = String(row.Diversion_Certificate_No || "");
    if (!number.startsWith(head)) continue;
    const serial = Number(number.slice(head.length));
    if (Number.isFinite(serial)) highest = Math.max(highest, serial);
  }

  return `${head}${String(highest + 1).padStart(4, "0")}`;
}

/** The BWG column of a characterisation that covers a whole day at once. */
const WHOLE_DAY = "ALL";

/**
 * What one BWG has given us, and what of it has already been certified back —
 * the figures to have in front of you before typing a quantity (section 15.2).
 *
 * Collection is recorded per BWG per day as one weight, and the material
 * groups inside that weight come from BWG characterisation. A characterisation
 * recorded for this BWG can be read as this BWG's; one recorded for "All BWGs"
 * covers the day as a whole and says nothing about which BWG a kilo of paper
 * came from, so it is reported separately rather than divided up — dividing it
 * would be inventing the answer.
 *
 * `firstDate` and `lastDate` are the first and last day this BWG was collected
 * from. They are what a certificate's period covers, which is why the form no
 * longer asks for it: the dates are already in the collection records, and
 * typing them again is a chance to get them wrong.
 */
export function bwgCertificationSummary({
  bwgCode, materialGroup, inwardBwg = [], bwgCharacterisation = [],
  entryCategories = [], diversionCertificates = [],
}) {
  const mine = inwardBwg.filter((r) => live(r) && r.BWG_Code === bwgCode);
  const collected = mine.reduce((sum, r) => sum + num(r.Waste_Collected_Kg), 0);

  const dates = mine
    .map((r) => String(r.Collection_Date || ""))
    .filter(Boolean)
    .sort();

  const own = new Set();
  const shared = new Set();
  for (const row of bwgCharacterisation) {
    if (!live(row)) continue;
    const id = String(row.Characterisation_Id);
    if (row.Vendor_Code === bwgCode) own.add(id);
    else if (row.Vendor_Code === WHOLE_DAY) shared.add(id);
  }

  let group = 0;
  let groupWholeDay = 0;
  for (const line of entryCategories) {
    if (line.Source_Type !== "BWG" || line.Material_Group !== materialGroup) continue;
    const ref = String(line.Entry_Ref_Id);
    if (own.has(ref)) group += num(line.Quantity_Kg);
    else if (shared.has(ref)) groupWholeDay += num(line.Quantity_Kg);
  }

  const issued = diversionCertificates
    .filter(
      (d) =>
        d.BWG_Code === bwgCode &&
        d.Material_Group === materialGroup &&
        String(d.Status || "Active").toLowerCase() !== "cancelled"
    )
    .reduce((sum, d) => sum + num(d.Quantity_Kg), 0);

  const round = (n) => Number(n.toFixed(2));

  return {
    entries: mine.length,
    collected: round(collected),
    firstDate: dates[0] || "",
    lastDate: dates[dates.length - 1] || "",
    group: round(group),
    groupWholeDay: round(groupWholeDay),
    issued: round(issued),
    left: round(Math.max(0, group - issued)),
  };
}
