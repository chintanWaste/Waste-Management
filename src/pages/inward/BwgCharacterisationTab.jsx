import { useCallback, useMemo, useState } from "react";
import { Layers, Pencil } from "lucide-react";
import Badge from "../../components/common/Badge";
import Card from "../../components/common/Card";
import ConfirmDialog from "../../components/common/ConfirmDialog";
import DataTable from "../../components/common/DataTable";
import { SelectInput } from "../../components/common/Field";
import { Banner } from "../../components/common/States";
import Button from "../../components/common/Button";
import Modal from "../../components/common/Modal";
import RecordDetails from "../../components/common/RecordDetails";
import { rowActionsColumn } from "../../components/common/rowActions";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { useSheets } from "../../hooks/useSheets";
import {
  CHARACTERISE_WHOLE_DAY, saveCategoryLines, saveCharacterisation,
} from "../../services/inwardService";
import { date, kg, today } from "../../utils/format";
import { BWG_CHARACTERISATION, isWriteConfigured } from "../../config/driveSchema";
import CategorySheet from "./CategorySheet";
import InwardEditDialog from "./InwardEditDialog";
import { useEntryDelete } from "./useEntryDelete";

/** Stored in the sheet's BWG column when a whole day is characterised at once. */
const ALL = CHARACTERISE_WHOLE_DAY;

/**
 * BWG characterisation, by BWG, per day.
 *
 * The picker defaults to "All BWGs", so the total and the BWG count are filled
 * in for the whole day as soon as a date is chosen; picking one BWG narrows
 * them to that BWG. Which BWG a characterisation covers is written to the
 * sheet's Vendor_Code column, which is what that column now holds.
 */
