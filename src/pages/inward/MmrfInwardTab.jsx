import { useMemo, useState } from "react";
import Badge from "../../components/common/Badge";
import Button from "../../components/common/Button";
import Card from "../../components/common/Card";
import ConfirmDialog from "../../components/common/ConfirmDialog";
import DataTable from "../../components/common/DataTable";
import { SelectInput } from "../../components/common/Field";
import { rowActionsColumn } from "../../components/common/rowActions";
import { Banner, EmptyState } from "../../components/common/States";
import { SETTING } from "../../config/appConfig";
import { INWARD_MMRF, isWriteConfigured } from "../../config/driveSchema";
import { useAuth } from "../../context/AuthContext";
import { useSettings } from "../../context/SettingsContext";
import { useToast } from "../../context/ToastContext";
import { active, useSheets } from "../../hooks/useSheets";
import { useUserNames } from "../../hooks/useUserNames";
import { deleteInwardBatch, saveMmrfInward } from "../../services/inwardService";
import { date, kg, num } from "../../utils/format";
import BatchEntryDialog from "./BatchEntryDialog";
import { useCollectionDate } from "./useCollectionDate";

/**
 * Section 12.2 — MMRF inward.
 *
 * One entry per MMRF per date, recorded as a total: no photos, and not
 * tracked for certificates. The total is broken into waste categories
 * afterwards, on the MMRF Categorisation tab, the same two-step shape BWG
 * has — so this tab shows only whether that has been done, and the break-up
 * itself is entered there.
 */
