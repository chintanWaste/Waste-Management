/**
 * The dashboard, as tables — what the summary PDF and its Excel twin print.
 *
 * The screen says the same things in tiles and charts, which neither format
 * can carry; this turns the figures already computed for the screen into
 * plain rows, so nothing is recomputed and the PDF can never disagree with
 * what was on screen when it was asked for.
 */

import { date, kg, num, pct } from "../../utils/format";

const STREAMS = ["Wet", "Dry", "Sanitary", "Special Care", "Others"];

const SOURCE_LABEL = {
  BWG: "BWGs",
  MMRF: "MMRF / RRR Centres",
  RRR: "RRR on Wheels",
  SPECIAL: "Special collection",
};

/** A figure that has no value yet prints as a dash, as the tiles do. */
const value = (raw, format) =>
  raw === null || raw === undefined ? "—" : format(raw);

/** { MCD: 4, NDMC: 2 } -> "MCD 4, NDMC 2" */
const split = (map, format = (v) => num(v, 0)) => {
  const entries = Object.entries(map || {}).filter(([, v]) => v);
  if (!entries.length) return "";
  return entries.map(([k, v]) => `${k} ${format(v)}`).join(", ");
};

/** The filters that produced the figures, for the PDF's title block. */
export function summaryMeta({ range, filters }) {
  const lines = [`Period: ${date(range.from)} to ${date(range.to)}`];
  if (filters.area) lines.push(`Area: ${filters.area}`);
  if (filters.source) lines.push(`Source type: ${filters.source}`);
  if (filters.stream) lines.push(`Waste stream: ${filters.stream}`);
  return lines;
}

/** The headline tiles of section 6.2, as Figure / Value / Breakdown rows. */
export function summaryFigures(s) {
  return [
    ["Total BWGs", value(s.bwgs.total, (v) => num(v, 0)), split(s.bwgs.byArea)],
    ["Total Vendors", value(s.vendors.total, (v) => num(v, 0)), split(s.vendors.byType)],
    ["MMRF / RRR Centres", value(s.mmrfs.total, (v) => num(v, 0)), split(s.mmrfs.byArea)],
    [
      "RRR on Wheels",
      value(s.fleet.vehicles, (v) => `${num(v, 0)} vehicles`),
      s.fleet.drivers ? `Drivers ${num(s.fleet.drivers, 0)}` : "",
    ],
    ["Waste Collected", value(s.collected, kg), split(s.collectedBySource, kg)],
    ["Waste Dispatched", value(s.dispatched, kg), split(s.dispatchByPurpose, kg)],
    ["Current Stock", value(s.stock, kg), split(s.stockBySource, kg)],
    ["Landfill Diversion", value(s.diversion, pct), ""],
    ["Certificates Pending", value(s.certificatesPending, kg), ""],
  ];
}

/**
 * Every table the summary carries, in the order they are printed.
 *
 * A section with no rows is left out by the caller — an empty table says
 * nothing a reader could use, and the PDF reads better without the heading.
 */
export function summarySections({ summary, charts, alerts }) {
  const sections = [];

  const bySource = Object.entries(summary.collectedBySource || {})
    .filter(([, v]) => v)
    .map(([key, v]) => [SOURCE_LABEL[key] || key, kg(v)]);
  if (bySource.length) {
    sections.push({ name: "Collection by Source", header: ["Source", "Collected"], body: bySource });
  }

  const byArea = Object.entries(summary.bwgByArea || {})
    .filter(([, v]) => v)
    .map(([area, v]) => [area, kg(v)]);
  if (byArea.length) {
    sections.push({ name: "BWG Collection by Area", header: ["Area", "Collected"], body: byArea });
  }

  const byPurpose = Object.entries(summary.dispatchByPurpose || {})
    .filter(([, v]) => v)
    .map(([purpose, v]) => [purpose, kg(v)]);
  if (byPurpose.length) {
    sections.push({ name: "Dispatch by Purpose", header: ["Purpose", "Dispatched"], body: byPurpose });
  }

  const streams = (charts.streams || []).map((row) => [
    row.label,
    ...STREAMS.map((stream) => kg(row[stream] || 0)),
  ]);
  if (streams.length) {
    sections.push({ name: "Waste Streams by Month", header: ["Month", ...STREAMS], body: streams });
  }

  const trend = (charts.trend || []).map((row) => [
    date(row.date),
    kg(row.BWG || 0), kg(row.MMRF || 0), kg(row.RRR || 0), kg(row.SPECIAL || 0),
    kg((row.BWG || 0) + (row.MMRF || 0) + (row.RRR || 0) + (row.SPECIAL || 0)),
  ]);
  if (trend.length) {
    sections.push({
      name: "Collection by Day",
      header: ["Date", "BWG", "MMRF", "RRR", "Special", "Total"],
      body: trend,
    });
  }

  const top = (charts.topBwgs || []).map((row, i) => [String(i + 1), row.label, kg(row.value)]);
  if (top.length) {
    sections.push({ name: "Top BWGs by Collection", header: ["#", "BWG", "Collected"], body: top });
  }

  const open = (alerts || []).map((a) => [
    (a.severity || "info").replace(/^\w/, (c) => c.toUpperCase()),
    a.title || "",
    a.message || "",
    a.raisedOn ? date(a.raisedOn) : "",
  ]);
  if (open.length) {
    sections.push({
      name: "Open Alerts",
      header: ["Severity", "Alert", "Detail", "Raised on"],
      body: open,
    });
  }

  return sections;
}
