import { INWARD_MMRF, INWARD_RRR, INWARD_SPECIAL } from "../../config/driveSchema";
import { active } from "../../hooks/useSheets";

/**
 * What MMRF, RRR on Wheels and Special collection differ by on their
 * categorisation tab (section 12.4).
 *
 * The tab itself is one component, GroupCategorisationTab. Each source only
 * has to say which tab its totals live on, how one entry is identified and
 * labelled, and which columns are worth showing beside the date and the total.
 *
 * `refId` is the value written into Entry_Categories.Entry_Ref_Id, so it must
 * be the same id the entry is known by everywhere else: the Entry_Id for RRR,
 * the Entry_Code for Special collection, and for MMRF the Batch_Id, because an
 * MMRF entry is a whole area's centres recorded together on one date and the
 * total that gets categorised is the batch's, not any one centre's.
 *
 * `editTab` and `quantityField` say where that total is actually stored, so
 * the tab's Edit can correct the weight as well as the break-up. `batch` marks
 * MMRF, whose total is a sum of rows rather than one cell — the rows it is
 * made of travel with the entry for that reason.
 */

/** One row per area and date, the way the MMRF entry tab groups them. */
function mmrfBatches(rows) {
  const byBatch = new Map();

  for (const row of active(rows)) {
    const key = row.Batch_Id || `${row.Area}-${row.Collection_Date}`;
    if (!byBatch.has(key)) {
      byBatch.set(key, {
        refId: key,
        collectionDate: row.Collection_Date,
        Area: row.Area,
        totalKg: 0,
        Centres: 0,
        // The centre rows themselves, so a corrected total can be shared back
        // over them: the batch has no total of its own to write to.
        rows: [],
      });
    }
    const batch = byBatch.get(key);
    batch.totalKg += Number(row.Waste_Collected_Kg) || 0;
    batch.Centres += 1;
    batch.rows.push(row);
  }

  return [...byBatch.values()].map((b) => ({ ...b, label: b.Area }));
}

export const MMRF_SOURCE = {
  type: "MMRF",
  sheet: "inwardMmrf",
  noun: "MMRF",
  exportName: "MMRF_Categorisation",
  title: "Categorise an MMRF Collection",
  subtitle: "Break a day of MMRF collection into waste categories",
  editTab: INWARD_MMRF,
  quantityField: "Waste_Collected_Kg",
  batch: true,
  rowNoun: "centre",
  rowCodeField: "MMRF_Code",
  entriesOf: (data) => mmrfBatches(data.inwardMmrf),
  columns: [
    { key: "Area", header: "Area" },
    { key: "Centres", header: "Centres", align: "right" },
  ],
};

export const RRR_SOURCE = {
  type: "RRR",
  sheet: "inwardRrr",
  noun: "RRR on Wheels",
  exportName: "RRR_Categorisation",
  title: "Categorise an RRR on Wheels Collection",
  subtitle: "Break a vehicle's day of collection into waste categories",
  editTab: INWARD_RRR,
  quantityField: "Total_Waste_Collected_Kg",
  entriesOf: (data) =>
    active(data.inwardRrr).map((r) => ({
      // The entry as it stands in the sheet, so its total can be corrected
      // from the categorisation tab as well as from its own.
      row: r,
      refId: r.Entry_Id,
      collectionDate: r.Collection_Date,
      totalKg: Number(r.Total_Waste_Collected_Kg) || 0,
      label: r.Entry_Id,
      Entry_Id: r.Entry_Id,
      Vehicle_Code: r.Vehicle_Code,
      Driver_Code: r.Driver_Code,
      Area: r.Area,
    })),
  columns: [
    { key: "Entry_Id", header: "Entry" },
    { key: "Vehicle_Code", header: "Vehicle" },
    { key: "Driver_Code", header: "Driver" },
    { key: "Area", header: "Area" },
  ],
};

export const SPECIAL_SOURCE = {
  type: "SPECIAL",
  sheet: "inwardSpecial",
  noun: "special collection",
  exportName: "Special_Categorisation",
  title: "Categorise a Special Collection",
  subtitle: "Break a special collection or drive into waste categories",
  editTab: INWARD_SPECIAL,
  quantityField: "Total_Waste_Collected_Kg",
  entriesOf: (data) =>
    active(data.inwardSpecial).map((r) => ({
      row: r,
      refId: r.Entry_Code,
      collectionDate: r.Collection_Date,
      totalKg: Number(r.Total_Waste_Collected_Kg) || 0,
      label: r.Entry_Code,
      Entry_Code: r.Entry_Code,
      Location: r.Location,
      Area: r.Area,
    })),
  columns: [
    { key: "Entry_Code", header: "Entry" },
    { key: "Location", header: "Location" },
    { key: "Area", header: "Area" },
  ],
};
