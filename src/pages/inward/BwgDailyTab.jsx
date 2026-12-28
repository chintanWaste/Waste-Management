import { useMemo, useState } from "react";
import Badge from "../../components/common/Badge";
import Button from "../../components/common/Button";
import Card from "../../components/common/Card";
import ConfirmDialog from "../../components/common/ConfirmDialog";
import DataTable from "../../components/common/DataTable";
import PhotoThumbs, { photoLinks } from "../../components/common/PhotoThumbs";
import { SelectInput } from "../../components/common/Field";
import { rowActionsColumn } from "../../components/common/rowActions";
import { Banner, EmptyState } from "../../components/common/States";
import { SETTING } from "../../config/appConfig";
import { INWARD_BWG, isWriteConfigured } from "../../config/driveSchema";
import { useAuth } from "../../context/AuthContext";
import { useSettings } from "../../context/SettingsContext";
import { useToast } from "../../context/ToastContext";
import { active, useSheets } from "../../hooks/useSheets";
import { deleteInwardBatch, saveBwgInward } from "../../services/inwardService";
import { vendorOnDate } from "../../services/linkageService";
import { date, kg, parseDate } from "../../utils/format";
import BatchEntryDialog from "./BatchEntryDialog";
import { useCollectionDate } from "./useCollectionDate";

/**
 * Section 12.5 — BWG daily inward.
 *
 * Lists every BWG of the area that is active, linked to a vendor, and onboarded
 * on or before the date. Submit is enabled only when every row has a value;
 * users enter 0 for a BWG with no collection that day. There is no draft.
 */
