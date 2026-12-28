import { useMemo, useState } from "react";
import { Pencil } from "lucide-react";
import Badge from "../../components/common/Badge";
import Button from "../../components/common/Button";
import Card from "../../components/common/Card";
import ConfirmDialog from "../../components/common/ConfirmDialog";
import DataTable from "../../components/common/DataTable";
import Modal from "../../components/common/Modal";
import RecordDetails from "../../components/common/RecordDetails";
import { rowActionsColumn } from "../../components/common/rowActions";
import { EmptyState } from "../../components/common/States";
import { DISPATCH, isWriteConfigured } from "../../config/driveSchema";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { deleteDispatch } from "../../services/dispatchService";
import { date, kg } from "../../utils/format";
import DispatchEditDialog from "./DispatchEditDialog";

/**
 * Section 14.6 — the dispatch list of one tab, with its category lines.
 *
 * View shows the whole record and its lines, and is open to anyone who can
 * see the tab. Edit and Delete are a Super Admin's alone: a dispatch is the
 * record of waste that has left the premises, and changing one moves stock,
 * the certificates built on it and every report that counts it — so it is
 * not work a Supervisor can do, nor one they can send for approval.
 */
export default function DispatchList({
  sourceType, dispatch, dispatchLines, vendors, mmrfs = [], data = null,
  loading, error, reload,
}) {
  const { user, isSuperAdmin } = useAuth();
  const toast = useToast();

  const [viewing, setViewing] = useState(null);
  const [editing, setEditing] = useState(null);
  const [confirming, setConfirming] = useState(null);
  const [removing, setRemoving] = useState("");

  const vendorName = useMemo(
    () => Object.fromEntries(vendors.map((v) => [v.Vendor_Code, v.Vendor_Name])),
    [vendors]
  );
  const mmrfName = useMemo(
    () => Object.fromEntries(mmrfs.map((m) => [m.MMRF_Code, m.MMRF_Name])),
    [mmrfs]
  );

  const rows = useMemo(
    () =>
      dispatch
        .filter(
          (d) =>
            d.Source_Type === sourceType &&
            String(d.Status || "").toLowerCase() !== "deleted"
        )
        .sort((a, b) => String(b.Dispatch_Date).localeCompare(String(a.Dispatch_Date))),
    [dispatch, sourceType]
  );

  const linesOf = (code) => dispatchLines.filter((l) => l.Dispatch_Code === code);

  const labelOf = (row) =>
    `${row.Dispatch_Code} · ${vendorName[row.Vendor_Code] || row.Vendor_Code}`;

  const confirmDelete = async () => {
    const row = confirming;
    if (!row) return;

    setRemoving(row.Dispatch_Code);
    try {
      const { lines } = await deleteDispatch({ code: row.Dispatch_Code, user });
      setConfirming(null);
      toast.success(
        `Dispatch ${row.Dispatch_Code} deleted`,
        `${kg(row.Total_Quantity_Kg)} is back in ${sourceType} stock` +
          (lines
            ? `, and its ${lines} category ${lines === 1 ? "line" : "lines"} were archived.`
            : ".")
      );
      reload?.();
    } catch (err) {
      toast.error("Could not delete the dispatch", err.message);
    } finally {
      setRemoving("");
    }
  };

  return (
    <>
      <Card title="Dispatch Entries" flush>
        <DataTable
          rows={rows} loading={loading} error={error} onRetry={reload}
          exportName={`Dispatch_${sourceType}`} emptyText="No dispatches yet"
          columns={[
            {
              key: "Dispatch_Code", header: "Code",
              render: (r) => <span className="table__code">{r.Dispatch_Code}</span>,
            },
            { key: "Dispatch_Date", header: "Date", render: (r) => date(r.Dispatch_Date) },
            ...(sourceType === "MMRF"
              ? [{
                  key: "Source_Ref", header: "Centre",
                  render: (r) => mmrfName[r.Source_Ref] || r.Source_Ref || "—",
                }]
              : []),
            {
              key: "Vendor_Code", header: "Vendor",
              render: (r) => `${r.Vendor_Code} — ${vendorName[r.Vendor_Code] || "Unknown"}`,
            },
            { key: "Purpose", header: "Purpose" },
            {
              key: "Total_Quantity_Kg", header: "Total", align: "right",
              render: (r) => kg(r.Total_Quantity_Kg),
            },
            { key: "Financials", header: "Financials" },
            { key: "Status", header: "Status", render: (r) => <Badge>{r.Status || "Active"}</Badge> },
            rowActionsColumn({
              idKey: "Dispatch_Code",
              canWrite: isWriteConfigured(),
              busyId: removing,
              labelFor: (r) => r.Dispatch_Code,
              onView: setViewing,
              // A dispatch moves stock and the certificates raised on it, so
              // correcting or removing one is a Super Admin's call alone.
              onEdit: isSuperAdmin ? setEditing : undefined,
              onDelete: isSuperAdmin ? setConfirming : undefined,
            }),
          ]}
        />
      </Card>

      <Modal
        open={Boolean(viewing)}
        title={viewing?.Dispatch_Code || ""}
        subtitle={
          viewing
            ? `${date(viewing.Dispatch_Date)} · ${viewing.Purpose} · ${kg(viewing.Total_Quantity_Kg)}`
            : ""
        }
        onClose={() => setViewing(null)}
      >
        <RecordDetails tab={DISPATCH.tab} row={viewing} hide={["Dispatch_Code"]} />

        <div className="formsection">
          <div className="formsection__title">Category lines</div>
          {!viewing || linesOf(viewing.Dispatch_Code).length === 0 ? (
            <EmptyState
              title="No Category Lines"
              text="This dispatch was recorded as a total only."
            />
          ) : (
            <div className="tablewrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Category</th>
                    <th className="u-right">Quantity</th>
                  </tr>
                </thead>
                <tbody>
                  {linesOf(viewing.Dispatch_Code).map((l) => (
                    <tr key={l.Line_Id}>
                      <td>
                        {l.Waste_Category}
                        <div className="u-small u-muted">{l.Waste_Stream} · {l.Material_Group}</div>
                      </td>
                      <td className="u-right u-mono">{kg(l.Quantity_Kg)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="formactions">
          <Button variant="secondary" onClick={() => setViewing(null)}>Close</Button>
          {viewing && isSuperAdmin && isWriteConfigured() && (
            <Button onClick={() => { setEditing(viewing); setViewing(null); }}>
              <Pencil size={14} aria-hidden="true" />
              Edit
            </Button>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirming)}
        title="Delete this dispatch?"
        subtitle={confirming ? labelOf(confirming) : ""}
        message={
          confirming
            ? `${kg(confirming.Total_Quantity_Kg)} and its category lines will be removed. ` +
              "The quantity returns to stock, and any vendor certificate raised against " +
              "this dispatch will cover that much less."
            : ""
        }
        note="A full copy is archived to Deleted_Items before the rows are removed, so the dispatch can still be restored."
        confirmLabel="Delete dispatch"
        busy={Boolean(removing)}
        busyText="Deleting and archiving…"
        onConfirm={confirmDelete}
        onCancel={() => setConfirming(null)}
      />

      {editing && (
        <DispatchEditDialog
          key={editing.Dispatch_Code}
          open
          row={editing}
          lines={linesOf(editing.Dispatch_Code)}
          data={
            data || {
              vendors, dispatch, dispatchLines, entryCategories: [], inwardMmrf: [],
            }
          }
          onSaved={() => { setEditing(null); reload?.(); }}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}
