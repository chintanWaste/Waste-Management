import { ExternalLink, Pencil, Plug, Plus, X } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import Badge from "../../components/common/Badge";
import Button from "../../components/common/Button";
import Card from "../../components/common/Card";
import ConfirmDialog from "../../components/common/ConfirmDialog";
import DataTable from "../../components/common/DataTable";
import { SearchBox, SelectInput } from "../../components/common/Field";
import Modal from "../../components/common/Modal";
import PageHeader from "../../components/common/PageHeader";
import Switch from "../../components/common/Switch";
import { isDeletedRow, rowActionsColumn } from "../../components/common/rowActions";
import { Banner } from "../../components/common/States";
import {
  VENDORS, WRITE_NOT_CONFIGURED, isDriveConfigured, isWriteConfigured, writeUrlProblem,
} from "../../config/driveSchema";
import { SETTING } from "../../config/appConfig";
import { useAuth } from "../../context/AuthContext";
import { useSettings } from "../../context/SettingsContext";
import { useToast } from "../../context/ToastContext";
import { useSheetData } from "../../hooks/useSheetData";
import { useUserNames } from "../../hooks/useUserNames";
import { viewUrl } from "../../services/drive";
import { deleteVendor, setVendorStatus } from "../../services/vendorService";
import { date, dateTime } from "../../utils/format";
import VendorDetails from "./VendorDetails";
import VendorForm from "./VendorForm";