export default function BwgDailyTab() {
  const { user, isAdmin } = useAuth();
  const { list } = useSettings();
  const toast = useToast();
  const { data, loading, error, reload } = useSheets(["bwgs", "vendors", "linkage", "inwardBwg"]);

  const [area, setArea] = useState("");
  const { value: collectionDate, setValue: setCollectionDate, min, max, error: dateError } =
    useCollectionDate();
  const [amounts, setAmounts] = useState({});
  const [saving, setSaving] = useState(false);

  // One saved entry at a time: viewed, edited or about to be deleted.
  const [viewing, setViewing] = useState(null);
  const [editing, setEditing] = useState(null);
  const [confirming, setConfirming] = useState(null);
  const [removing, setRemoving] = useState("");

  const vendorName = useMemo(
    () => Object.fromEntries(data.vendors.map((v) => [v.Vendor_Code, v.Vendor_Name])),
    [data.vendors]
  );

  /** Vendors still in service; a link to a deactivated one does not count. */
  const vendorIsActive = useMemo(
    () => new Set(active(data.vendors).map((v) => v.Vendor_Code)),
    [data.vendors]
  );

  /** Active BWGs of the area, onboarded on or before the date. */
  const onboarded = useMemo(() => {
    if (!area || !collectionDate) return [];
    const when = parseDate(collectionDate);

    return active(data.bwgs)
      .filter((b) => b.Area === area)
      .filter((b) => {
        const start = parseDate(b.Onboarding_Date);
        return start && start <= when;
      });
  }, [data.bwgs, area, collectionDate]);

  /** Of those, the ones linked that day to a vendor who is still active. */
  const eligible = useMemo(
    () =>
      onboarded
        .map((b) => ({ ...b, vendorCode: vendorOnDate(data.linkage, b.BWG_Code, collectionDate) }))
        .filter((b) => b.vendorCode && vendorIsActive.has(b.vendorCode)),
    [onboarded, data.linkage, collectionDate, vendorIsActive]
  );

  const skipped = onboarded.length - eligible.length;

  const existing = data.inwardBwg.find(
    (r) =>
      String(r.Status || "").toLowerCase() !== "deleted" &&
      r.Collection_Date === collectionDate && r.Area === area
  );

  const total = eligible.reduce((sum, b) => sum + (Number(amounts[b.BWG_Code]) || 0), 0);
  // One figure is enough to submit: a BWG left blank is recorded as 0, so the
  // entry can be made without typing a zero into every row.
  const anyFilled =
    eligible.length > 0 &&
    eligible.some((b) => amounts[b.BWG_Code] !== undefined && String(amounts[b.BWG_Code]).trim() !== "");
  const canSave = anyFilled && !dateError && !existing;

  const submit = async () => {
    setSaving(true);
    try {
      const lines = eligible.map((b) => ({
        bwgCode: b.BWG_Code,
        vendorCode: b.vendorCode,
        kg: Number(amounts[b.BWG_Code]) || 0,
      }));
      const { characterisations, characterisationError } =
        await saveBwgInward({ collectionDate, area, lines, user });

      toast.success(
        `${area} entry saved`,
        `${kg(total)} across ${lines.length} BWGs on ${date(collectionDate)}.` +
          (characterisations
            ? ` ${characterisations} ${characterisations === 1 ? "BWG is" : "BWGs are"} ` +
              "now waiting on the BWG Characterisation tab."
            : "")
      );

      // The collection is saved either way; the categorisation can still be
      // opened by hand from the characterisation tab, so say so rather than
      // leaving a silent gap.
      if (characterisationError) {
        toast.error(
          "Characterisations not opened",
          `${characterisationError} The entry is saved — open each BWG from the ` +
            "BWG Characterisation tab instead."
        );
      }
      setAmounts({});
      reload();
    } catch (err) {
      toast.error("Could not save the entry", err.message);
    } finally {
      setSaving(false);
    }
  };

  // A BWG that has since been deleted still has to show as something in a
  // saved entry, so the code it was recorded under stands in for the name.
  const bwgName = (code) =>
    data.bwgs.find((b) => b.BWG_Code === code)?.BWG_Name || "";

  const confirmDelete = async () => {
    const entry = confirming;
    if (!entry) return;

    setRemoving(entry.id);
    try {
      await deleteInwardBatch({
        tab: INWARD_BWG,
        rows: entry.rows,
        label: `${entry.Area} ${entry.Collection_Date}`,
        user,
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

  const savedEntries = useMemo(() => {
    const byBatch = new Map();
    for (const row of data.inwardBwg) {
      if (String(row.Status || "").toLowerCase() === "deleted") continue;
      const key = row.Batch_Id || `${row.Area}-${row.Collection_Date}`;
      if (!byBatch.has(key)) {
        byBatch.set(key, {
          id: key, Collection_Date: row.Collection_Date, Area: row.Area,
          Total_Kg: 0, BWGs: 0, Status: row.Status || "Active",
          // Entries made before the photo was dropped carry one per batch,
          // on every row of it.
          Photo_File_Id: row.Photo_File_Id || "",
          // Kept with the entry so View, Edit and Delete can work on the rows
          // the entry was actually made of.
          rows: [],
        });
      }
      const entry = byBatch.get(key);
      entry.Total_Kg += Number(row.Waste_Collected_Kg) || 0;
      entry.BWGs += 1;
      entry.rows.push(row);
    }
    return [...byBatch.values()].sort((a, b) =>
      String(b.Collection_Date).localeCompare(String(a.Collection_Date))
    );
  }, [data.inwardBwg]);

  return (
    <>
      <Card title="Record BWG Collection" subtitle="All BWGs of an area, for one date, submitted together">
        <div className="formgrid">
          <div className="field">
            <label className="field__label">Collection date<span className="req">*</span></label>
            <input
              type="date" className={`input ${dateError ? "input--error" : ""}`}
              value={collectionDate} min={min} max={max}
              onChange={(e) => { setCollectionDate(e.target.value); setAmounts({}); }}
            />
            {dateError && <span className="field__error">{dateError}</span>}
          </div>

          <SelectInput
            label="Area" required value={area}
            onChange={(e) => { setArea(e.target.value); setAmounts({}); }}
            options={list(SETTING.areas)}
          />

          <div className="field">
            <label className="field__label">Total for the area</label>
            <input className="input" value={kg(total)} disabled />
          </div>
        </div>

        {existing && (
          <div style={{ marginTop: 14 }}>
            <Banner tone="warn">
              An entry already saved for {area} on {date(collectionDate)}. Open it from the list
              below to edit it.
            </Banner>
          </div>
        )}

        {skipped > 0 && (
          <div style={{ marginTop: 14 }}>
            <Banner tone="warn">
              {skipped} BWG{skipped === 1 ? " is" : "s are"} not listed because they had no active
              linked vendor on this date — either none was linked, or the linked vendor has been
              deactivated. Link them to an active vendor on the BWG–Vendor linkage page first.
            </Banner>
          </div>
        )}

        {!area ? (
          <EmptyState title="Choose an Area" text="The BWGs collected in that area will be listed here." />
        ) : eligible.length === 0 ? (
          <EmptyState
            title="No BWGs to Record"
            text={`No active, vendor-linked BWG in ${area} was onboarded on or before ${date(collectionDate)}.`}
          />
        ) : (
          <>
            <div className="tablewrap" style={{ marginTop: 16 }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>BWG code</th>
                    <th>BWG name</th>
                    <th>Vendor on this date</th>
                    <th style={{ width: 180 }}>Waste collected (kg)</th>
                  </tr>
                </thead>
                <tbody>
                  {eligible.map((b) => (
                    <tr key={b.BWG_Code}>
                      <td><span className="table__code">{b.BWG_Code}</span></td>
                      <td>{b.BWG_Name}</td>
                      <td className="u-small">
                        {b.vendorCode} — {vendorName[b.vendorCode] || "Unknown"}
                      </td>
                      <td>
                        <input
                          type="number" min="0" step="0.01" className="input"
                          style={{ textAlign: "right" }} placeholder="0"
                          value={amounts[b.BWG_Code] ?? ""}
                          onChange={(e) => setAmounts((a) => ({ ...a, [b.BWG_Code]: e.target.value }))}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="formactions">
              <span className="u-small u-muted u-grow">
                A BWG left blank is recorded as 0. Fill at least one row to submit — there is
                no draft, so submit once the figures are available.
              </span>
              <Button onClick={submit} disabled={!canSave || saving}>
                {saving ? "Saving…" : "Submit entry"}
              </Button>
            </div>
          </>
        )}
      </Card>

      <div style={{ marginTop: 16 }}>
        <Card title="Inward Directory" flush>
          <DataTable
            rows={savedEntries} loading={loading} error={error} onRetry={reload}
            exportName="Inward_BWG" emptyText="No BWG entries yet"
            columns={[
              { key: "Collection_Date", header: "Date", render: (r) => date(r.Collection_Date) },
              { key: "Area", header: "Area" },
              { key: "BWGs", header: "BWGs", align: "right" },
              { key: "Total_Kg", header: "Total", align: "right", render: (r) => kg(r.Total_Kg) },
              {
                key: "Photo_File_Id", header: "Photos", sortable: false,
                exportValue: (r) => photoLinks(r.Photo_File_Id),
                render: (r) => <PhotoThumbs value={r.Photo_File_Id} />,
              },
              { key: "Status", header: "Status", render: (r) => <Badge>{r.Status}</Badge> },
              rowActionsColumn({
                idKey: "id",
                canWrite: isWriteConfigured(),
                busyId: removing,
                labelFor: (r) => `${r.Area} on ${date(r.Collection_Date)}`,
                onView: setViewing,
                // A day's entry is one row per BWG, with the vendor of that
                // day written onto each, so correcting it is a Super Admin's
                // job rather than a supervisor's row-by-row approval.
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
          tab={INWARD_BWG}
          entry={viewing || editing}
          rows={(viewing || editing).rows}
          quantityField="Waste_Collected_Kg"
          codeField="BWG_Code"
          codeHeader="BWG"
          nameFor={(row) => bwgName(row.BWG_Code)}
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
            ? `All ${confirming.BWGs} BWG ${confirming.BWGs === 1 ? "row" : "rows"} of ` +
              `this entry (${kg(confirming.Total_Kg)}) will be removed from the sheet, ` +
              "and the waste will no longer count towards stock, certificates or reports."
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
