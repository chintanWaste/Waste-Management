/**
 * Inward entry (specification section 12).
 *
 * The categorisation lines of an entry live in Entry_Categories, keyed by
 * Source_Type + Entry_Ref_Id, so the 60-category master can change without
 * reshaping any tab (section 4.2).
 */

import {
  BWG_CHARACTERISATION, ENTRY_CATEGORIES, INWARD_BWG, INWARD_MMRF,
  INWARD_RRR, INWARD_SPECIAL, isWriteConfigured, WRITE_NOT_CONFIGURED,
} from "../config/driveSchema";
import { appendRow, appendRows, deleteRow, readTab, updateRow, uploadFile } from "./sheetsApi";

/**
 * What a characterisation's BWG column holds when a whole day was
 * characterised at once, rather than one BWG of it.
 */
export const CHARACTERISE_WHOLE_DAY = "ALL";

function requireWrite() {
  if (!isWriteConfigured()) {
    throw new Error(
      WRITE_NOT_CONFIGURED
    );
  }
}

function nextId(rows, column, prefix) {
  let highest = 0;
  const pattern = new RegExp(`^${prefix}(\\d+)$`);
  for (const row of rows) {
    const match = String(row[column] || "").match(pattern);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return `${prefix}${highest + 1}`;
}

const isLive = (row) => String(row.Status || "Active").toLowerCase() !== "deleted";

/* ------------------------------------------------- 12.2  MMRF inward entry */

/** One entry per MMRF per date; a whole area is submitted together. */
export async function saveMmrfInward({ collectionDate, area, lines, user }) {
  requireWrite();
  const existing = await readTab(INWARD_MMRF.tab).catch(() => []);

  const clash = existing.find(
    (r) => isLive(r) && r.Collection_Date === collectionDate && r.Area === area
  );
  if (clash) {
    throw new Error(
      `An entry already saved for ${area} on ${collectionDate}. Open it to edit instead.`
    );
  }

  let counter = Number(nextId(existing, "Entry_Id", "IM").slice(2));
  const batchId = `IMB-${area}-${collectionDate.replace(/-/g, "")}`;
  const now = new Date().toISOString();

  const rows = lines.map((line) => ({
    Entry_Id: `IM${counter++}`,
    Collection_Date: collectionDate,
    Area: area,
    MMRF_Code: line.code,
    Waste_Collected_Kg: line.kg,
    Batch_Id: batchId,
    Status: "Active",
    Created_By: user?.id || "",
    Created_On: now,
    Updated_By: "", Updated_On: "", Approval_Status: "",
  }));

  await appendRows(INWARD_MMRF.tab, rows);
  return { batchId, count: rows.length };
}

/* -------------------------------------------- 12.3  RRR on Wheels inward */

/** One entry per vehicle per date, all trips added into one total. */
export async function saveRrrInward({ values, photos, user }) {
  requireWrite();
  const existing = await readTab(INWARD_RRR.tab).catch(() => []);

  const clash = existing.find(
    (r) =>
      isLive(r) &&
      r.Collection_Date === values.Collection_Date &&
      r.Vehicle_Code === values.Vehicle_Code
  );
  if (clash) {
    throw new Error(
      "An entry exists for this vehicle on this date – edit it instead."
    );
  }

  const entryId = nextId(existing, "Entry_Id", "IR");
  const fileIds = await uploadPhotos(photos, entryId);

  await appendRow(INWARD_RRR.tab, {
    Entry_Id: entryId,
    Collection_Date: values.Collection_Date,
    Vehicle_Code: values.Vehicle_Code,
    Driver_Code: values.Driver_Code,
    Area: values.Area,
    Total_Waste_Collected_Kg: values.Total_Waste_Collected_Kg,
    Photo_File_Ids: fileIds.join("|"),
    Categorisation_Status: "Pending",
    Status: "Active",
    Created_By: user?.id || "",
    Created_On: new Date().toISOString(),
    Updated_By: "", Updated_On: "", Approval_Status: "",
  });

  return entryId;
}

/* ------------------------------------------------ 12.5  BWG daily inward */

/**
 * One row per BWG per date. The vendor linked on that date is written onto
 * each row, so re-linking later never changes this day's vendor totals.
 */
export async function saveBwgInward({ collectionDate, area, lines, photo, user }) {
  requireWrite();
  const existing = await readTab(INWARD_BWG.tab).catch(() => []);

  const clash = existing.find(
    (r) => isLive(r) && r.Collection_Date === collectionDate && r.Area === area
  );
  if (clash) {
    throw new Error(
      `An entry already saved for ${area} on ${collectionDate}. Open it to edit instead.`
    );
  }

  const batchId = `IBB-${area}-${collectionDate.replace(/-/g, "")}`;
  const photoId = photo
    ? await uploadFile(photo, { folder: "Photos", name: `${batchId}.jpg` })
    : "";

  let counter = Number(nextId(existing, "Entry_Id", "IB").slice(2));
  const now = new Date().toISOString();

  const rows = lines.map((line) => ({
    Entry_Id: `IB${counter++}`,
    Batch_Id: batchId,
    Collection_Date: collectionDate,
    Area: area,
    BWG_Code: line.bwgCode,
    Vendor_Code: line.vendorCode,
    Waste_Collected_Kg: line.kg,
    Photo_File_Id: photoId,
    Status: "Active",
    Created_By: user?.id || "",
    Created_On: now,
    Updated_By: "", Updated_On: "", Approval_Status: "",
  }));

  await appendRows(INWARD_BWG.tab, rows);

  // The day's collection is what gets characterised, so every BWG of the entry
  // is opened for categorisation as soon as it is recorded, instead of waiting
  // for someone to press Characterise. A failure here must not report the entry
  // itself as unsaved, so it comes back as a flag for the caller to mention.
  let characterisations = 0;
  let characterisationError = "";
  try {
    characterisations = await openCharacterisations({ collectionDate, lines, user });
  } catch (err) {
    characterisationError = err.message;
  }

  return { batchId, count: rows.length, characterisations, characterisationError };
}

/**
 * Open a Pending characterisation for each BWG of a saved daily entry.
 *
 * One row per BWG, filed under that BWG's code, which is what the
 * characterisation tab works in. A BWG weighed at 0 kg is skipped: it was
 * visited and collected nothing, so there is no break-up to enter and a
 * Pending row for it could never be completed.
 *
 * Nothing is written for a date already characterised as a whole day, or for a
 * BWG that already has a record, so submitting a second area of the same day —
 * or re-saving one — never doubles the day up.
 */
async function openCharacterisations({ collectionDate, lines, user }) {
  const existing = await readTab(BWG_CHARACTERISATION.tab).catch(() => []);
  const taken = new Set(
    existing.filter((r) => isLive(r) && r.Collection_Date === collectionDate)
      .map((r) => r.Vendor_Code)
  );
  if (taken.has(CHARACTERISE_WHOLE_DAY)) return 0;

  let counter = Number(nextId(existing, "Characterisation_Id", "BC").slice(2));
  const now = new Date().toISOString();

  const rows = lines
    .filter((line) => Number(line.kg) > 0 && !taken.has(line.bwgCode))
    .map((line) => ({
      Characterisation_Id: `BC${counter++}`,
      Collection_Date: collectionDate,
      Vendor_Code: line.bwgCode,
      Total_Collected_Kg: line.kg,
      Number_Of_BWGs: 1,
      Characterisation_Status: "Pending",
      Status: "Active",
      Created_By: user?.id || "",
      Created_On: now,
      Updated_By: "", Updated_On: "", Approval_Status: "",
    }));

  if (!rows.length) return 0;
  await appendRows(BWG_CHARACTERISATION.tab, rows);
  return rows.length;
}

/* ------------------------------------------ 12.7  Special collection entry */

export async function saveSpecialInward({ values, photos, user }) {
  requireWrite();
  const existing = await readTab(INWARD_SPECIAL.tab).catch(() => []);

  const entryCode = nextId(existing, "Entry_Code", "SC");
  const fileIds = await uploadPhotos(photos, entryCode);
  const byVendor = values.Collected_By === "Vendor";

  await appendRow(INWARD_SPECIAL.tab, {
    Entry_Code: entryCode,
    Collection_Date: values.Collection_Date,
    Location: values.Location.trim(),
    Area: values.Area,
    Contact_Person: values.Contact_Person.trim(),
    Phone: values.Phone,
    Email: values.Email.trim(),
    Collected_By: values.Collected_By,
    Vendor_Code: byVendor ? values.Vendor_Code : "",
    Vehicle_Code: byVendor ? "" : values.Vehicle_Code,
    Driver_Code: byVendor ? "" : values.Driver_Code,
    Total_Waste_Collected_Kg: values.Total_Waste_Collected_Kg,
    Photo_File_Ids: fileIds.join("|"),
    Categorisation_Status: "Pending",
    Status: "Active",
    Created_By: user?.id || "",
    Created_On: new Date().toISOString(),
    Updated_By: "", Updated_On: "", Approval_Status: "",
  });

  return entryCode;
}

/* ---------------------------------- 12.6  BWG characterisation, per BWG/day */

/**
 * Vendor_Code is the sheet column the characterisation is filed under; it now
 * holds the BWG code, or "ALL" when the whole day was characterised at once.
 */
export async function saveCharacterisation({ collectionDate, bwgCode, totalKg, bwgCount, user }) {
  requireWrite();
  const existing = await readTab(BWG_CHARACTERISATION.tab).catch(() => []);

  const clash = existing.find(
    (r) => isLive(r) && r.Collection_Date === collectionDate && r.Vendor_Code === bwgCode
  );
  if (clash) return clash.Characterisation_Id;

  const id = nextId(existing, "Characterisation_Id", "BC");

  await appendRow(BWG_CHARACTERISATION.tab, {
    Characterisation_Id: id,
    Collection_Date: collectionDate,
    Vendor_Code: bwgCode,
    Total_Collected_Kg: totalKg,
    Number_Of_BWGs: bwgCount,
    Characterisation_Status: "Pending",
    Status: "Active",
    Created_By: user?.id || "",
    Created_On: new Date().toISOString(),
    Updated_By: "", Updated_On: "", Approval_Status: "",
  });

  return id;
}

/* ------------------------------------------- 12.8  editing and deleting */

/**
 * Which Source_Type an inward tab's category lines are filed under.
 *
 * Entry_Categories is one tab for every source, told apart by Source_Type, so
 * removing an entry's break-up needs the source its tab stands for. A tab
 * missing from here records no categories at all (MMRF and BWG daily).
 */
export const SOURCE_TYPE_FOR_TAB = {
  [INWARD_RRR.tab]: "RRR",
  [INWARD_SPECIAL.tab]: "SPECIAL",
  [BWG_CHARACTERISATION.tab]: "BWG",
};

/**
 * Where each source keeps its "has this been categorised yet" column.
 *
 * The record is filed Pending and nothing ever moved it on, so the sheet, the
 * record's own details and the reports built on that column read Pending
 * forever — even for an entry whose break-up was entered long ago. Saving or
 * dropping the lines now moves the column with them.
 */
const CATEGORISED_COLUMN = {
  RRR: { tab: INWARD_RRR, column: "Categorisation_Status" },
  SPECIAL: { tab: INWARD_SPECIAL, column: "Categorisation_Status" },
  BWG: { tab: BWG_CHARACTERISATION, column: "Characterisation_Status" },
};

/**
 * Mark one entry categorised, or back to pending, on its own tab.
 *
 * The lines are what stock and the screens actually count, so a failure here
 * must not fail the save: the break-up is already written and this column is
 * only a label on it.
 */
async function markCategorised({ sourceType, entryRefId, done, user }) {
  const target = CATEGORISED_COLUMN[sourceType];
  if (!target || !entryRefId) return;

  try {
    await updateRow(target.tab.tab, target.tab.idColumn, entryRefId, {
      [target.column]: done ? "Done" : "Pending",
      Updated_By: user?.id || "",
      Updated_On: new Date().toISOString(),
    });
  } catch {
    /* The break-up is saved; the column catches up on the next edit. */
  }
}

/**
 * The Apps Script removes the row outright; an older deployment only marked
 * it Deleted and still answered ok, which looks like a delete until the next
 * refresh brings the row back. Say what actually happened instead.
 */
function assertRemoved(result, id) {
  if (result?.removed) return;
  throw new Error(
    `${id} was not removed from the sheet. The Apps Script Web App is running an ` +
      "older version that only marks a record Deleted. In the Apps Script editor, " +
      "paste in the current apps-script/Code.gs, then run Deploy > Manage " +
      "deployments > edit (pencil) > Version: New version."
  );
}

/** Drop every category line of one entry, so nothing is left pointing at it. */
async function removeCategoryLines({ sourceType, entryRefId, user }) {
  if (!sourceType) return 0;

  const existing = await readTab(ENTRY_CATEGORIES.tab).catch(() => []);
  const mine = existing.filter(
    (row) =>
      String(row.Entry_Ref_Id) === String(entryRefId) &&
      String(row.Source_Type) === String(sourceType)
  );

  for (const row of mine) {
    await deleteRow(ENTRY_CATEGORIES.tab, ENTRY_CATEGORIES.idColumn, row.Line_Id, {
      label: `${entryRefId} ${row.Waste_Category}`,
      user: user?.id || "",
    });
  }
  if (mine.length) await markCategorised({ sourceType, entryRefId, done: false, user });
  return mine.length;
}

/**
 * Delete an entry's category break-up, leaving the entry itself alone
 * (section 12.4).
 *
 * The inward entry is the record of what was collected and weighed; the
 * break-up is a later reading of it. Getting the break-up wrong is not a
 * reason to lose the weight, so this removes only the lines and puts the entry
 * back to Pending, ready to be categorised again. Each line is archived to
 * Deleted_Items on the way out like any other delete.
 */
export async function deleteCategoryBreakup({ sourceType, entryRefId, user }) {
  requireWrite();
  const removed = await removeCategoryLines({ sourceType, entryRefId, user });
  if (!removed) {
    throw new Error("There is no category break-up on this entry to delete.");
  }
  return { removed };
}

/**
 * Delete one inward entry and whatever hangs off it (section 12.8).
 *
 * The category break-up goes first: a line whose entry is gone is invisible on
 * every screen but still counts in stock, which is the one outcome worth
 * ruling out. Each removal is archived to Deleted_Items by the Apps Script,
 * so the entry can still be restored from Administration.
 */
export async function deleteInwardEntry({ tab, id, label, user }) {
  requireWrite();

  const lines = await removeCategoryLines({
    sourceType: SOURCE_TYPE_FOR_TAB[tab.tab],
    entryRefId: id,
    user,
  });

  const result = await deleteRow(tab.tab, tab.idColumn, id, {
    label: label || id,
    user: user?.id || "",
  });
  assertRemoved(result, id);

  return { id, categoryLines: lines };
}

/**
 * Delete a whole batch — an MMRF or BWG daily entry is one row per centre or
 * generator, submitted together, so it has to go the same way.
 *
 * Rows are removed one at a time because each is a sheet row in its own
 * right. A failure part-way leaves the rest in place rather than being undone:
 * the ones already gone are in Deleted_Items, and the entry is still listed,
 * so the delete can simply be repeated.
 *
 * `sourceType` and `entryRefId` name the batch's category break-up, which has
 * to go with it for the same reason a single entry's does: the batch is what
 * the break-up was filed against, and lines left behind would go on counting
 * in stock with nothing on screen to show for them. A batch that was never
 * categorised simply has none to remove.
 */
export async function deleteInwardBatch({ tab, rows, label, user, sourceType, entryRefId }) {
  requireWrite();

  const categoryLines = await removeCategoryLines({ sourceType, entryRefId, user });

  let removed = 0;
  for (const row of rows) {
    const id = row[tab.idColumn];
    const result = await deleteRow(tab.tab, tab.idColumn, id, {
      label: label ? `${label} · ${id}` : id,
      user: user?.id || "",
    });
    assertRemoved(result, id);
    removed += 1;
  }

  return { removed, categoryLines };
}

/**
 * Rewrite the per-row amounts of a batch entry (section 12.8).
 *
 * Only the figures change: the date, area and which centres were collected
 * from are what the entry is, and changing those would make it a different
 * entry rather than a corrected one.
 */
export async function updateBatchAmounts({ tab, quantityField, updates, user }) {
  requireWrite();

  const now = new Date().toISOString();
  let changed = 0;

  for (const { id, kg } of updates) {
    await updateRow(tab.tab, tab.idColumn, id, {
      [quantityField]: String(kg),
      Updated_By: user?.id || "",
      Updated_On: now,
    });
    changed += 1;
  }

  return { changed };
}

/* --------------------------------------- 12.4  the categorisation lines */

/**
 * Writes the category break-up of one entry. The caller has already checked
 * that the lines add up exactly to the entry's total.
 */
export async function saveCategoryLines({ sourceType, entryRefId, collectionDate, lines, user }) {
  requireWrite();
  const existing = await readTab(ENTRY_CATEGORIES.tab).catch(() => []);

  let counter = Number(nextId(existing, "Line_Id", "EC").slice(2));
  const now = new Date().toISOString();

  const rows = lines
    .filter((line) => Number(line.quantityKg) > 0)
    .map((line) => ({
      Line_Id: `EC${counter++}`,
      Source_Type: sourceType,
      Entry_Ref_Id: entryRefId,
      Collection_Date: collectionDate,
      Category_Id: line.categoryId,
      Waste_Category: line.name,
      Material_Group: line.group,
      Waste_Stream: line.stream,
      Quantity_Entered: line.quantityEntered,
      Unit: line.unit,
      Quantity_Kg: line.quantityKg,
      Created_By: user?.id || "",
      Created_On: now,
    }));

  await appendRows(ENTRY_CATEGORIES.tab, rows);
  await markCategorised({ sourceType, entryRefId, done: rows.length > 0, user });
  return rows.length;
}

/**
 * Swap an entry's category break-up for a new one (sections 3.3 and 12.4).
 *
 * Editing a categorised total means its categories must be re-entered, so the
 * old lines have to go. They are removed one at a time because a line carries
 * no status column to retire it with, and each removal is archived like any
 * other delete.
 */
export async function replaceCategoryLines({
  sourceType, entryRefId, collectionDate, lines, user,
}) {
  requireWrite();

  const existing = await readTab(ENTRY_CATEGORIES.tab).catch(() => []);
  const mine = existing.filter(
    (row) =>
      String(row.Entry_Ref_Id) === String(entryRefId) &&
      String(row.Source_Type) === String(sourceType)
  );

  for (const row of mine) {
    await deleteRow(ENTRY_CATEGORIES.tab, ENTRY_CATEGORIES.idColumn, row.Line_Id, {
      label: `${entryRefId} ${row.Waste_Category}`,
      user: user?.id || "",
    });
  }

  const written = await saveCategoryLines({
    sourceType, entryRefId, collectionDate, lines, user,
  });

  return { removed: mine.length, written };
}

/**
 * Photos for an entry, uploaded to the Photos folder and named after it.
 *
 * Exported because an edit adds photos to an entry that already exists, under
 * the same naming, rather than having its own upload path.
 */
export async function uploadPhotos(photos = [], prefix) {
  const ids = [];
  for (let i = 0; i < photos.length; i += 1) {
    const extension = photos[i].name.split(".").pop() || "jpg";
    ids.push(
      await uploadFile(photos[i], {
        folder: "Photos",
        name: `${prefix}_${i + 1}.${extension}`,
      })
    );
  }
  return ids;
}
