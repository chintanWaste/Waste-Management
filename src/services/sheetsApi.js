/**
 * Read and write the Google Sheet that backs the application.
 *
 * Reads  → the Sheet's own CSV export, parsed with PapaParse; gviz when the
 *           tab's id cannot be looked up.
 * Writes → Apps Script Web App (append / update / delete / upload).
 */

import Papa from "papaparse";
import {
  AUDIT_LOG, columnsOf, DRIVE, TAB_BY_NAME, WRITE_NOT_CONFIGURED,
  isDriveConfigured, isWriteConfigured, sheetCsvUrl, sheetExportUrl,
  sheetTabListUrl, writeEndpoint, writeUrlProblem,
} from "../config/driveSchema";

const cache = new Map(); // tabName -> { at, rows }

/* ------------------------------------------------- is anything happening */

/*
 * Everything the application reads or writes goes through this file, so this
 * is the one place that knows whether it is waiting on the Sheet. The screen
 * subscribes and shows it, rather than each of the forty-odd forms having to
 * remember to say so for itself.
 */
let reading = 0;
let writing = 0;
const watchers = new Set();

/** Tell me when the application starts or stops waiting on the Sheet. */
export function onSheetActivity(listener) {
  watchers.add(listener);
  return () => watchers.delete(listener);
}

const activity = () => ({ reading, writing, busy: reading + writing > 0 });

function announce() {
  const state = activity();
  for (const listener of watchers) listener(state);
}

/**
 * Show the loader for work that is not a Sheet request — building a PDF or a
 * spreadsheet, which can take a moment on a long table. Returns the function
 * that takes it down again, and it must be called.
 */
export function beginWork() {
  writing += 1;
  announce();
  let done = false;
  return () => {
    if (done) return;
    done = true;
    writing -= 1;
    announce();
  };
}

/** Count one request in and, whatever happens to it, back out again. */
async function during(kind, work) {
  if (kind === "write") writing += 1;
  else reading += 1;
  announce();
  try {
    return await work();
  } finally {
    if (kind === "write") writing -= 1;
    else reading -= 1;
    announce();
  }
}

/* ------------------------------------------------- which tab is which id */

let gids = null; // Promise<{ tabName: gid }>

/**
 * The Sheet's tabs with their ids, read once from the spreadsheet's own
 * listing page.
 *
 * The export endpoint takes a sheet id rather than a name, and nothing else
 * public hands the two out together.
 */
function tabIds(refresh = false) {
  if (!gids || refresh) {
    gids = (async () => {
      const res = await during("read", () =>
        fetch(sheetTabListUrl(), { redirect: "follow" })
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const html = await res.text();
      const found = {};
      const pattern = /items\.push\(\{name:\s*"((?:[^"\\]|\\.)*)"[^}]*?gid:\s*"(\d+)"/g;

      let match = pattern.exec(html);
      while (match) {
        found[unescapeName(match[1])] = match[2];
        match = pattern.exec(html);
      }

      if (!Object.keys(found).length) throw new Error("no tabs listed");
      return found;
    })().catch((err) => {
      gids = null; // so the next read tries again rather than failing for ever
      throw err;
    });
  }
  return gids;
}

/** The listing escapes tab names for JavaScript; put them back as they read. */
function unescapeName(raw) {
  return raw
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\(.)/g, "$1");
}

/**
 * Where to read one tab from.
 *
 * The export endpoint, which hands back what the cells hold, whenever the
 * tab's id can be found; gviz otherwise, which at least still answers when
 * the listing page cannot be read.
 */
async function readUrl(tabName) {
  try {
    let ids = await tabIds();
    if (!ids[tabName]) ids = await tabIds(true); // a tab added since we looked
    if (ids[tabName]) return sheetExportUrl(ids[tabName]);
  } catch {
    /* falls through to gviz */
  }
  return sheetCsvUrl(tabName);
}

const fresh = (entry) =>
  entry && Date.now() - entry.at < DRIVE.cacheMinutes * 60 * 1000;

/** Drop the cached copy of one tab, or of everything. */
export function invalidate(tabName) {
  if (tabName) cache.delete(tabName);
  else cache.clear();
}

/**
 * Read one tab as an array of plain objects keyed by the header row.
 * Empty trailing rows are discarded.
 */
