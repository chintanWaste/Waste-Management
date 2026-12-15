import { useCallback, useMemo, useState } from "react";
import { ExternalLink, Pencil, Plus, X } from "lucide-react";
import Badge from "../../components/common/Badge";
import Button from "../../components/common/Button";
import Card from "../../components/common/Card";
import ConfirmDialog from "../../components/common/ConfirmDialog";
import DataTable from "../../components/common/DataTable";
import { SearchBox, SelectInput } from "../../components/common/Field";
import Modal from "../../components/common/Modal";
import PageHeader from "../../components/common/PageHeader";
import RecordDetails from "../../components/common/RecordDetails";
import Switch from "../../components/common/Switch";
import { isDeletedRow, rowActionsColumn } from "../../components/common/rowActions";
import { SETTING } from "../../config/appConfig";
import { MMRFS, isWriteConfigured } from "../../config/driveSchema";
import { useAuth } from "../../context/AuthContext";
import { useSettings } from "../../context/SettingsContext";
import { useToast } from "../../context/ToastContext";
import { useSheetData } from "../../hooks/useSheetData";
import { viewUrl } from "../../services/drive";
import { deleteRecord, setRecordStatus } from "../../services/onboardingService";
import { num } from "../../utils/format";
import MmrfForm from "./MmrfForm";