export default function MmrfInwardTab() {
  const { user, isAdmin } = useAuth();
  const { list } = useSettings();
  const toast = useToast();
  const { data, loading, error, reload } = useSheets(["mmrfs", "inwardMmrf", "entryCategories"]);
  const { nameOf } = useUserNames(); // the entry stores a User_Id, not a name

  const [area, setArea] = useState("");
  const { value: collectionDate, setValue: setCollectionDate, max, min, error: dateError } =
    useCollectionDate();
  const [amounts, setAmounts] = useState({});
  const [saving, setSaving] = useState(false);

  // One saved entry at a time: viewed, edited or about to be deleted.
  const [viewing, setViewing] = useState(null);
  const [editing, setEditing] = useState(null);
  const [confirming, setConfirming] = useState(null);
  const [removing, setRemoving] = useState("");

  const centres = useMemo(
    () => active(data.mmrfs).filter((m) => !area || m.Area === area),
    [data.mmrfs, area]
  );

  const existing = useMemo(
    () =>
      data.inwardMmrf.find(
        (r) => r.Collection_Date === collectionDate && r.Area === area
      ),
    [data.inwardMmrf, collectionDate, area]
  );

  const total = centres.reduce((sum, m) => sum + (Number(amounts[m.MMRF_Code]) || 0), 0);
  // One figure is enough to submit: a centre left blank is recorded as 0, so
  // the entry can be made without typing a zero into every row.
  const anyFilled =
    centres.length > 0 &&
    centres.some((m) => amounts[m.MMRF_Code] !== undefined && String(amounts[m.MMRF_Code]).trim() !== "");
  const canSave = Boolean(area) && Boolean(collectionDate) && !dateError && anyFilled && !existing;

  const submit = async () => {
    setSaving(true);
    try {
      const lines = centres.map((m) => ({
        code: m.MMRF_Code,
        kg: Number(amounts[m.MMRF_Code]) || 0,
      }));
      await saveMmrfInward({ collectionDate, area, lines, user });
      toast.success(`${area} entry saved`, `${kg(total)} across ${lines.length} centres on ${date(collectionDate)}.`);
      setAmounts({});
      reload();
    } catch (err) {
      toast.error("Could not save the entry", err.message);
    } finally {
      setSaving(false);
    }
  };

  // A centre that has since been deleted still has to show as something in a
  // saved entry, so the code it was recorded under stands in for the name.
  const centreName = (code) =>
    data.mmrfs.find((m) => m.MMRF_Code === code)?.MMRF_Name || "";

  const confirmDelete = async () => {
    const entry = confirming;
    if (!entry) return;

    setRemoving(entry.id);
    try {
      await deleteInwardBatch({
        tab: INWARD_MMRF,
        rows: entry.rows,
        label: `${entry.Area} ${entry.Collection_Date}`,
        user,
        // The break-up is filed against the batch, so it goes with it.
        sourceType: "MMRF",
        entryRefId: entry.id,
      });
      setConfirming(null);
      toast.success(
        "Entry deleted",
        `${entry.Area} on ${date(entry.Collection_Date)} has been removed and archived.`
      );
      reload();
    } catch (err) {
      toast.error("Could not delete the entry", err.message);
    } finally {
      setRemoving("");
    }
  };

  // The saved-entries list groups the per-MMRF rows back into one row per area and date.
  const savedEntries = useMemo(() => {
    const byBatch = new Map();
    for (const row of data.inwardMmrf) {
      if (String(row.Status || "").toLowerCase() === "deleted") continue;
      const key = row.Batch_Id || `${row.Area}-${row.Collection_Date}`;
      if (!byBatch.has(key)) {
        byBatch.set(key, {
          id: key, Collection_Date: row.Collection_Date, Area: row.Area,
          Total_Kg: 0, Centres: 0, Created_By: row.Created_By, Status: row.Status || "Active",
          // Kept with the entry so View, Edit and Delete can work on the rows
          // the entry was actually made of.
          rows: [],
        });
      }
      const entry = byBatch.get(key);
      entry.Total_Kg += Number(row.Waste_Collected_Kg) || 0;
      entry.Centres += 1;
      entry.rows.push(row);
    }

    /*
     * Whether the batch has been broken into categories on the MMRF
     * Categorisation tab. Read off the lines themselves rather than a status
     * column, because the lines are what stock and the reports actually count
     * — a column could say Done while the break-up had been removed.
     */
    const categorised = new Set(
      data.entryCategories
        .filter((l) => l.Source_Type === "MMRF")
        .map((l) => String(l.Entry_Ref_Id))
    );

    return [...byBatch.values()]
      .map((e) => ({
        ...e,
        Categorisation: categorised.has(String(e.id)) ? "Done" : "Pending",
      }))
      .sort((a, b) => String(b.Collection_Date).localeCompare(String(a.Collection_Date)));
  }, [data.inwardMmrf, data.entryCategories]);

  return (
    <>
      <Card title="Record MMRF Collection" subtitle="One entry per area per date — all centres of the area together">
        <div className="formgrid">
          <div className="field">
            <label className="field__label">Waste collection date<span className="req">*</span></label>
            <input
              type="date" className={`input ${dateError ? "input--error" : ""}`}
              value={collectionDate} min={min} max={max}
              onChange={(e) => setCollectionDate(e.target.value)}
            />
            {dateError && <span className="field__error">{dateError}</span>}
          </div>

          <SelectInput
            label="Area" required value={area}
            onChange={(e) => { setArea(e.target.value); setAmounts({}); }}
            options={list(SETTING.areas)}
          />

          <div className="field">
            <label className="field__label">Total waste collected</label>
            <input className="input" value={kg(total)} disabled />
            <span className="field__hint">Calculated from the table below</span>
          </div>
        </div>

        {existing && (
          <div style={{ marginTop: 14 }}>
            <Banner tone="warn">
              An entry already saved for {area} on {date(collectionDate)}. Open it from the
              list below to edit it rather than creating a duplicate.
            </Banner>
          </div>
        )}

        {!area ? (
          <EmptyState title="Choose an Area" text="The active centres of that area will be listed here." />
        ) : centres.length === 0 ? (
          /*
           * An MMRF entry is one row per centre, so with no centre in the area
           * there is nothing to weigh against and no total to calculate. The
           * area list is fixed by the specification (MCD, NDMC, Others), so an
           * area can perfectly well have no centre yet — say where one is
           * added rather than leaving a dead end.
           */
          <EmptyState
            title="No Active Centres"
            text={
              `No MMRF / RRR Centre is active in ${area}, so there is nothing to record ` +
              "a weight against. Add one under Onboarding > MMRF / RRR Centres, or " +
              "choose another area."
            }
          />
        ) : (
          <div className="tablewrap" style={{ marginTop: 16 }}>
            <table className="table">
              <thead>
                <tr>
                  <th>MMRF name</th>
                  <th>Capacity</th>
                  <th style={{ width: 190 }}>Waste collected (kg)</th>
                </tr>
              </thead>
              <tbody>
                {centres.map((m) => (
                  <tr key={m.MMRF_Code}>
                    <td>
                      <span className="table__code">{m.MMRF_Code}</span> {m.MMRF_Name}
                    </td>
                    <td className="u-muted u-small">
                      {m.Capacity_Kg_Per_Day ? `${num(m.Capacity_Kg_Per_Day, 0)} kg/day` : "—"}
                    </td>
                    <td>
                      <input
                        type="number" min="0" step="0.01" className="input"
                        style={{ textAlign: "right" }} placeholder="0"
                        value={amounts[m.MMRF_Code] ?? ""}
                        onChange={(e) => setAmounts((a) => ({ ...a, [m.MMRF_Code]: e.target.value }))}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {area && centres.length > 0 && (
          <div className="formactions">
            <span className="u-small u-muted u-grow">
              A centre left blank is recorded as 0. Fill at least one row to submit.
            </span>
            <Button onClick={submit} disabled={!canSave || saving}>
              {saving ? "Saving…" : "Submit entry"}
            </Button>
          </div>
        )}
      </Card>

      <div style={{ marginTop: 16 }}>
        <Card title="Saved Entries" flush>
          <DataTable
            rows={savedEntries} loading={loading} error={error} onRetry={reload}
            exportName="Inward_MMRF" emptyText="No MMRF entries yet"
            columns={[
              {
                key: "Collection_Date", header: "Waste collection date",
                render: (r) => date(r.Collection_Date),
              },
              { key: "Area", header: "Area" },
              {
                key: "Total_Kg", header: "Total waste collected", align: "right",
                render: (r) => kg(r.Total_Kg),
              },
              {
                key: "Created_By", header: "Entered by",
                // The sheet keeps the User_Id so a rename never rewrites
                // history; the reader wants the person.
                render: (r) => nameOf(r.Created_By) || "—",
                exportValue: (r) => nameOf(r.Created_By),
              },
              {
                key: "Categorisation", header: "Categories",
                render: (r) => <Badge>{r.Categorisation}</Badge>,
              },
              rowActionsColumn({
                idKey: "id",
                canWrite: isWriteConfigured(),
                busyId: removing,
                labelFor: (r) => `${r.Area} on ${date(r.Collection_Date)}`,
                onView: setViewing,
                // An MMRF entry is a whole area's figures in one row per
                // centre, so correcting it is a Super Admin's job rather than
                // something a supervisor sends for approval piece by piece.
                onEdit: isAdmin ? setEditing : undefined,
                onDelete: isAdmin ? setConfirming : undefined,
              }),
            ]}
          />
        </Card>
      </div>

      {(viewing || editing) && (
        <BatchEntryDialog
          key={(viewing || editing).id}
          open
          tab={INWARD_MMRF}
          entry={viewing || editing}
          rows={(viewing || editing).rows}
          quantityField="Waste_Collected_Kg"
          codeField="MMRF_Code"
          codeHeader="MMRF name"
          nameFor={(row) => centreName(row.MMRF_Code)}
          readOnly={Boolean(viewing)}
          onSaved={() => { setEditing(null); reload(); }}
          onClose={() => { setViewing(null); setEditing(null); }}
        />
      )}

      <ConfirmDialog
        open={Boolean(confirming)}
        title="Delete this entry?"
        subtitle={
          confirming ? `${confirming.Area} · ${date(confirming.Collection_Date)}` : ""
        }
        message={
          confirming
            ? `All ${confirming.Centres} centre ${confirming.Centres === 1 ? "row" : "rows"} ` +
              `of this entry (${kg(confirming.Total_Kg)}) will be removed from the sheet, ` +
              "and the waste will no longer count towards stock or reports."
            : ""
        }
        note="A full copy of every row is archived to Deleted_Items before it is removed, so the entry can still be restored."
        confirmLabel="Delete entry"
        busy={Boolean(removing)}
        busyText="Deleting and archiving…"
        onConfirm={confirmDelete}
        onCancel={() => setConfirming(null)}
      />
    </>
  );
}