export async function readTab(tabName, { force = false } = {}) {
  if (!isDriveConfigured()) {
    throw new Error(
      "Google Sheet is not connected yet. Set VITE_SHEET_ID in the .env file."
    );
  }

  const cached = cache.get(tabName);
  if (!force && fresh(cached)) return cached.rows;

  /*
   * A forced read is the one straight after a write, and both Google's CSV
   * endpoint and the browser cache answer the same URL with the copy they
   * already have — which is the rows as they were before the write. The entry
   * then comes back looking unsaved, or a status still Pending, until some
   * later refresh happens to miss the cache. A one-off query value and
   * no-store make it a request neither of them can answer from a cache.
   */
  const base = await readUrl(tabName);
  const url = force ? `${base}&_=${Date.now()}` : base;
  const res = await during("read", () =>
    fetch(url, { redirect: "follow", cache: force ? "no-store" : "default" })
  );
  if (!res.ok) {
    throw new Error(`Could not read the "${tabName}" tab (HTTP ${res.status}).`);
  }

  const csv = await res.text();
  if (csv.trimStart().startsWith("<")) {
    throw new Error(
      `The Google Sheet is not shared publicly, so the "${tabName}" tab could not be read. ` +
        'Share it as "Anyone with the link — Viewer".'
    );
  }

  const parsed = Papa.parse(csv.trim(), {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (h) => h.trim(),
  });

  const rows = parsed.data.filter((row) =>
    Object.values(row).some((v) => String(v ?? "").trim() !== "")
  );

  cache.set(tabName, { at: Date.now(), rows });
  return rows;
}

/** Read several tabs at once. Returns { tabName: rows }. */
export async function readTabs(tabNames, options) {
  const results = await Promise.all(
    tabNames.map((t) => readTab(t, options).catch(() => []))
  );
  return Object.fromEntries(tabNames.map((t, i) => [t, results[i]]));
}

/** Post an action to the Apps Script Web App. */
async function callApi(action, payload) {
  if (!isWriteConfigured()) {
    throw new Error(WRITE_NOT_CONFIGURED);
  }

  // Checked before the request: posting to the wrong Google page fails as an
  // opaque CORS error, which tells nobody what actually went wrong.
  const problem = writeUrlProblem();
  if (problem) throw new Error(problem);

  const endpoint = writeEndpoint();

  let res;
  try {
    res = await during("write", () =>
      fetch(endpoint.url, {
        method: "POST",
        // text/plain avoids a CORS preflight that Apps Script cannot answer.
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action, key: endpoint.key, ...payload }),
      })
    );
  } catch {
    /*
     * fetch only throws when the request never completed at all, and the
     * browser deliberately withholds the reason. In practice it is one of
     * these three, so say so rather than passing on "Failed to fetch".
     */
    throw new Error(
      `Could not reach the save endpoint at ${endpoint.url} — the request was blocked ` +
        "before it completed. Usually this means the Web App is not deployed with " +
        '"Who has access: Anyone", the deployment has been deleted, or there is no ' +
        "network connection."
    );
  }

  if (!res.ok) throw new Error(`Save failed (HTTP ${res.status}).`);

  const data = await res.json();
  if (!data.ok) throw new Error(data.error || "Save failed.");
  return data;
}

/* ----------------------------------------------------- the audit log */

/*
 * Section 4.8 — every create, edit, approval, delete and restore, with the
 * user, the time and the values.
 *
 * Written here rather than in each of the dozen services, because every
 * write in the application already comes through this file: a screen that
 * forgets to log is then impossible, and a service added later is covered
 * without anyone remembering to. The Audit_Log tab was read by the
 * Administration screen but written by nothing at all, so the log was empty
 * however much work had been done.
 *
 * A failed log never fails the write it describes. The record the user asked
 * for matters more than the note about it, and an Audit_Log tab that is
 * missing (the Apps Script lays it out on first use) must not stop work.
 */

let auditUser = null;

/** Who is signed in, for the log. Set by AuthContext as the session changes. */
export function setAuditUser(user) {
  auditUser = user ? { id: user.id || "", name: user.name || "" } : null;
}

/** Columns every write stamps for itself; they say nothing about the change. */
const STAMPS = new Set([
  "Created_By", "Created_On", "Updated_By", "Updated_On",
]);

const STATUS_ACTION = {
  active: "Activate",
  inactive: "Deactivate",
  deleted: "Delete",
};

/**
 * What an update is, in the words the Audit Log screen colours by.
 *
 * A patch that only moves Status is an activation, a deactivation or a
 * delete; a decision on an approval is an approval or a rejection; anything
 * else is an edit.
 */
function actionForPatch(patch) {
  const fields = Object.keys(patch || {}).filter((k) => !STAMPS.has(k));

  if (fields.length === 1 && fields[0] === "Status") {
    return STATUS_ACTION[String(patch.Status || "").toLowerCase()] || "Edit";
  }
  if (patch?.Decision) {
    return /reject/i.test(String(patch.Decision)) ? "Reject" : "Approve";
  }
  if (patch?.Restored_On) return "Restore";
  return "Edit";
}

let logCount = 0;

const logId = () =>
  `LG${Date.now().toString(36).toUpperCase()}${(logCount++ % 1296).toString(36).toUpperCase()}`;