/** Sections 7.1–7.3 — Create vendor form at the top, directory below. */
export default function VendorsPage() {
  const { user } = useAuth();
  const toast = useToast();
  const { nameOf } = useUserNames(); // Created_By / Updated_By hold a User_Id
  const { list } = useSettings();

  const connected = isDriveConfigured();
  const canSave = isWriteConfigured();
  const urlProblem = writeUrlProblem();

  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(null); // the vendor row being edited
  const [viewing, setViewing] = useState(null); // the vendor row being viewed
  const [confirming, setConfirming] = useState(null); // the vendor awaiting a delete confirmation
  const [removing, setRemoving] = useState("");       // Vendor_Code currently deleting
  const [switching, setSwitching] = useState("");     // Vendor_Code whose status is being written

  // Directory filters (7.3): the name, and the one field a vendor is normally
  // narrowed down by.
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("");

  const {
    rows, loading, error, reload, addRow, removeRow, patchRow,
  } = useSheetData(VENDORS.tab, { enabled: connected });

  /**
   * The table shows every row the sheet holds, deleted ones included.
   *
   * Hiding rows flagged Deleted made a record that was still in the sheet
   * vanish from the screen, which is worse than showing it: the Status column
   * says what it is, and it can be deleted again once the Apps Script that
   * actually removes rows is deployed.
   */
  const liveRows = rows;

  /**
   * The new vendor goes into the table before the refetch, because the Sheet
   * CSV endpoint can still be serving the pre-append copy for a second or two.
   */
  const handleCreated = useCallback(
    ({ row }) => {
      setFormOpen(false);
      addRow(row);
      reload();
    },
    [addRow, reload]
  );

  const handleUpdated = useCallback(() => {
    setEditing(null);
    reload();
  }, [reload]);

  /**
   * The Apps Script archives a full copy to Deleted_Items and then removes
   * the row, so the vendor leaves the sheet but can still be restored.
   */
  const confirmDelete = useCallback(async () => {
    const row = confirming;
    if (!row) return;

    setRemoving(row.Vendor_Code);
    try {
      await deleteVendor({ code: row.Vendor_Code, label: row.Vendor_Name, user });

      /*
       * Taken off the table here rather than by refetching. The CSV endpoint
       * can still be serving the pre-delete copy for a second or two, so a
       * reload now would put the row straight back and look like a failure.
       * sheetsApi has already dropped the cached tab, so the next visit
       * fetches it fresh.
       */
      removeRow(VENDORS.idColumn, row.Vendor_Code);
      setConfirming(null);
      toast.success(
        `Vendor ${row.Vendor_Code} deleted`,
        `${row.Vendor_Name} has been removed from the sheet and archived.`
      );
    } catch (err) {
      toast.error("Could not delete the vendor", err.message);
    } finally {
      setRemoving("");
    }
  }, [confirming, removeRow, toast, user]);

  /**
   * The type dropdown offers the types the directory actually holds, in the
   * order of the Settings list so it reads the same way as the create form.
   *
   * Offering the whole Settings list instead would let a type be chosen that
   * empties the table while the data is perfectly fine — a type nobody has
   * been onboarded under yet is a configuration detail, not something to
   * search for. Anything typed straight into the sheet is still filterable.
   */
  const typeOptions = useMemo(() => {
    const present = new Set(
      liveRows.map((r) => String(r.Vendor_Type || "").trim()).filter(Boolean)
    );
    const ordered = list(SETTING.vendorTypes).filter((option) => present.has(option));
    const extras = [...present].filter((v) => !ordered.includes(v)).sort();
    return [...ordered, ...extras];
  }, [liveRows, list]);

  /**
   * The name search is a plain substring match, so half a name typed from
   * memory still finds the vendor. Only the name is searched.
   */
  const visibleRows = useMemo(() => {
    const name = query.trim().toLowerCase();
    return liveRows.filter((r) => {
      if (name && !String(r.Vendor_Name || "").toLowerCase().includes(name)) return false;
      if (typeFilter && r.Vendor_Type !== typeFilter) return false;
      return true;
    });
  }, [liveRows, query, typeFilter]);

  const filtered = Boolean(query || typeFilter);

  const clearFilters = () => {
    setQuery("");
    setTypeFilter("");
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

      setSwitching(row.Vendor_Code);
      patchRow(VENDORS.idColumn, row.Vendor_Code, { Status: next });
      try {
        await setVendorStatus({ code: row.Vendor_Code, status: next, user });
        toast.success(`${row.Vendor_Name} is now ${next.toLowerCase()}`);
      } catch (err) {
        patchRow(VENDORS.idColumn, row.Vendor_Code, { Status: previous });
        toast.error("Could not change the status", err.message);
      } finally {
        setSwitching("");
      }
    },
    [patchRow, toast, user]
  );

  const columns = [
    { key: "Vendor_Code", header: "Code", render: (r) => <span className="table__code">{r.Vendor_Code}</span> },
    { key: "Vendor_Name", header: "Vendor Name" },
    { key: "Vendor_Type", header: "Type" },
    { key: "Contact_Person", header: "Contact Person" },
    { key: "Phone", header: "Phone" },
    { key: "GST_Registered", header: "GST" },
    { key: "MoU_Type", header: "MoU" },
    { key: "MoU_End_Date", header: "MoU Ends", render: (r) => date(r.MoU_End_Date) },
    { key: "Onboarding_Date", header: "Onboarded", render: (r) => date(r.Onboarding_Date) },
    {
      key: "Status",
      header: "Status",
      // A deleted row keeps its badge: there is nothing to switch it between.
      render: (r) =>
        isDeletedRow(r) ? (
          <Badge>{r.Status}</Badge>
        ) : (
          <Switch
            checked={String(r.Status || "Active").toLowerCase() === "active"}
            busy={switching === r.Vendor_Code}
            disabled={!canSave}
            label={`${r.Vendor_Name} status`}
            onChange={(next) => toggleStatus(r, next)}
          />
        ),
    },
    {
      key: "Documents_File_Id",
      header: "Documents",
      sortable: false,
      // The cell shows a short "PDF" link; an export needs the address itself,
      // which is of no use as the word "PDF" in a spreadsheet.
      exportValue: (r) => viewUrl(r.Documents_File_Id),
      render: (r) =>
        r.Documents_File_Id ? (
          <a href={viewUrl(r.Documents_File_Id)} target="_blank" rel="noreferrer" className="u-row" style={{ gap: 4 }}>
            PDF <ExternalLink size={12} aria-hidden="true" />
          </a>
        ) : "—",
    },
    rowActionsColumn({
      idKey: "Vendor_Code",
      canWrite: canSave,
      busyId: removing,
      labelFor: (r) => r.Vendor_Code,
      onView: setViewing,
      onEdit: setEditing,
      onDelete: setConfirming,
    }),
  ];

  /**
   * The PDF is a one-page summary: a portrait of who the vendor is, not the
   * whole record. Every other column stays out of it so the table still reads
   * on A4.
   */
  const pdfColumns = [
    { key: "Vendor_Code", header: "Code" },
    {
      key: "Vendor_Type", header: "Type",
      exportValue: (r) =>
        r.Vendor_Type === "Others" && r.Vendor_Type_Other
          ? `Others — ${r.Vendor_Type_Other}`
          : r.Vendor_Type,
    },
    { key: "Vendor_Name", header: "Name" },
    { key: "City_District", header: "City" },
    { key: "Onboarding_Date", header: "Date of Onboarding", exportValue: (r) => date(r.Onboarding_Date) },
    { key: "MoU_Type", header: "MoU Type" },
    { key: "MoU_End_Date", header: "MoU End", exportValue: (r) => date(r.MoU_End_Date) },
    { key: "Contact_Person", header: "Contact" },
    { key: "Status", header: "Status", exportValue: (r) => r.Status || "Active" },
  ];

  /**
   * Excel carries the whole record — the vendor details, contact, tax and
   * agreement, and the bank details — not only the columns the directory has
   * room to show. A spreadsheet is where the office works the data, so a
   * vendor exported from here needs nothing looked up again by hand.
   */
  const excelColumns = [
    { key: "Vendor_Code", header: "Vendor Code" },
    { key: "Vendor_Name", header: "Vendor Name" },
    { key: "Vendor_Type", header: "Vendor Type" },
    { key: "Vendor_Type_Other", header: "Vendor Type (Other)" },
    { key: "Status", header: "Status", exportValue: (r) => r.Status || "Active" },
    { key: "Address", header: "Address" },
    { key: "City_District", header: "City / District" },
    { key: "State", header: "State" },
    { key: "Pin_Code", header: "Pin Code" },
    { key: "Contact_Person", header: "Contact Person" },
    { key: "Phone", header: "Phone" },
    { key: "Email", header: "Email" },
    { key: "PAN_Number", header: "PAN Number" },
    { key: "GST_Registered", header: "GST Registered" },
    { key: "GST_Number", header: "GST Number" },
    { key: "Onboarding_Date", header: "Date of Onboarding", exportValue: (r) => date(r.Onboarding_Date) },
    { key: "MoU_Type", header: "MoU Type" },
    { key: "MoU_End_Date", header: "MoU End Date", exportValue: (r) => date(r.MoU_End_Date) },
    { key: "Bank_Account_Name", header: "Bank Account Name" },
    { key: "Bank_Name", header: "Bank Name" },
    { key: "Bank_Address", header: "Bank Address" },
    { key: "Account_Number", header: "Account Number" },
    { key: "Branch_Name", header: "Branch Name" },
    { key: "IFSC_Code", header: "IFSC Code" },
    { key: "Documents_File_Id", header: "Documents PDF", exportValue: (r) => viewUrl(r.Documents_File_Id) },
    { key: "Created_By", header: "Created By", exportValue: (r) => nameOf(r.Created_By) },
    { key: "Created_On", header: "Created On", exportValue: (r) => (r.Created_On ? dateTime(r.Created_On) : "") },
    { key: "Updated_By", header: "Updated By", exportValue: (r) => nameOf(r.Updated_By) },
    { key: "Updated_On", header: "Updated On", exportValue: (r) => (r.Updated_On ? dateTime(r.Updated_On) : "") },
  ];

  return (
    <>
      <PageHeader
        title="Vendor Onboarding"
        description="Service providers and buyers — vendors that collect waste from BWGs and vendors that buy or process dispatched waste."
        actions={
          <Button onClick={() => setFormOpen(true)}>
            <Plus size={15} aria-hidden="true" />
            Create vendor
          </Button>
        }
      />

      <Modal
        open={formOpen}
        title="Create Vendor"
        subtitle="All fields are required unless marked otherwise"
        onClose={() => setFormOpen(false)}
        busy={saving}
        busyText="Creating vendor — uploading the PDF and saving to the sheet…"
      >
        <VendorForm
          onCreated={handleCreated}
          onCancel={() => setFormOpen(false)}
          onBusyChange={setSaving}
        />
      </Modal>

      <Modal
        open={Boolean(editing)}
        title={`Edit Vendor ${editing?.Vendor_Code || ""}`}
        subtitle="Change what you need — the documents PDF is only replaced if you choose a new one"
        onClose={() => setEditing(null)}
        busy={saving}
        busyText="Saving changes to the sheet…"
      >
        {/* Keyed so switching rows rebuilds the form with the new values. */}
        <VendorForm
          key={editing?.Vendor_Code}
          vendor={editing}
          onCreated={handleUpdated}
          onCancel={() => setEditing(null)}
          onBusyChange={setSaving}
        />
      </Modal>

      <Modal
        open={Boolean(viewing)}
        title={`Vendor ${viewing?.Vendor_Code || ""}`}
        subtitle={viewing?.Vendor_Name}
        onClose={() => setViewing(null)}
      >
        <VendorDetails vendor={viewing} />
        <div className="formactions">
          <Button variant="secondary" onClick={() => setViewing(null)}>Close</Button>
          {viewing && !isDeletedRow(viewing) && canSave && (
            <Button
              onClick={() => {
                setEditing(viewing);
                setViewing(null);
              }}
            >
              <Pencil size={14} aria-hidden="true" />
              Edit
            </Button>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirming)}
        title="Delete this vendor?"
        subtitle={confirming ? `${confirming.Vendor_Code} — ${confirming.Vendor_Name}` : ""}
        message={
          confirming
            ? `${confirming.Vendor_Name} will be removed from the Vendors tab of the sheet.`
            : ""
        }
        note="A full copy is archived to Deleted_Items before the row is removed, so it can still be restored."
        confirmLabel="Delete vendor"
        busy={Boolean(removing)}
        busyText="Deleting and archiving…"
        onConfirm={confirmDelete}
        onCancel={() => setConfirming(null)}
      />

      {!connected && (
        <div style={{ marginBottom: 16 }}>
          <Banner tone="warn" icon={Plug}>
            Connect the Google Sheet (<code>VITE_SHEET_ID</code>) to list vendors here.
            The directory reads the <code>Vendors</code> tab.
          </Banner>
        </div>
      )}

      {urlProblem && (
        <div style={{ marginBottom: 16 }}>
          <Banner tone="danger">{urlProblem}</Banner>
        </div>
      )}

      {connected && !canSave && (
        <div style={{ marginBottom: 16 }}>
          <Banner tone="warn" icon={Plug}>
            {WRITE_NOT_CONFIGURED} <strong>Create vendor</strong> stays disabled until
            then; reading the directory below works without it.
          </Banner>
        </div>
      )}

      <div className="filterbar">
        <div className="field" style={{ minWidth: 240 }}>
          <label className="field__label">Vendor Name</label>
          <SearchBox
            value={query}
            onChange={setQuery}
            placeholder="Search a vendor name…"
          />
        </div>
        <SelectInput
          label="Type"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          options={typeOptions}
          placeholder="All types"
          emptyHint="No vendors to filter yet"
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

      <Card title="Vendor Directory" flush>
        <DataTable
          columns={columns}
          /* Filtered here, so the export and the record count follow the
             filters rather than the whole sheet. */
          rows={visibleRows}
          // The filter bar owns the search, so the table does not offer a
          // second box that searches different things.
          searchable={false}
          loading={loading}
          error={error}
          onRetry={reload}
          exportName="Vendors"
          exportPdfColumns={pdfColumns}
          exportExcelColumns={excelColumns}
          emptyText={filtered ? "No vendor matches these filters" : "No vendors onboarded yet"}
        />
      </Card>
    </>
  );
}
