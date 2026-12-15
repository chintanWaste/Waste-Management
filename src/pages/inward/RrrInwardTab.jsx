import { useMemo, useState } from "react";
import { Layers, Pencil } from "lucide-react";
import Badge from "../../components/common/Badge";
import Button from "../../components/common/Button";
import Card from "../../components/common/Card";
import ConfirmDialog from "../../components/common/ConfirmDialog";
import DataTable from "../../components/common/DataTable";
import PhotoThumbs, { photoLinks } from "../../components/common/PhotoThumbs";
import Modal from "../../components/common/Modal";
import PhotoUpload from "../../components/common/PhotoUpload";
import RecordDetails from "../../components/common/RecordDetails";
import { rowActionsColumn } from "../../components/common/rowActions";
import { SelectInput, TextInput } from "../../components/common/Field";
import { Banner } from "../../components/common/States";
import { SETTING } from "../../config/appConfig";
import { INWARD_RRR, isWriteConfigured } from "../../config/driveSchema";
import { useAuth } from "../../context/AuthContext";
import { useSettings } from "../../context/SettingsContext";
import { useToast } from "../../context/ToastContext";
import { useSheets } from "../../hooks/useSheets";
import { saveCategoryLines, saveRrrInward } from "../../services/inwardService";
import { date, kg } from "../../utils/format";
import { usableDrivers, usableVehicles } from "../../utils/expiry";
import * as v from "../../utils/validators";
import CategorySheet from "./CategorySheet";
import InwardEditDialog from "./InwardEditDialog";
import { useEntryDelete } from "./useEntryDelete";
import { useCollectionDate } from "./useCollectionDate";

const EMPTY = { Vehicle_Code: "", Driver_Code: "", Area: "", Total_Waste_Collected_Kg: "" };