/** A cell of the log holds a value, not a document. */
const short = (value) => {
  const text = String(value ?? "").trim();
  return text.length > 300 ? `${text.slice(0, 297)}…` : text;
};

/**
 * The row as it was last read, for the "from" side of an edit.
 *
 * Only the cached copy is consulted — the one the screen is looking at. Going
 * back to the Sheet for it would put a read in front of every save, and the
 * cache is almost always warm, since a row can hardly be edited without
 * having been shown first. With no cached copy the old values are left blank
 * rather than the edit going unlogged.
 */
function cachedRow(tabName, idColumn, id) {
  const entry = cache.get(tabName);
  if (!entry) return null;
  return entry.rows.find((r) => String(r[idColumn]) === String(id)) || null;
}

/** Write the log rows for one change, never letting it break the change. */
async function logChange(tabName, rows) {
  // The log is not itself logged, and nothing is written for a no-op.
  if (!rows.length || tabName === AUDIT_LOG.tab) return;

  const stamped = rows.map((row) => ({
    Log_Id: logId(),
    Timestamp: new Date().toISOString(),
    User_Id: auditUser?.id || "",
    User_Name: auditUser?.name || "",
    Record_Type: tabName,
    Field_Changed: "",
    Old_Value: "",
    New_Value: "",
    Remark: "",
    ...row,
  }));

  try {
    await callApi("appendMany", {
      tab: AUDIT_LOG.tab,
      rows: stamped,
      headers: columnsOf(AUDIT_LOG.tab),
    });
    invalidate(AUDIT_LOG.tab);
  } catch {
    // Said nothing, changed nothing: the write it describes already happened.
  }
}

/* ------------------------------------------------------------- writing */

const idOf = (tabName, row) => {
  const idColumn = TAB_BY_NAME[tabName]?.idColumn;
  return idColumn ? String(row?.[idColumn] ?? "") : "";
};

/** Append one row to a tab. `row` is keyed by column name. */
export async function appendRow(tabName, row) {
  const out = await callApi("append", { tab: tabName, row, headers: columnsOf(tabName) });
  invalidate(tabName);
  await logChange(tabName, [{
    Action: "Create",
    Record_Ref_Id: idOf(tabName, row),
  }]);
  return out;
}

/** Append many rows (e.g. the category lines of one entry). */
export async function appendRows(tabName, rows) {
  const out = await callApi("appendMany", {
    tab: tabName, rows, headers: columnsOf(tabName),
  });
  invalidate(tabName);

  // Logged as the one act it was — a hundred category lines are one
  // categorisation, and a line each would bury every other entry in the log.
  await logChange(tabName, rows.length ? [{
    Action: "Create",
    Record_Ref_Id: rows.length === 1 ? idOf(tabName, rows[0]) : "",
    New_Value: `${rows.length} row${rows.length === 1 ? "" : "s"}`,
  }] : []);
  return out;
}

/** Update the row whose id column matches `id`. */
export async function updateRow(tabName, idColumn, id, patch) {
  const before = cachedRow(tabName, idColumn, id);

  const out = await callApi("update", { tab: tabName, idColumn, id, row: patch });
  invalidate(tabName);

  const action = actionForPatch(patch);
  const changed = Object.keys(patch || {}).filter(
    (field) => !STAMPS.has(field) && (!before || short(before[field]) !== short(patch[field]))
  );

  await logChange(
    tabName,
    changed.map((field) => ({
      Action: action,
      Record_Ref_Id: String(id),
      Field_Changed: field,
      Old_Value: before ? short(before[field]) : "",
      New_Value: short(patch[field]),
    }))
  );
  return out;
}

/** Soft-delete: sets Status to Deleted and copies the row to Deleted_Items. */
export async function deleteRow(tabName, idColumn, id, context = {}) {
  const out = await callApi("delete", { tab: tabName, idColumn, id, context });
  invalidate();
  await logChange(tabName, [{
    Action: "Delete",
    Record_Ref_Id: String(id),
    Remark: short(context?.reason || ""),
  }]);
  return out;
}

/**
 * Put a list of values on one or more Sheet columns as a dropdown.
 *
 * `targets` is [{ tab, column }, ...]. Nothing is read or written in the
 * rows themselves — only the data-validation rule on the column changes.
 */
export async function setValidation(targets, values) {
  return callApi("validate", { targets, values });
}

/**
 * Upload a file to the Drive folder and get its file id back.
 * `file` is a File/Blob from an <input type="file">.
 */
export async function uploadFile(file, { folder = "Documents", name } = {}) {
  const base64 = await fileToBase64(file);
  const out = await callApi("upload", {
    folder,
    name: name || file.name,
    mimeType: file.type,
    data: base64,
  });
  return out.fileId;
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
