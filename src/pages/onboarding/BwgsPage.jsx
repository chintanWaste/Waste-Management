import { useCallback, useEffect, useMemo, useState } from "react";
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
import { BWGS, isWriteConfigured } from "../../config/driveSchema";
import { useAuth } from "../../context/AuthContext";
import { useSettings } from "../../context/SettingsContext";
import { useToast } from "../../context/ToastContext";
import { viewUrl } from "../../services/drive";
import { deleteBwg, loadBwgDirectory, setBwgStatus } from "../../services/bwgService";
import { date } from "../../utils/format";
import BwgForm from "./BwgForm";

/** Sections 8.1–8.2 — Create BWG form at the top, BWG directory below. */
export default function BwgsPage() {
  const { user } = useAuth();
  const toast = useToast();
  const canSave = isWriteConfigured();
  const { list } = useSettings();

  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [confirming, setConfirming] = useState(null);
  const [removing, setRemoving] = useState("");
  const [switching, setSwitching] = useState("");
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Directory filters (8.2): a name search, and the three fields a BWG is
  // normally looked up by.
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [areaFilter, setAreaFilter] = useState("");
  const [operationFilter, setOperationFilter] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { bwgs } = await loadBwgDirectory();
      setRows(bwgs);
    } catch (err) {
      setError(err.message);
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const confirmDelete = useCallback(async () => {
    const row = confirming;
    if (!row) return;

    setRemoving(row.BWG_Code);
    try {
      await deleteBwg({ code: row.BWG_Code, label: row.BWG_Name, user });
      // Taken off the table here: the CSV endpoint can still be serving the
      // pre-delete copy, which a refetch would put straight back.
      setRows((prev) => prev.filter((r) => r.BWG_Code !== row.BWG_Code));
      setConfirming(null);
      toast.success(`BWG ${row.BWG_Code} deleted`, `${row.BWG_Name} has been removed and archived.`);
    } catch (err) {
      toast.error("Could not delete the BWG", err.message);
    } finally {
      setRemoving("");
    }
  }, [confirming, toast, user]);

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
      const show = (status) =>
        setRows((prev) =>
          prev.map((r) => (r.BWG_Code === row.BWG_Code ? { ...r, Status: status } : r))
        );

      setSwitching(row.BWG_Code);
      show(next);
      try {
        await setBwgStatus({ code: row.BWG_Code, status: next, user });
        toast.success(
          `${row.BWG_Name} is now ${next.toLowerCase()}`,
          next === "Inactive"
            ? "It will no longer be listed for daily inward entry."
            : "It can be recorded against again."
        );
      } catch (err) {
        show(previous);
        toast.error("Could not change the status", err.message);
      } finally {
        setSwitching("");
      }
    },
    [toast, user]
  );

  /**
   * Dropdown options are the values the directory actually holds, put in the
   * order of the Settings list so they read the same way as the form.
   *
   * Offering the whole Settings list instead would let a filter be chosen that
   * empties the table while the data is perfectly fine — an area with no BWG in
   * it yet is a configuration detail, not something to search for.
   */
  const optionsFor = useCallback(
    (key, settingKey) => {
      const present = new Set(
        rows.map((r) => String(r[key] || "").trim()).filter(Boolean)
      );
      const ordered = list(settingKey).filter((option) => present.has(option));
      // Anything typed straight into the sheet still has to be filterable.
      const extras = [...present].filter((v) => !ordered.includes(v)).sort();
      return [...ordered, ...extras];
    },
    [rows, list]
  );

  const typeOptions = useMemo(() => optionsFor("BWG_Type", SETTING.bwgTypes), [optionsFor]);
  const areaOptions = useMemo(() => optionsFor("Area", SETTING.areas), [optionsFor]);
  const operationOptions = useMemo(
    () => optionsFor("Operation_Type", SETTING.operationTypes),
    [optionsFor]
  );

  /**
   * The name search is a plain substring match, so half a name typed from
   * memory still finds the BWG. Only the name is searched — the code and the
   * other columns have their own filters.
   */
  const visibleRows = useMemo(() => {
    const name = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (name && !String(r.BWG_Name || "").toLowerCase().includes(name)) return false;
      if (typeFilter && r.BWG_Type !== typeFilter) return false;
      if (areaFilter && r.Area !== areaFilter) return false;
      if (operationFilter && r.Operation_Type !== operationFilter) return false;
      return true;
    });
  }, [rows, query, typeFilter, areaFilter, operationFilter]);

  const filtered = query || typeFilter || areaFilter || operationFilter;

  const clearFilters = () => {
    setQuery("");
    setTypeFilter("");
    setAreaFilter("");
    setOperationFilter("");
  };

  const columns = [
    {
      key: "BWG_Code", header: "Code",
      render: (r) => <span className="table__code">{r.BWG_Code}</span>,
    },
    { key: "BWG_Name", header: "BWG Name" },
    {
      key: "BWG_Type", header: "Type",
      render: (r) =>
        r.BWG_Type === "Others" && r.BWG_Type_Other
          ? `Others — ${r.BWG_Type_Other}`
          : r.BWG_Type || "—",
    },
    { key: "Area", header: "Area" },
    { key: "Operation_Type", header: "Operation Type" },
    { key: "Collection_Frequency", header: "Frequency" },
    {
      key: "Linked_Vendor", header: "Linked Vendor",
      render: (r) =>
        r.Linked_Vendor || <span className="u-muted">Not linked</span>,
    },
    { key: "MoU_Type", header: "MoU" },
    {
      key: "MoU_End_Date", header: "MoU Ends",
      render: (r) => date(r.MoU_End_Date),
    },
    {
      key: "Onboarding_Date", header: "Onboarded",
      render: (r) => date(r.Onboarding_Date),
    },
    {
      key: "Status", header: "Status",
      // A deleted row keeps its badge: there is nothing to switch it between.
      render: (r) =>
        isDeletedRow(r) ? (
          <Badge>{r.Status}</Badge>
        ) : (
          <Switch
            checked={String(r.Status || "Active").toLowerCase() === "active"}
            busy={switching === r.BWG_Code}
            disabled={!canSave}
            label={`${r.BWG_Name} status`}
            onChange={(next) => toggleStatus(r, next)}
          />
        ),
    },
    {
      key: "Documents_File_Id", header: "Documents", sortable: false,
      render: (r) =>
        r.Documents_File_Id ? (
          <a
            href={viewUrl(r.Documents_File_Id)}
            target="_blank"
            rel="noreferrer"
            className="u-row"
            style={{ gap: 4 }}
          >
            PDF <ExternalLink size={12} aria-hidden="true" />
          </a>
        ) : "—",
      exportValue: (r) => viewUrl(r.Documents_File_Id),
    },
    rowActionsColumn({
      idKey: "BWG_Code",
      canWrite: canSave,
      busyId: removing,
      labelFor: (r) => r.BWG_Code,
      onView: setViewing,
      onEdit: setEditing,
      onDelete: setConfirming,
    }),
  ];

  return (
    <>
      <PageHeader
        title="BWG Onboarding"
        description="Every Bulk Waste Generator whose waste is collected by Chintan's designated vendors. A BWG appears in daily inward entry from its onboarding date, once it is linked to a vendor."
        actions={
          <Button onClick={() => setFormOpen(true)}>
            <Plus size={15} aria-hidden="true" />
            Create BWG
          </Button>
        }
      />

      <Modal
        open={formOpen}
        title="Create BWG"
        subtitle="All fields are required except Ward / Zone"
        onClose={() => setFormOpen(false)}
        busy={saving}
        busyText="Creating BWG — uploading the PDF and saving to the sheet…"
      >
        <BwgForm
          onCreated={() => { setFormOpen(false); load(); }}
          onCancel={() => setFormOpen(false)}
          onBusyChange={setSaving}
        />
      </Modal>

      <Modal
        open={Boolean(editing)}
        title={`Edit BWG ${editing?.BWG_Code || ""}`}
        subtitle="The documents PDF is only replaced if you choose a new one"
        onClose={() => setEditing(null)}
        busy={saving}
        busyText="Saving changes to the sheet…"
      >
        {/* Keyed so switching rows rebuilds the form with the new values. */}
        <BwgForm
          key={editing?.BWG_Code}
          bwg={editing}
          onCreated={() => { setEditing(null); load(); }}
          onCancel={() => setEditing(null)}
          onBusyChange={setSaving}
        />
      </Modal>

      <Modal
        open={Boolean(viewing)}
        title={`BWG ${viewing?.BWG_Code || ""}`}
        subtitle={viewing?.BWG_Name}
        onClose={() => setViewing(null)}
      >
        <RecordDetails tab={BWGS.tab} row={viewing} hide={["BWG_Code", "BWG_Name"]} />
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
        title="Delete this BWG?"
        subtitle={confirming ? `${confirming.BWG_Code} — ${confirming.BWG_Name}` : ""}
        message={confirming ? `${confirming.BWG_Name} will be removed from the BWGs tab of the sheet.` : ""}
        note="A full copy is archived to Deleted_Items before the row is removed, so it can still be restored."
        confirmLabel="Delete BWG"
        busy={Boolean(removing)}
        busyText="Deleting and archiving…"
        onConfirm={confirmDelete}
        onCancel={() => setConfirming(null)}
      />

      <div className="filterbar">
        <div className="field" style={{ minWidth: 240 }}>
          <label className="field__label">BWG Name</label>
          <SearchBox
            value={query}
            onChange={setQuery}
            placeholder="Search a BWG name…"
          />
        </div>
        <SelectInput
          label="Type"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          options={typeOptions}
          placeholder="All types"
          emptyHint="No BWGs to filter yet"
        />
        <SelectInput
          label="Area"
          value={areaFilter}
          onChange={(e) => setAreaFilter(e.target.value)}
          options={areaOptions}
          placeholder="All areas"
          emptyHint="No BWGs to filter yet"
        />
        <SelectInput
          label="Operation Type"
          value={operationFilter}
          onChange={(e) => setOperationFilter(e.target.value)}
          options={operationOptions}
          placeholder="All operation types"
          emptyHint="No BWGs to filter yet"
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

      <Card title="BWG Directory" flush>
        <DataTable
          columns={columns}
          /* Filtered here, so the export and the record count follow the
             filters rather than the whole sheet. */
          rows={visibleRows}
          loading={loading}
          error={error}
          onRetry={load}
          // The filter bar owns the search, so the table does not offer a
          // second box that searches different things.
          searchable={false}
          exportName="BWGs"
          emptyText={filtered ? "No BWG matches these filters" : "No BWGs onboarded yet"}
        />
      </Card>
    </>
  );
}