/** Section 12.3 — RRR on Wheels inward. One entry per vehicle per date. */
export default function RrrInwardTab() {
  const { user, isAdmin } = useAuth();
  const { list, number } = useSettings();
  const toast = useToast();
  const { data, loading, error, reload } = useSheets([
    "vehicles", "drivers", "inwardRrr", "entryCategories",
  ]);

  const { value: collectionDate, setValue: setCollectionDate, min, max, error: dateError } =
    useCollectionDate();
  const [values, setValues] = useState(EMPTY);
  const [photos, setPhotos] = useState([]);
  const [saving, setSaving] = useState(false);
  const [categorising, setCategorising] = useState(null);
  const [editing, setEditing] = useState(null);
  const [viewing, setViewing] = useState(null);

  const entryLabel = (row) =>
    `${row.Entry_Id} — ${row.Vehicle_Code} on ${date(row.Collection_Date)}`;

  const { confirming, setConfirming, removing, confirmDelete } = useEntryDelete({
    tab: INWARD_RRR,
    labelFor: entryLabel,
    onDone: reload,
  });

  const set = (key) => (e) => setValues((val) => ({ ...val, [key]: e.target.value }));

  // Only vehicles and drivers whose documents are valid on the collection date.
  const vehicles = useMemo(
    () => usableVehicles(data.vehicles, collectionDate),
    [data.vehicles, collectionDate]
  );
  const drivers = useMemo(
    () => usableDrivers(data.drivers, collectionDate),
    [data.drivers, collectionDate]
  );

  const blockedVehicles = data.vehicles.length - vehicles.length;
  const weightError = values.Total_Waste_Collected_Kg ? v.weight(values.Total_Waste_Collected_Kg) : "";

  const duplicate = data.inwardRrr.find(
    (r) =>
      String(r.Status || "").toLowerCase() !== "deleted" &&
      r.Collection_Date === collectionDate &&
      r.Vehicle_Code === values.Vehicle_Code
  );

  const ready =
    !dateError && !weightError &&
    values.Vehicle_Code && values.Driver_Code && values.Area &&
    Number(values.Total_Waste_Collected_Kg) > 0 &&
    photos.length > 0 && !duplicate;

  const submit = async () => {
    setSaving(true);
    try {
      const entryId = await saveRrrInward({
        values: { ...values, Collection_Date: collectionDate }, photos, user,
      });
      toast.success(`Entry ${entryId} saved`, "Now break the total into categories.");
      setValues(EMPTY);
      setPhotos([]);
      reload();
      setCategorising({
        entryId,
        totalKg: Number(values.Total_Waste_Collected_Kg),
        label: `${values.Vehicle_Code} on ${date(collectionDate)}`,
        collectionDate,
      });
    } catch (err) {
      toast.error("Could not save the entry", err.message);
    } finally {
      setSaving(false);
    }
  };

  const submitCategories = async (lines) => {
    await saveCategoryLines({
      sourceType: "RRR",
      entryRefId: categorising.entryId,
      collectionDate: categorising.collectionDate,
      lines, user,
    });
    toast.success("Categories submitted", `${categorising.entryId} is now categorised.`);
    setCategorising(null);
    reload();
  };

  const categorised = useMemo(() => {
    const done = new Set(
      data.entryCategories.filter((l) => l.Source_Type === "RRR").map((l) => l.Entry_Ref_Id)
    );
    return data.inwardRrr.map((r) => ({
      ...r,
      Categorisation: done.has(r.Entry_Id) ? "Done" : "Pending",
    }));
  }, [data.inwardRrr, data.entryCategories]);

  if (categorising) {
    return (
      <CategorySheet
        title="Categories of Waste"
        subtitle={`${categorising.label} · total ${kg(categorising.totalKg)}`}
        totalKg={categorising.totalKg}
        onSubmit={submitCategories}
        onCancel={() => setCategorising(null)}
      />
    );
  }

  return (
    <>
      <Card title="Record RRR on Wheels Collection" subtitle="One entry per vehicle per date — all trips of the day added together">
        <Banner tone="info">
          Do not include waste collected on special requests; enter it in the
          Special collection tab.
        </Banner>

        <div className="formgrid" style={{ marginTop: 16 }}>
          <div className="field">
            <label className="field__label">Collection date<span className="req">*</span></label>
            <input
              type="date" className={`input ${dateError ? "input--error" : ""}`}
              value={collectionDate} min={min} max={max}
              onChange={(e) => setCollectionDate(e.target.value)}
            />
            {dateError && <span className="field__error">{dateError}</span>}
          </div>

          <SelectInput
            label="Vehicle" required value={values.Vehicle_Code} onChange={set("Vehicle_Code")}
            options={vehicles.map((v) => ({ value: v.Vehicle_Code, label: `${v.Vehicle_Code} — ${v.Registration_Number}` }))}
            hint={blockedVehicles > 0 ? `${blockedVehicles} vehicle(s) hidden — documents expired on this date` : undefined}
          />

          <SelectInput
            label="Driver" required value={values.Driver_Code} onChange={set("Driver_Code")}
            options={drivers.map((d) => ({ value: d.Driver_Code, label: `${d.Driver_Code} — ${d.Driver_Name}` }))}
          />

          <SelectInput label="Area" required value={values.Area} onChange={set("Area")} options={list(SETTING.areas)} />

          <TextInput
            label="Total Waste Collected (kg)" required inputMode="decimal"
            placeholder="0.00" error={weightError}
            hint="Total of all trips of the day"
            value={values.Total_Waste_Collected_Kg} onChange={set("Total_Waste_Collected_Kg")}
          />
        </div>

        {duplicate && (
          <div style={{ marginTop: 14 }}>
            <Banner tone="warn">An entry exists for this vehicle on this date – edit it instead.</Banner>
          </div>
        )}

        <div className="formsection" style={{ marginTop: 8 }}>
          <PhotoUpload
            label="Photos" required
            maxFiles={number(SETTING.maxPhotosPerEntry, 5)}
            maxTotalMb={number(SETTING.maxUploadMb, 5)}
            value={photos} onChange={setPhotos}
          />
        </div>

        <div className="formactions">
          <Button onClick={submit} disabled={!ready || saving}>
            {saving ? "Saving…" : "Submit entry"}
          </Button>
        </div>
      </Card>

      <div style={{ marginTop: 16 }}>
        <Card title="Saved Entries" flush>
          <DataTable
            rows={categorised} loading={loading} error={error} onRetry={reload}
            exportName="Inward_RRR" emptyText="No RRR on Wheels entries yet"
            columns={[
              { key: "Collection_Date", header: "Date", render: (r) => date(r.Collection_Date) },
              { key: "Vehicle_Code", header: "Vehicle" },
              { key: "Driver_Code", header: "Driver" },
              { key: "Area", header: "Area" },
              { key: "Total_Waste_Collected_Kg", header: "Total", align: "right", render: (r) => kg(r.Total_Waste_Collected_Kg) },
              {
                key: "Photo_File_Ids", header: "Photos", sortable: false,
                exportValue: (r) => photoLinks(r.Photo_File_Ids),
                render: (r) => <PhotoThumbs value={r.Photo_File_Ids} />,
              },
              { key: "Categorisation", header: "Categories", render: (r) => <Badge>{r.Categorisation}</Badge> },
              {
                key: "categorise", header: "", sortable: false, align: "center",
                exportValue: () => "",
                render: (r) => (
                  <div className="u-row" style={{ gap: 4, justifyContent: "center" }}>
                    {r.Categorisation === "Pending" && (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() =>
                          setCategorising({
                            entryId: r.Entry_Id,
                            totalKg: Number(r.Total_Waste_Collected_Kg),
                            label: `${r.Vehicle_Code} on ${date(r.Collection_Date)}`,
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
                idKey: "Entry_Id",
                canWrite: isWriteConfigured(),
                busyId: removing,
                labelFor: (r) => r.Entry_Id,
                onView: setViewing,
                onEdit: setEditing,
                // Deleting takes the entry and its category break-up out of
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
        title={viewing?.Entry_Id || ""}
        subtitle={viewing ? `${viewing.Vehicle_Code} on ${date(viewing.Collection_Date)}` : ""}
        onClose={() => setViewing(null)}
      >
        <RecordDetails tab={INWARD_RRR.tab} row={viewing} hide={["Entry_Id"]} />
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
        title="Delete this entry?"
        subtitle={confirming ? entryLabel(confirming) : ""}
        message={
          confirming
            ? `${kg(confirming.Total_Waste_Collected_Kg)} and its category break-up will be ` +
              "removed from the sheet, and will no longer count towards stock, " +
              "certificates or reports."
            : ""
        }
        note="A full copy is archived to Deleted_Items before the rows are removed, so the entry can still be restored."
        confirmLabel="Delete entry"
        busy={Boolean(removing)}
        busyText="Deleting and archiving…"
        onConfirm={confirmDelete}
        onCancel={() => setConfirming(null)}
      />

      {editing && (
        <InwardEditDialog
          key={editing.Entry_Id}
          open
          tab={INWARD_RRR}
          row={editing}
          quantityField="Total_Waste_Collected_Kg"
          label={`${editing.Vehicle_Code} on ${date(editing.Collection_Date)}`}
          categorised
          /*
           * Everything the entry was recorded with can be corrected, not the
           * total alone: a trip entered against the wrong vehicle, driver,
           * area or date is a far more common mistake than a mistyped weight.
           */
          fields={[
            {
              key: "Collection_Date", label: "Collection date", type: "date",
              required: true, min, max,
              hint: "Collection dates can never be in the future",
            },
            {
              key: "Vehicle_Code", label: "Vehicle", type: "select", required: true,
              options: data.vehicles.map((v2) => ({
                value: v2.Vehicle_Code,
                label: `${v2.Vehicle_Code} — ${v2.Registration_Number || ""}`.trim(),
              })),
              // Unlike the create form, the list is not cut to vehicles whose
              // documents are valid: an entry already recorded against a
              // vehicle has to stay correctable after its papers lapse.
              hint: "Every vehicle, including any whose documents have since expired",
            },
            {
              key: "Driver_Code", label: "Driver", type: "select", required: true,
              options: data.drivers.map((d) => ({
                value: d.Driver_Code,
                label: `${d.Driver_Code} — ${d.Driver_Name || ""}`.trim(),
              })),
            },
            {
              key: "Area", label: "Area", type: "select", required: true,
              options: list(SETTING.areas),
            },
          ]}
          photoField="Photo_File_Ids"
          photosRequired
          // One entry per vehicle per date, the same rule the create form
          // enforces — an edit must not be able to slip past it.
          validate={(next) =>
            data.inwardRrr.some(
              (r) =>
                r.Entry_Id !== editing.Entry_Id &&
                String(r.Status || "").toLowerCase() !== "deleted" &&
                r.Collection_Date === next.Collection_Date &&
                r.Vehicle_Code === next.Vehicle_Code
            )
              ? `${next.Vehicle_Code} already has an entry on ${date(next.Collection_Date)}. ` +
                "Edit that one instead."
              : ""
          }
          onSaved={() => { setEditing(null); reload(); }}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}
