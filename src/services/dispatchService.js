/**
 * Dispatch (specification section 14).
 *
 * Each tab draws only on its own source type's stock. On submit the quantities
 * are re-checked against available stock, so a stale screen can never push a
 * balance negative (section 5.1).
 */

import {
  DISPATCH, DISPATCH_LINES, isWriteConfigured, WRITE_NOT_CONFIGURED,
} from "../config/driveSchema";
import { appendRow, appendRows, deleteRow, readTab, updateRow } from "./sheetsApi";
import { availableOn, mmrfAvailableOn } from "../utils/stock";

const PREFIX = { MMRF: "D-MMRF", RRR: "D-RRR", BWG: "D-BWG", SPECIAL: "D-SC" };

/**
 * What Source_Ref says for a source whose stock is not held one place at a
 * time. BWG stock is pooled across collection vendors; MMRF stock is
 * categorised per area and date, so a dispatch of it leaves no single centre.
 */
const POOLED = { BWG: "BWG pooled", MMRF: "MMRF pooled" };

function requireWrite() {
  if (!isWriteConfigured()) {
    throw new Error(
      WRITE_NOT_CONFIGURED
    );
  }
}

/** D-BWG-0001, D-MMRF-0002 … never reused. */
function nextDispatchCode(rows, sourceType) {
  const prefix = PREFIX[sourceType];
  let highest = 0;
  const pattern = new RegExp(`^${prefix}-(\\d+)$`);
  for (const row of rows) {
    const match = String(row.Dispatch_Code || "").match(pattern);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return `${prefix}-${String(highest + 1).padStart(4, "0")}`;
}

function nextLineNumber(rows) {
  let highest = 0;
  for (const row of rows) {
    const match = String(row.Line_Id || "").match(/^DL(\d+)$/);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return highest + 1;
}

/**
 * Dispatch categorised stock (BWG, RRR on Wheels, Special collection).
 * `lines` is [{ categoryId, name, group, stream, certificate, quantityKg,
 * purpose, enteredAt }].
 *
 * Purpose is chosen per line on the screen, but a dispatch record holds one
 * purpose for the whole load — that single column is what the dashboard's
 * landfill-diversion figure, the reports and the diversion certificates all
 * read. So the lines are grouped by purpose here and each group is saved as
 * its own dispatch: send 20 kg of paper for recycling and 230 kg of organics
 * for composting in one go and two dispatch records come back, each honest
 * about where its waste went. Returns every code created.
 */
export async function createCategoryDispatch({ sourceType, values, lines, user }) {
  requireWrite();

  const chosen = lines.filter((l) => Number(l.quantityKg) > 0);
  if (!chosen.length) throw new Error("Enter a quantity for at least one category.");

  const missing = chosen.filter((l) => !l.purpose);
  if (missing.length) {
    throw new Error(
      `Choose a purpose for ${missing.map((l) => l.name).join(", ")}.`
    );
  }

  const [dispatch, dispatchLines, entryCategories] = await Promise.all([
    readTab(DISPATCH.tab).catch(() => []),
    readTab(DISPATCH_LINES.tab).catch(() => []),
    readTab("Entry_Categories").catch(() => []),
  ]);

  // Re-check against live stock at the moment of saving.
  const available = availableOn({
    sourceType,
    dispatchDate: values.Dispatch_Date,
    entryCategories,
    dispatch,
    dispatchLines,
  });

  for (const line of chosen) {
    const have = available[line.categoryId] || 0;
    if (Number(line.quantityKg) > have + 0.005) {
      throw new Error(
        `Only ${have.toFixed(2)} kg of ${line.name} is available on ` +
          `${values.Dispatch_Date}. Reduce the quantity.`
      );
    }
  }

  const totalKg = chosen.reduce((sum, l) => sum + Number(l.quantityKg), 0);
  const now = new Date().toISOString();

  /* One group per purpose, in the order the purposes were first used. */
  const byPurpose = new Map();
  for (const line of chosen) {
    if (!byPurpose.has(line.purpose)) byPurpose.set(line.purpose, []);
    byPurpose.get(line.purpose).push(line);
  }

  /*
   * Codes are drawn one at a time from a pool that grows as each is taken, so
   * a second group cannot be handed the first group's number.
   */
  let pool = dispatch;
  let counter = nextLineNumber(dispatchLines);
  const codes = [];

  for (const [purpose, group] of byPurpose) {
    const code = nextDispatchCode(pool, sourceType);
    const groupKg = group.reduce((sum, l) => sum + Number(l.quantityKg), 0);

    await appendRow(DISPATCH.tab, {
      Dispatch_Code: code,
      Dispatch_Date: values.Dispatch_Date,
      Source_Type: sourceType,
      // Pooled sources name the pool rather than one source of it. MMRF is
      // one of them now: its break-up belongs to an area's whole day, so a
      // dispatch of 200 kg of Dry cannot be said to have left one centre.
      Source_Ref: POOLED[sourceType] || "",
      Area: values.Area || "",
      Vendor_Code: values.Vendor_Code,
      Purpose: purpose,
      Financials: values.Financials,
      Total_Quantity_Kg: Number(groupKg.toFixed(2)),
      Status: "Active",
      Created_By: user?.id || "",
      Created_On: now,
      Updated_By: "", Updated_On: "", Approval_Status: "",
    });

    await appendRows(
      DISPATCH_LINES.tab,
      group.map((line) => ({
        Line_Id: `DL${counter++}`,
        Dispatch_Code: code,
        Category_Id: line.categoryId,
        Waste_Category: line.name,
        Material_Group: line.group,
        Waste_Stream: line.stream,
        Quantity_Kg: Number(Number(line.quantityKg).toFixed(2)),
        // The row of the stock table the figure was typed on, so the dispatch
        // reads back at the level it was made at.
        Entered_At: line.enteredAt || "category",
        Certificate_Requirement: line.certificate,
        Created_On: now,
      }))
    );

    pool = [...pool, { Dispatch_Code: code }];
    codes.push(code);
  }

  return { codes, totalKg };
}

/* ========================================================================== */
/* Correcting a dispatch after it was made (section 14.6)                     */
/* ========================================================================== */

/*
 * A dispatch is the record of waste that has already left the premises, so
 * only a Super Admin may change or remove one. The screen gates the buttons;
 * everything below assumes that check has been made.
 */

const liveRow = (row) => String(row?.Status || "Active").toLowerCase() !== "deleted";

function assertRemoved(result, id) {
  if (result?.removed) return;
  throw new Error(
    `${id} was not removed from the sheet. The Apps Script Web App is running an ` +
      "older version that only marks a record Deleted. In the Apps Script editor, " +
      "paste in the current apps-script/Code.gs, then run Deploy > Manage " +
      "deployments > edit (pencil) > Version: New version."
  );
}

/** The dispatch as the sheet holds it now, not as a stale screen remembers it. */
async function currentDispatch(code) {
  const dispatch = await readTab(DISPATCH.tab).catch(() => []);
  const row = dispatch.find((d) => String(d.Dispatch_Code) === String(code));
  if (!row) throw new Error(`${code} is no longer in the sheet; reload the page.`);
  if (!liveRow(row)) throw new Error(`${code} has already been deleted.`);
  return { row, dispatch };
}

/**
 * Edit one dispatch — its header, and the quantity on each of its category
 * lines, or its total for an MMRF dispatch.
 *
 * The stock check is the one the creation screens make, with this dispatch's
 * own lines left out of what has been sent: the kilos it holds are its to keep
 * or to give back, and counting them as gone would stop it from being saved
 * even unchanged.
 *
 * A line set to zero is removed, which is how a category comes off a dispatch.
 * A category that was never on it cannot be added here — the stock a dispatch
 * draws on is chosen on the tab above, so that is a new dispatch rather than a
 * corrected one.
 *
 * `lines` is [{ lineId, categoryId, name, quantityKg }].
 *
 * A dispatch with no lines at all is a total and nothing else, and is edited
 * as one through `values.Total_Quantity_Kg`. Those are the MMRF dispatches
 * made before MMRF stock was categorised, when a dispatch named a centre and
 * carried its whole weight in one figure; they are still in the sheet and
 * still have to be correctable. Whether a dispatch is one of them is read off
 * its lines rather than its source type, because MMRF dispatches made since
 * carry category lines like any other.
 */
export async function updateDispatch({ code, values, lines = [], user }) {
  requireWrite();

  const { row, dispatch } = await currentDispatch(code);

  // Everything the sheet holds except this dispatch, so its own kilos count as
  // still in stock while the replacement figures are checked.
  const others = dispatch.filter((d) => String(d.Dispatch_Code) !== String(code));

  const allLines = await readTab(DISPATCH_LINES.tab).catch(() => []);
  const mine = allLines.filter((l) => String(l.Dispatch_Code) === String(code));
  const totalsOnly = mine.length === 0;

  const when = values.Dispatch_Date || row.Dispatch_Date;
  const patch = {
    Dispatch_Date: when,
    Vendor_Code: values.Vendor_Code,
    Purpose: values.Purpose,
    Financials: values.Financials,
    Area: values.Area ?? row.Area ?? "",
    Updated_By: user?.id || "",
    Updated_On: new Date().toISOString(),
  };

  if (totalsOnly) {
    const total = Number(values.Total_Quantity_Kg);
    if (!Number.isFinite(total) || total <= 0) {
      throw new Error("Enter the quantity dispatched.");
    }

    // Only a dispatch that names one centre can be checked against that
    // centre's balance; the check is skipped for anything else.
    const centre = row.Source_Type === "MMRF" ? String(row.Source_Ref || "") : "";
    if (centre && !centre.endsWith("pooled")) {
      const inwardMmrf = await readTab("Inward_MMRF").catch(() => []);
      const have = mmrfAvailableOn({
        mmrfCode: centre,
        dispatchDate: when,
        inwardMmrf,
        dispatch: others,
      });
      if (total > have + 0.005) {
        throw new Error(
          `Only ${have.toFixed(2)} kg is available at ${centre} on ${when}. ` +
            "Reduce the quantity."
        );
      }
    }

    await updateRow(DISPATCH.tab, DISPATCH.idColumn, code, {
      ...patch,
      Total_Quantity_Kg: Number(total.toFixed(2)),
    });
    return { code, totalKg: Number(total.toFixed(2)), removedLines: 0 };
  }

  const entryCategories = await readTab("Entry_Categories").catch(() => []);
  const dispatchLines = allLines;
  const known = new Map(mine.map((l) => [String(l.Line_Id), l]));

  const kept = [];
  const dropped = [];
  for (const line of lines) {
    const existing = known.get(String(line.lineId));
    if (!existing) continue;
    const quantity = Number(line.quantityKg);
    if (!Number.isFinite(quantity) || quantity < 0) {
      throw new Error(`Enter a valid quantity for ${line.name || existing.Waste_Category}.`);
    }
    if (quantity > 0) kept.push({ ...line, quantityKg: quantity, existing });
    else dropped.push(existing);
  }

  if (!kept.length) {
    throw new Error(
      "A dispatch has to keep at least one category. Delete the whole dispatch instead."
    );
  }

  const available = availableOn({
    sourceType: row.Source_Type,
    dispatchDate: when,
    entryCategories,
    dispatch: others,
    dispatchLines,
  });

  for (const line of kept) {
    const categoryId = line.categoryId || line.existing.Category_Id;
    const name = line.name || line.existing.Waste_Category || categoryId;
    const have = available[categoryId] || 0;
    if (line.quantityKg > have + 0.005) {
      throw new Error(
        `Only ${have.toFixed(2)} kg of ${name} is available on ${when}. Reduce the quantity.`
      );
    }
  }

  const totalKg = Number(kept.reduce((sum, l) => sum + l.quantityKg, 0).toFixed(2));

  await updateRow(DISPATCH.tab, DISPATCH.idColumn, code, {
    ...patch,
    Total_Quantity_Kg: totalKg,
  });

  for (const line of kept) {
    const was = Number(line.existing.Quantity_Kg);
    if (Math.abs(was - line.quantityKg) <= 0.005) continue;
    await updateRow(DISPATCH_LINES.tab, DISPATCH_LINES.idColumn, line.existing.Line_Id, {
      Quantity_Kg: Number(line.quantityKg.toFixed(2)),
    });
  }

  for (const line of dropped) {
    const result = await deleteRow(DISPATCH_LINES.tab, DISPATCH_LINES.idColumn, line.Line_Id, {
      label: `${code} · ${line.Waste_Category || line.Category_Id}`,
      user: user?.id || "",
    });
    assertRemoved(result, line.Line_Id);
  }

  return { code, totalKg, removedLines: dropped.length };
}

/**
 * Delete one dispatch and its category lines (section 14.6).
 *
 * The lines go first, for the reason an inward entry's break-up does: a line
 * whose dispatch is gone appears on no screen but would still be read as kilos
 * sent out. Each removal is archived to Deleted_Items by the Apps Script, so
 * the dispatch can still be restored from Administration.
 *
 * The kilos come back into stock, and a vendor certificate raised against this
 * dispatch then covers that much less — the Certificates page works out what a
 * vendor was sent from the dispatches that are still there.
 */
export async function deleteDispatch({ code, user }) {
  requireWrite();

  const { row } = await currentDispatch(code);
  const dispatchLines = await readTab(DISPATCH_LINES.tab).catch(() => []);
  const mine = dispatchLines.filter((l) => String(l.Dispatch_Code) === String(code));

  for (const line of mine) {
    const result = await deleteRow(DISPATCH_LINES.tab, DISPATCH_LINES.idColumn, line.Line_Id, {
      label: `${code} · ${line.Waste_Category || line.Category_Id}`,
      user: user?.id || "",
    });
    assertRemoved(result, line.Line_Id);
  }

  const result = await deleteRow(DISPATCH.tab, DISPATCH.idColumn, code, {
    label: `${code} · ${row.Vendor_Code}`,
    user: user?.id || "",
  });
  assertRemoved(result, code);

  return { code, lines: mine.length };
}