/** Section 9 — MMRF / RRR Centre onboarding. All fields mandatory except email. */
export default function MmrfsPage() {
  const { user } = useAuth();
  const toast = useToast();
  const canSave = isWriteConfigured();
  const { list } = useSettings();

  const { rows, loading, error, reload, addRow, removeRow, patchRow } = useSheetData(MMRFS.tab);

  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [confirming, setConfirming] = useState(null);
  const [removing, setRemoving] = useState("");

  // Directory filters (9.2): the two fields a centre is looked up by.
  const [query, setQuery] = useState("");
  const [areaFilter, setAreaFilter] = useState("");
  const [switching, setSwitching] = useState("");

  const handleCreated = useCallback(
    ({ row }) => {
      setOpen(false);
      addRow(row);
      reload();
    },
    [addRow, reload]
  );

  const handleUpdated = useCallback(() => {
    setEditing(null);
    reload();
  }, [reload]);

  const confirmDelete = useCallback(async () => {
    const row = confirming;
    if (!row) return;

    setRemoving(row.MMRF_Code);
    try {
      await deleteRecord({ tab: MMRFS, id: row.MMRF_Code, label: row.MMRF_Name, user });
      // Dropped here rather than by refetching: the CSV endpoint can still be
      // serving the pre-delete copy, which would put the row straight back.
      removeRow(MMRFS.idColumn, row.MMRF_Code);
      setConfirming(null);
      toast.success(`${row.MMRF_Code} deleted`, `${row.MMRF_Name} has been removed and archived.`);
    } catch (err) {
      toast.error("Could not delete the centre", err.message);
    } finally {
      setRemoving("");
    }
  }, [confirming, removeRow, toast, user]);

  /**
   * The area dropdown offers the areas the directory actually holds, in the
   * order of the Settings list so it reads the same way as the create form.
   *
   * Offering the whole Settings list instead would let an area be chosen that
   * empties the table while the data is perfectly fine — an area with no
   * centre in it yet is a configuration detail, not something to search for.
   * Anything typed straight into the sheet is still filterable.
   */
  const areaOptions = useMemo(() => {
    const present = new Set(rows.map((r) => String(r.Area || "").trim()).filter(Boolean));
    const ordered = list(SETTING.areas).filter((option) => present.has(option));
    const extras = [...present].filter((v) => !ordered.includes(v)).sort();
    return [...ordered, ...extras];
  }, [rows, list]);

  /**
   * The name search is a plain substring match, so half a name typed from
   * memory still finds the centre. Only the name is searched — the area has
   * its own filter.
   */
  const visibleRows = useMemo(() => {
    const name = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (name && !String(r.MMRF_Name || "").toLowerCase().includes(name)) return false;
      if (areaFilter && r.Area !== areaFilter) return false;
      return true;
    });
  }, [rows, query, areaFilter]);

  const filtered = Boolean(query || areaFilter);

  const clearFilters = () => {
    setQuery("");
    setAreaFilter("");
  };

  /**
   * Active / Inactive straight from the directory.
   *
   * The row is patched before the write is confirmed and put back if the sheet
   * refuses, so the switch answers the click at once without ever showing a
   * state the sheet does not hold.
   */
  const toggleStatus = useCallback(
    async (row, nextActive) => {
      const previous = row.Status || "Active";
      const next = nextActive ? "Active" : "Inactive";

      setSwitching(row.MMRF_Code);
      patchRow(MMRFS.idColumn, row.MMRF_Code, { Status: next });
      try {
        await setRecordStatus({ tab: MMRFS, id: row.MMRF_Code, status: next, user });
        toast.success(
          `${row.MMRF_Name} is now ${next.toLowerCase()}`,
          next === "Inactive"
            ? "It will not be offered in new entries."
            : "It can be used again."
        );
      } catch (err) {
        patchRow(MMRFS.idColumn, row.MMRF_Code, { Status: previous });
        toast.error("Could not change the status", err.message);
      } finally {
        setSwitching("");
      }
    },
    [patchRow, toast, user]
  );

  const columns = [
    { key: "MMRF_Code", header: "Code", render: (r) => <span className="table__code">{r.MMRF_Code}</span> },
    { key: "MMRF_Name", header: "Name" },
    { key: "Area", header: "Area" },
    { key: "Location", header: "Location" },
    { key: "Operation_Type", header: "Operation Type" },
    { key: "In_Charge_Name", header: "In-charge" },
    { key: "Contact_Number", header: "Contact" },
    {
      key: "Capacity_Kg_Per_Day", header: "Capacity", align: "right",
      render: (r) => (r.Capacity_Kg_Per_Day ? `${num(r.Capacity_Kg_Per_Day, 0)} kg/day` : "—"),
    },
    { key: "Number_Of_Workers", header: "Workers", align: "right" },
    {
      key: "Status", header: "Status",
      // A deleted row keeps its badge: there is nothing to switch it between.
      render: (r) =>
        isDeletedRow(r) ? (
          <Badge>{r.Status}</Badge>
        ) : (
          <Switch
            checked={String(r.Status || "Active").toLowerCase() === "active"}
            busy={switching === r.MMRF_Code}
            disabled={!canSave}
            label={`${r.MMRF_Name} status`}
            onChange={(next) => toggleStatus(r, next)}
          />
        ),
    },
    {
      key: "MoU_File_Id", header: "MoU", sortable: false,
      // The cell shows a short link; an export needs the address itself.
      exportValue: (r) => viewUrl(r.MoU_File_Id),
      render: (r) =>
        r.MoU_File_Id ? (
          <a href={viewUrl(r.MoU_File_Id)} target="_blank" rel="noreferrer" className="u-row" style={{ gap: 4 }}>
            PDF <ExternalLink size={12} aria-hidden="true" />
          </a>
        ) : "—",
    },
    rowActionsColumn({
      idKey: "MMRF_Code",
      canWrite: canSave,
      busyId: removing,
      labelFor: (r) => r.MMRF_Code,
      onView: setViewing,
      onEdit: setEditing,
      onDelete: setConfirming,
    }),
  ];

  return (
    <>
      <PageHeader
        title="MMRF / RRR Centre Onboarding"
        description="The material recovery facilities and RRR Centres Chintan runs across Delhi. Capacity drives the capacity-use graph on the dashboard."
        actions={
          <Button onClick={() => setOpen(true)}>
            <Plus size={15} aria-hidden="true" />
            Create centre
          </Button>
        }
      />

      <Modal
        open={open}
        title="Create MMRF / RRR Centre"
        subtitle="All fields are required except email"
        onClose={() => setOpen(false)}
        busy={saving}
        busyText="Creating centre — uploading the MoU and saving to the sheet…"
      >
        <MmrfForm
          rows={rows}
          onSaved={handleCreated}
          onCancel={() => setOpen(false)}
          onBusyChange={setSaving}
        />
      </Modal>

      <Modal
        open={Boolean(editing)}
        title={`Edit ${editing?.MMRF_Code || ""}`}
        subtitle="The MoU is only replaced if you choose a new one"
        onClose={() => setEditing(null)}
        busy={saving}
        busyText="Saving changes to the sheet…"
      >
        {/* Keyed so switching rows rebuilds the form with the new values. */}
        <MmrfForm
          key={editing?.MMRF_Code}
          mmrf={editing}
          rows={rows}
          onSaved={handleUpdated}
          onCancel={() => setEditing(null)}
          onBusyChange={setSaving}
        />
      </Modal>

      <Modal
        open={Boolean(viewing)}
        title={viewing?.MMRF_Code || ""}
        subtitle={viewing?.MMRF_Name}
        onClose={() => setViewing(null)}
      >
        <RecordDetails tab={MMRFS.tab} row={viewing} hide={["MMRF_Code", "MMRF_Name"]} />
        <div className="formactions">
          <Button variant="secondary" onClick={() => setViewing(null)}>Close</Button>
          {viewing && canSave && (
            <Button onClick={() => { setEditing(viewing); setViewing(null); }}>
              <Pencil size={14} aria-hidden="true" />
              Edit
            </Button>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirming)}
        title="Delete this centre?"
        subtitle={confirming ? `${confirming.MMRF_Code} — ${confirming.MMRF_Name}` : ""}
        message={confirming ? `${confirming.MMRF_Name} will be removed from the MMRFs tab of the sheet.` : ""}
        note="A full copy is archived to Deleted_Items before the row is removed, so it can still be restored."
        confirmLabel="Delete centre"
        busy={Boolean(removing)}
        busyText="Deleting and archiving…"
        onConfirm={confirmDelete}
        onCancel={() => setConfirming(null)}
      />

      <div className="filterbar">
        <div className="field" style={{ minWidth: 240 }}>
          <label className="field__label">Centre Name</label>
          <SearchBox
            value={query}
            onChange={setQuery}
            placeholder="Search a centre name…"
          />
        </div>
        <SelectInput
          label="Area"
          value={areaFilter}
          onChange={(e) => setAreaFilter(e.target.value)}
          options={areaOptions}
          placeholder="All areas"
          emptyHint="No centres to filter yet"
        />
        {filtered && (
          <div className="field" style={{ minWidth: 0 }}>
            <Button variant="secondary" onClick={clearFilters}>
              <X size={14} aria-hidden="true" />
              Clear
            </Button>
          </div>
        )}
      </div>

      <Card title="MMRF Directory" flush>
        <DataTable
          columns={columns}
          /* Filtered here, so the export and the record count follow the
             filters rather than the whole sheet. */
          rows={visibleRows}
          loading={loading}
          error={error}
          onRetry={reload}
          // The filter bar owns the search, so the table does not offer a
          // second box that searches different things.
          searchable={false}
          exportName="MMRFs"
          emptyText={filtered ? "No centre matches these filters" : "No centres onboarded yet"}
        />
      </Card>
    </>
  );
}