export default function BwgCharacterisationTab() {
  const { user, isAdmin } = useAuth();
  const toast = useToast();
  const { data, loading, error, reload } = useSheets([
    "bwgs", "inwardBwg", "bwgCharacterisation", "entryCategories",
  ]);

  const [collectionDate, setCollectionDate] = useState(today());
  const [bwgCode, setBwgCode] = useState(ALL);
  const [characterising, setCharacterising] = useState(null);
  const [editing, setEditing] = useState(null);
  const [viewing, setViewing] = useState(null);
  // The BWG whose categorisation is being opened, so the one button that was
  // pressed says so — the form's and the table's share this.
  const [starting, setStarting] = useState("");

  const bwgName = useMemo(
    () => Object.fromEntries(data.bwgs.map((b) => [b.BWG_Code, b.BWG_Name])),
    [data.bwgs]
  );

  /** How a stored code reads in the table, a title or a toast. */
  const bwgLabel = useCallback(
    (code) => (!code || code === ALL ? "All BWGs" : `${code} — ${bwgName[code] || "Unknown"}`),
    [bwgName]
  );

  const entryLabel = (row) =>
    `${row.Characterisation_Id} — ${bwgLabel(row.Vendor_Code)} on ${date(row.Collection_Date)}`;

  const { confirming, setConfirming, removing, confirmDelete } = useEntryDelete({
    tab: BWG_CHARACTERISATION,
    labelFor: entryLabel,
    onDone: reload,
  });

  const liveRows = useMemo(
    () => data.inwardBwg.filter((r) => String(r.Status || "").toLowerCase() !== "deleted"),
    [data.inwardBwg]
  );

  /**
   * BWGs that had collection on the chosen date, each with its own total.
   *
   * A BWG left at 0 kg was visited and weighed nothing, so it is not counted as
   * a BWG contributing to the day: seven rows with one of them empty is six
   * BWGs. It stays in the dropdown, so its zero can still be characterised on
   * its own if that is ever wanted.
   */
  const bwgsOnDate = useMemo(() => {
    const totals = new Map();
    for (const row of liveRows) {
      if (row.Collection_Date !== collectionDate || !row.BWG_Code) continue;
      if (!totals.has(row.BWG_Code)) {
        totals.set(row.BWG_Code, { code: row.BWG_Code, totalKg: 0, bwgs: 1, areas: new Set() });
      }
      const entry = totals.get(row.BWG_Code);
      entry.totalKg += Number(row.Waste_Collected_Kg) || 0;
      entry.areas.add(row.Area);
    }
    for (const entry of totals.values()) entry.bwgs = entry.totalKg > 0 ? 1 : 0;
    return [...totals.values()];
  }, [liveRows, collectionDate]);

  /**
   * "All BWGs" rolls the day up into one figure; Number of BWGs then counts the
   * distinct BWGs behind it, not the daily rows.
   */
  const wholeDay = useMemo(() => {
    if (!bwgsOnDate.length) return null;
    const areas = new Set();
    for (const b of bwgsOnDate) for (const a of b.areas) areas.add(a);
    return {
      code: ALL,
      totalKg: bwgsOnDate.reduce((sum, b) => sum + b.totalKg, 0),
      bwgs: bwgsOnDate.filter((b) => b.totalKg > 0).length,
      areas,
    };
  }, [bwgsOnDate]);

  const selected =
    bwgCode === ALL ? wholeDay : bwgsOnDate.find((b) => b.code === bwgCode) || null;

  /** Live characterisations of the chosen date, by the BWG each covers. */
  const openOnDate = useMemo(() => {
    const byBwg = new Map();
    for (const r of data.bwgCharacterisation) {
      if (r.Collection_Date !== collectionDate) continue;
      if (String(r.Status || "").toLowerCase() === "deleted") continue;
      byBwg.set(r.Vendor_Code, r);
    }
    return byBwg;
  }, [data.bwgCharacterisation, collectionDate]);

  /**
   * Whether the chosen BWG — or the whole day — is already open for
   * categorisation, so the button is shut rather than filing a second record
   * for waste that is already covered.
   *
   * Recording a BWG daily entry now opens each of its BWGs by itself, so the
   * day is accounted for without any "All BWGs" record existing. Rolling it up
   * into one on top of those would count the same kilos twice.
   */
  const everyBwgOpen =
    bwgsOnDate.some((b) => b.totalKg > 0) &&
    bwgsOnDate.every((b) => b.totalKg === 0 || openOnDate.has(b.code));

  const alreadyDone =
    openOnDate.get(bwgCode) || (bwgCode === ALL && everyBwgOpen) || null;

  /**
   * Opening a characterisation appends a row, so the button has to be shut
   * while that is in flight. The duplicate check reads the sheet, and a read
   * straight after a write still answers with the old rows for a few seconds,
   * so a second click would not see the first one and would append again.
   */
  const start = async ({ code, totalKg, bwgCount }) => {
    if (starting) return;
    setStarting(code);
    try {
      const id = await saveCharacterisation({
        collectionDate, bwgCode: code, totalKg, bwgCount, user,
      });
      setCharacterising({ id, totalKg, bwgCode: code, collectionDate });
    } catch (err) {
      toast.error("Could not start the categorisation", err.message);
    } finally {
      setStarting("");
    }
  };

  /**
   * Open a row's categorisation sheet, filing the record first if the BWG has
   * none. Collection recorded before characterisations were opened on save has
   * no record behind it, and a day whose record was deleted has none either,
   * so the table has to be able to file one rather than sending the user back
   * up to the form.
   */
  const categorise = (row) => {
    if (row.record) {
      setCharacterising({
        id: row.record.Characterisation_Id,
        totalKg: Number(row.record.Total_Collected_Kg),
        bwgCode: row.record.Vendor_Code,
        collectionDate: row.record.Collection_Date,
      });
      return;
    }
    start({ code: row.BWG_Code, totalKg: row.Collected_Kg, bwgCount: 1 });
  };

  const submitCategories = async (lines) => {
    await saveCategoryLines({
      sourceType: "BWG",
      entryRefId: characterising.id,
      collectionDate: characterising.collectionDate,
      lines, user,
    });
    toast.success(
      "Characterisation submitted",
      `${bwgLabel(characterising.bwgCode)} on ${date(characterising.collectionDate)} is now categorised.`
    );
    setCharacterising(null);
    reload();
  };

  /**
   * One row per BWG collected on the chosen date, carrying whatever has been
   * categorised for it.
   *
   * The table used to list only saved categorisations, so a day whose
   * collection was recorded but not yet broken down showed nothing at all and
   * looked as though the data had been lost. The collection is what the day
   * actually holds, so that is what the table lists; the categorisation is a
   * status on it.
   *
   * Records left over from the vendor-based flow, and whole-day "All BWGs"
   * records, match no BWG of the day. They are added at the end rather than
   * dropped, so they stay visible and can still be opened or deleted.
   */
  const saved = useMemo(() => {
    const done = new Set(
      data.entryCategories.filter((l) => l.Source_Type === "BWG").map((l) => l.Entry_Ref_Id)
    );

    const statusOf = (record) => {
      if (!record) return "Not categorised";
      return done.has(record.Characterisation_Id) ? "Done" : "Pending";
    };

    const rows = bwgsOnDate
      .filter((b) => bwgCode === ALL || b.code === bwgCode)
      .map((b) => ({
        id: b.code,
        Collection_Date: collectionDate,
        BWG_Code: b.code,
        BWG: bwgLabel(b.code),
        Collected_Kg: b.totalKg,
        Status: statusOf(openOnDate.get(b.code)),
        record: openOnDate.get(b.code) || null,
      }));

    const matched = new Set(bwgsOnDate.map((b) => b.code));
    for (const r of openOnDate.values()) {
      if (matched.has(r.Vendor_Code)) continue;
      if (bwgCode !== ALL && r.Vendor_Code !== bwgCode) continue;
      rows.push({
        id: r.Characterisation_Id + r.Created_On,
        Collection_Date: r.Collection_Date,
        BWG_Code: r.Vendor_Code,
        BWG: bwgLabel(r.Vendor_Code),
        Collected_Kg: Number(r.Total_Collected_Kg) || 0,
        Status: statusOf(r),
        record: r,
      });
    }

    return rows;
  }, [openOnDate, data.entryCategories, bwgsOnDate, collectionDate, bwgCode, bwgLabel]);

  /**
   * The View / Edit / Delete buttons, borrowed from the shared column so this
   * table reads like every other directory.
   *
   * They act on the characterisation record, so a BWG that has none yet shows
   * them disabled rather than empty: there is nothing to view or delete until
   * its categorisation has been opened from the same row.
   */
  const actions = rowActionsColumn({
    idKey: "Characterisation_Id",
    canWrite: isWriteConfigured(),
    busyId: removing,
    labelFor: (r) => r.Characterisation_Id,
    rowNotReady: (r) =>
      r.Characterisation_Id ? "" : "Categorise this BWG first — it has no record yet",
    onView: setViewing,
    onEdit: setEditing,
    // Deleting takes the categorisation and its break-up out of stock and the
    // certificates built on it, so it is the one action a supervisor cannot
    // send for approval.
    onDelete: isAdmin ? setConfirming : undefined,
  });

  if (characterising) {
    return (
      <CategorySheet
        title="Categories of Waste"
        subtitle={`${bwgLabel(characterising.bwgCode)} · ${date(characterising.collectionDate)} · total ${kg(characterising.totalKg)}`}
        totalKg={characterising.totalKg}
        onSubmit={submitCategories}
        onCancel={() => setCharacterising(null)}
      />
    );
  }

  return (
    <>
      <Card
        title="Categorisation a BWG Collection"
        subtitle="Break a day of BWG collection into waste categories"
      >
        <div className="formgrid">
          <div className="field">
            <label className="field__label">Collection date<span className="req">*</span></label>
            <input
              type="date" className="input" max={today()}
              value={collectionDate}
              onChange={(e) => { setCollectionDate(e.target.value); setBwgCode(ALL); }}
            />
          </div>

          <SelectInput
            label="BWG" required value={bwgCode}
            onChange={(e) => setBwgCode(e.target.value)}
            options={[
              { value: ALL, label: "All BWGs" },
              ...bwgsOnDate.map((b) => ({
                value: b.code, label: `${b.code} — ${bwgName[b.code] || "Unknown"}`,
              })),
            ]}
            placeholder={bwgsOnDate.length ? "Choose a BWG…" : "No BWG collected that day"}
            hint="Only BWGs with collection on this date"
          />

          <div className="field">
            <label className="field__label">Total collected</label>
            <input className="input" value={selected ? kg(selected.totalKg) : "—"} disabled />
            <span className="field__hint">Sum across all areas, calculated automatically</span>
          </div>

          <div className="field">
            <label className="field__label">Number of BWGs</label>
            <input className="input" value={selected ? selected.bwgs : "—"} disabled />
            <span className="field__hint">
              {selected ? `Areas: ${[...selected.areas].join(", ")}` : "Contributing to the total"}
            </span>
          </div>
        </div>

        {bwgsOnDate.length === 0 && (
          <div style={{ marginTop: 14 }}>
            <Banner tone="warn">
              No BWG daily entry has been submitted for {date(collectionDate)}. Record the day's
              BWG collection first — the total here is calculated from it.
            </Banner>
          </div>
        )}

        {alreadyDone && (
          <div style={{ marginTop: 14 }}>
            <Banner tone="info">
              {bwgCode === ALL
                ? "Every BWG collected on this date is already open for categorisation — " +
                  "recording the daily entry opens them. Use Categories in the list below to " +
                  "break one down."
                : "A characterisation already saved for this BWG and date. Open it from the " +
                  "list below to edit it."}
            </Banner>
          </div>
        )}

        {selected && !alreadyDone && (
          <Banner tone="info" >
            Make sure every area's BWG daily collection for {date(collectionDate)} has been
            submitted — the total above is calculated from those entries.
          </Banner>
        )}

        <div className="formactions">
          <Button
            onClick={() =>
              start({ code: bwgCode, totalKg: selected.totalKg, bwgCount: selected.bwgs })
            }
            disabled={!selected || Boolean(alreadyDone) || Boolean(starting)}
          >
            <Layers size={15} aria-hidden="true" />
            {starting ? "Opening…" : "Characterise"}
          </Button>
        </div>
      </Card>

      <div style={{ marginTop: 16 }}>
        <Card
          title="BWG Collection on This Date"
          subtitle={`${date(collectionDate)} \u00b7 ${bwgLabel(bwgCode)}`}
          flush
        >
          <DataTable
            rows={saved} loading={loading} error={error} onRetry={reload}
            exportName="BWG_Categorisation"
            emptyText={`No BWG collection recorded for ${date(collectionDate)}`}
            columns={[
              { key: "Collection_Date", header: "Date", render: (r) => date(r.Collection_Date) },
              { key: "BWG", header: "BWG" },
              {
                key: "Collected_Kg", header: "Collected", align: "right",
                render: (r) => kg(r.Collected_Kg),
              },
              { key: "Status", header: "Status", render: (r) => <Badge>{r.Status}</Badge> },
              {
                key: "categorise", header: "", sortable: false, align: "center",
                exportValue: () => "",
                render: (r) => (
                  <div className="u-row" style={{ gap: 4, justifyContent: "center" }}>
                    {r.Status !== "Done" && (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() => categorise(r)}
                        disabled={Boolean(starting) || r.Collected_Kg <= 0}
                        title={
                          r.Collected_Kg <= 0
                            ? "Nothing was collected from this BWG on this date"
                            : `Categorise ${r.BWG}`
                        }
                      >
                        <Layers size={13} aria-hidden="true" />
                        {starting === r.BWG_Code ? "Opening…" : "Categorise"}
                      </button>
                    )}
                  </div>
                ),
              },
              {
                // The buttons work on the characterisation record; a row
                // without one passes itself instead, which carries no
                // Characterisation_Id and so comes out disabled.
                ...actions,
                render: (r) => actions.render(r.record || r),
              },
            ]}
          />
        </Card>
      </div>

      <Modal
        open={Boolean(viewing)}
        title={viewing?.Characterisation_Id || ""}
        subtitle={
          viewing ? `${bwgLabel(viewing.Vendor_Code)} on ${date(viewing.Collection_Date)}` : ""
        }
        onClose={() => setViewing(null)}
      >
        <RecordDetails
          tab={BWG_CHARACTERISATION.tab}
          row={viewing}
          hide={["Characterisation_Id"]}
        />
        <div className="formactions">
          <Button variant="secondary" onClick={() => setViewing(null)}>Close</Button>
          {viewing && isWriteConfigured() && (
            <Button onClick={() => { setEditing(viewing); setViewing(null); }}>
              <Pencil size={14} aria-hidden="true" />
              Edit
            </Button>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirming)}
        title="Delete this characterisation?"
        subtitle={confirming ? entryLabel(confirming) : ""}
        message={
          confirming
            ? `${kg(confirming.Total_Collected_Kg)} and its category break-up will be ` +
              "removed from the sheet. The BWG daily entries it was built from stay as " +
              "they are, so the day can be characterised again."
            : ""
        }
        note="A full copy is archived to Deleted_Items before the rows are removed, so it can still be restored."
        confirmLabel="Delete characterisation"
        busy={Boolean(removing)}
        busyText="Deleting and archiving…"
        onConfirm={confirmDelete}
        onCancel={() => setConfirming(null)}
      />

      {editing && (
        <InwardEditDialog
          key={editing.Characterisation_Id}
          open
          tab={BWG_CHARACTERISATION}
          row={editing}
          quantityField="Total_Collected_Kg"
          label={`${bwgLabel(editing.Vendor_Code)} on ${date(editing.Collection_Date)}`}
          categorised
          // What this characterisation is already broken into, so a re-entry
          // starts from it rather than from an empty sheet.
          savedCategories={data.entryCategories.filter(
            (l) =>
              l.Source_Type === "BWG" &&
              String(l.Entry_Ref_Id) === String(editing.Characterisation_Id)
          )}
          onSaved={() => { setEditing(null); reload(); }}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}
