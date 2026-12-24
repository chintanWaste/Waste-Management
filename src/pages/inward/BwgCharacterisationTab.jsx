import { useMemo, useState } from "react";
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
import { saveCategoryLines, saveCharacterisation } from "../../services/inwardService";
import { date, kg, today } from "../../utils/format";
import { BWG_CHARACTERISATION, isWriteConfigured } from "../../config/driveSchema";
import CategorySheet from "./CategorySheet";
import InwardEditDialog from "./InwardEditDialog";
import { useEntryDelete } from "./useEntryDelete";

/** Stored in the sheet's BWG column when a whole day is characterised at once. */
const ALL = "ALL";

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
  const [starting, setStarting] = useState(false);

  const bwgName = useMemo(
    () => Object.fromEntries(data.bwgs.map((b) => [b.BWG_Code, b.BWG_Name])),
    [data.bwgs]
  );

  /** How a stored code reads in the table, a title or a toast. */
  const bwgLabel = (code) =>
    !code || code === ALL ? "All BWGs" : `${code} — ${bwgName[code] || "Unknown"}`;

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

  const alreadyDone = data.bwgCharacterisation.find(
    (r) =>
      r.Collection_Date === collectionDate &&
      r.Vendor_Code === bwgCode &&
      String(r.Status || "").toLowerCase() !== "deleted"
  );

  /**
   * Opening a characterisation appends a row, so the button has to be shut
   * while that is in flight. The duplicate check reads the sheet, and a read
   * straight after a write still answers with the old rows for a few seconds,
   * so a second click would not see the first one and would append again.
   */
  const open = async () => {
    if (starting) return;
    setStarting(true);
    try {
      const id = await saveCharacterisation({
        collectionDate, bwgCode,
        totalKg: selected.totalKg, bwgCount: selected.bwgs, user,
      });
      setCharacterising({ id, totalKg: selected.totalKg, bwgCode, collectionDate });
    } catch (err) {
      toast.error("Could not start the characterisation", err.message);
    } finally {
      setStarting(false);
    }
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

  const saved = useMemo(() => {
    const done = new Set(
      data.entryCategories.filter((l) => l.Source_Type === "BWG").map((l) => l.Entry_Ref_Id)
    );
    return data.bwgCharacterisation.map((r) => ({
      ...r,
      Characterisation: done.has(r.Characterisation_Id) ? "Done" : "Pending",
    }));
  }, [data.bwgCharacterisation, data.entryCategories]);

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
        title="Characterise a BWG Collection"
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
              A characterisation already saved for this BWG and date. Open it from the list
              below to edit it.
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
          <Button onClick={open} disabled={!selected || Boolean(alreadyDone) || starting}>
            <Layers size={15} aria-hidden="true" />
            {starting ? "Opening…" : "Characterise"}
          </Button>
        </div>
      </Card>

      <div style={{ marginTop: 16 }}>
        <Card title="Characterisations" flush>
          <DataTable
            rows={saved} loading={loading} error={error} onRetry={reload}
            exportName="BWG_Characterisation" emptyText="No characterisations yet"
            columns={[
              { key: "Collection_Date", header: "Date", render: (r) => date(r.Collection_Date) },
              {
                key: "Vendor_Code", header: "BWG",
                render: (r) => bwgLabel(r.Vendor_Code),
              },
              { key: "Number_Of_BWGs", header: "BWGs", align: "right" },
              { key: "Total_Collected_Kg", header: "Total", align: "right", render: (r) => kg(r.Total_Collected_Kg) },
              { key: "Characterisation", header: "Status", render: (r) => <Badge>{r.Characterisation}</Badge> },
              {
                key: "categorise", header: "", sortable: false, align: "center",
                exportValue: () => "",
                render: (r) => (
                  <div className="u-row" style={{ gap: 4, justifyContent: "center" }}>
                    {r.Characterisation === "Pending" && (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() =>
                          setCharacterising({
                            id: r.Characterisation_Id,
                            totalKg: Number(r.Total_Collected_Kg),
                            bwgCode: r.Vendor_Code,
                            collectionDate: r.Collection_Date,
                          })
                        }
                      >
                        <Layers size={13} aria-hidden="true" />
                        Categories
                      </button>
                    )}
                  </div>
                ),
              },
              rowActionsColumn({
                idKey: "Characterisation_Id",
                canWrite: isWriteConfigured(),
                busyId: removing,
                labelFor: (r) => r.Characterisation_Id,
                onView: setViewing,
                onEdit: setEditing,
                // Deleting takes the characterisation and its break-up out of
                // stock and the certificates built on it, so it is the one
                // action a supervisor cannot send for approval.
                onDelete: isAdmin ? setConfirming : undefined,
              }),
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
          onSaved={() => { setEditing(null); reload(); }}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}
