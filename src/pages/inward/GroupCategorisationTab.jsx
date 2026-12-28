import { useMemo, useState } from "react";
import { Layers, Pencil } from "lucide-react";
import Badge from "../../components/common/Badge";
import Button from "../../components/common/Button";
import Card from "../../components/common/Card";
import ConfirmDialog from "../../components/common/ConfirmDialog";
import DataTable from "../../components/common/DataTable";
import Modal from "../../components/common/Modal";
import { rowActionsColumn } from "../../components/common/rowActions";
import { Banner } from "../../components/common/States";
import { isWriteConfigured } from "../../config/driveSchema";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { useSheets } from "../../hooks/useSheets";
import { useUserNames } from "../../hooks/useUserNames";
import { deleteCategoryBreakup, saveCategoryLines } from "../../services/inwardService";
import { date, kg } from "../../utils/format";
import CategorisationEditDialog from "./CategorisationEditDialog";
import { categorisationRows, dispatchedCategoriesOf } from "./categorisation";
import GroupCategorySheet from "./GroupCategorySheet";

/**
 * Section 12.4 — the categorisation tab of MMRF, RRR on Wheels and Special
 * collection.
 *
 * Each of those three records a total on its own entry tab; this is where that
 * total is broken into waste categories afterwards, the same two-step shape
 * BWG daily and BWG Categorisation already have. Keeping it a separate tab
 * means the break-up can be done later, by someone else, without reopening the
 * entry — which is how the three actually work: the weight is known at the
 * gate, the sorting is finished afterwards.
 *
 * The break-up goes two levels deep, stream then material group, through
 * GroupCategorySheet. BWG keeps the full three levels on its own tab.
 *
 * View, Edit and Delete act on the break-up, not on the entry: the entry is
 * the weight, and it is corrected on its own tab. A row with no break-up yet
 * shows all three disabled rather than empty, so the table keeps one shape.
 *
 * Only an Admin gets Edit and Delete. A Supervisor may categorise an entry
 * that has not been categorised yet — that completes the record rather than
 * changing it — but replacing or removing a break-up rewrites figures stock,
 * the certificates and the reports are already built on. Section 3.3 sends a
 * Supervisor's change to a saved figure to a Super Admin for approval, and
 * Entry_Categories has no Approval_Status column to hold a pending break-up
 * in, so the honest thing is to withhold the action rather than apply it
 * unapproved.
 *
 * `source` carries everything the three differ by, so this component holds the
 * one copy of the logic they share.
 */
export default function GroupCategorisationTab({ source }) {
  const { user, isAdmin } = useAuth();
  const toast = useToast();
  const { data, loading, error, reload } = useSheets([
    source.sheet, "entryCategories", "dispatch", "dispatchLines",
  ]);
  const { nameOf } = useUserNames(); // the lines store a User_Id, not a name

  const [categorising, setCategorising] = useState(null);
  const [editing, setEditing] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [confirming, setConfirming] = useState(null);
  const [replacing, setReplacing] = useState(null);
  const [removing, setRemoving] = useState("");

  /** One row per entry to categorise, with the state of its break-up. */
  const rows = useMemo(
    () =>
      categorisationRows({
        entries: source.entriesOf(data),
        entryCategories: data.entryCategories,
        sourceType: source.type,
      }),
    [data, source]
  );

  /**
   * Which of an entry's categories have already been dispatched, so that
   * replacing its break-up would leave those dispatches drawing on stock that
   * was never collected. Asked per entry, only when one is about to be
   * replaced or looked at.
   */
  const dispatchedIn = (row) =>
    dispatchedCategoriesOf(row.lines, data.dispatch, data.dispatchLines);

  const mismatched = rows.filter((r) => r.Categorisation === "Does not match").length;

  /** The first break-up of an entry. Replacing one goes through Edit. */
  const submitCategories = async (lines) => {
    const { refId, collectionDate, label } = categorising;

    await saveCategoryLines({
      sourceType: source.type, entryRefId: refId, collectionDate, lines, user,
    });

    toast.success("Categories submitted", `${label} is now categorised.`);
    setCategorising(null);
    reload();
  };

  const open = (row) =>
    setCategorising({
      refId: row.refId,
      collectionDate: row.collectionDate,
      totalKg: row.totalKg,
      label: row.label,
    });

  const saved = ({ totalChanged, totalKg }) => {
    const row = editing;
    setEditing(null);
    toast.success(
      totalChanged ? "Entry updated" : "Break-up updated",
      totalChanged
        ? `${row.label} is now ${kg(totalKg)}, broken up against the new total.`
        : `${row.label} has been categorised again against its ${kg(totalKg)}.`
    );
    reload();
  };

  const confirmDelete = async () => {
    const row = confirming;
    if (!row) return;

    setRemoving(String(row.refId));
    try {
      await deleteCategoryBreakup({
        sourceType: source.type, entryRefId: row.refId, user,
      });
      setConfirming(null);
      toast.success(
        "Break-up deleted",
        `${row.label} is back to Pending — the entry and its weight are unchanged.`
      );
      reload();
    } catch (err) {
      toast.error("Could not delete the break-up", err.message);
    } finally {
      setRemoving("");
    }
  };

  /**
   * View / Edit / Delete, borrowed from the shared column so this table reads
   * like every other directory. All three act on the break-up, so an entry
   * that has none yet shows them disabled with the reason as their tooltip.
   */
  const actions = rowActionsColumn({
    idKey: "refId",
    canWrite: isWriteConfigured(),
    busyId: removing,
    labelFor: (r) => `the break-up of ${r.label}`,
    rowNotReady: (r) =>
      r.lines.length ? "" : "Not categorised yet — use Categorise first",
    onView: setViewing,
    /*
     * Replacing a break-up whose categories have already gone out would push
     * their stock negative, so that case is put to the person first rather
     * than carried out quietly.
     */
    onEdit: isAdmin
      ? (r) => (dispatchedIn(r).length ? setReplacing(r) : setEditing(r))
      : undefined,
    onDelete: isAdmin ? setConfirming : undefined,
  });

  /*
   * Categorising an entry for the first time takes the whole tab, the way BWG
   * Categorisation does: it is the task at hand, and the sheet is long.
   *
   * Editing one opens over the table instead, also as BWG does, and asks for
   * the total before the break-up — CategorisationEditDialog. An edit is a
   * change to something already recorded, and keeping the row it belongs to
   * behind the dialog is what makes it read as a change to that row rather
   * than a fresh entry — and closing it puts the list back exactly as it was.
   */
  if (categorising) {
    return (
      <GroupCategorySheet
        title="Categories of Waste"
        subtitle={`${categorising.label} · ${date(categorising.collectionDate)} · total ${kg(categorising.totalKg)}`}
        totalKg={categorising.totalKg}
        onSubmit={submitCategories}
        onCancel={() => setCategorising(null)}
      />
    );
  }

  return (
    <>
      {/*
        Only the two things the table cannot say for itself are announced here.
        How many entries are waiting, and whether they are all done, are in the
        Categories column of every row already — saying it again above the
        table is noise on a screen whose whole subject is that column.
      */}
      {!isWriteConfigured() && (
        <div style={{ marginBottom: 16 }}>
          <Banner tone="warn">
            Saving is not connected, so a break-up cannot be recorded yet.
          </Banner>
        </div>
      )}

      {isWriteConfigured() && mismatched > 0 && (
        <div style={{ marginBottom: 16 }}>
          <Banner tone="warn">
            {mismatched === 1
              ? "One break-up no longer adds up to its entry's total, most likely because "
              : `${mismatched} break-ups no longer add up to their entry's total, most likely because `}
            the total was corrected afterwards. Use Edit on those rows to re-enter it.
          </Banner>
        </div>
      )}

      <div>
        <Card title={source.title} subtitle={source.subtitle} flush>
          <DataTable
            rows={rows} loading={loading} error={error} onRetry={reload}
            exportName={source.exportName}
            emptyText={`No ${source.noun} entries yet`}
            columns={[
              {
                key: "collectionDate", header: "Date",
                render: (r) => date(r.collectionDate),
              },
              ...source.columns,
              {
                key: "totalKg", header: "Total collected", align: "right",
                render: (r) => kg(r.totalKg),
              },
              {
                key: "Categorised_Kg", header: "Categorised", align: "right",
                render: (r) => (r.lines.length ? kg(r.Categorised_Kg) : "—"),
              },
              {
                key: "Categorised_By", header: "Categorised by",
                render: (r) => nameOf(r.Categorised_By) || "—",
                exportValue: (r) => nameOf(r.Categorised_By),
              },
              {
                key: "Categorisation", header: "Categories",
                render: (r) => <Badge>{r.Categorisation}</Badge>,
              },
              {
                key: "categorise", header: "", sortable: false, align: "center",
                exportValue: () => "",
                render: (r) =>
                  r.lines.length ? null : (
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      disabled={!isWriteConfigured()}
                      title={
                        isWriteConfigured()
                          ? `Categorise ${r.label}`
                          : "Saving is not connected"
                      }
                      onClick={() => open(r)}
                    >
                      <Layers size={13} aria-hidden="true" />
                      Categorise
                    </button>
                  ),
              },
              actions,
            ]}
          />
        </Card>
      </div>

      {editing && (
        <CategorisationEditDialog
          key={editing.refId}
          open
          source={source}
          job={editing}
          onSaved={saved}
          onClose={() => setEditing(null)}
        />
      )}

      <Modal
        open={Boolean(viewing)}
        title="Category break-up"
        subtitle={viewing ? `${viewing.label} · ${date(viewing.collectionDate)}` : ""}
        onClose={() => setViewing(null)}
      >
        {viewing && (
          <>
            <table className="table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th>Sub-category</th>
                  <th className="u-right">Quantity</th>
                </tr>
              </thead>
              <tbody>
                {viewing.lines.map((line) => (
                  <tr key={line.Line_Id}>
                    <td>{line.Waste_Stream}</td>
                    <td>{line.Material_Group}</td>
                    <td className="u-right">
                      {kg(line.Quantity_Kg)}
                      {line.Unit === "Litre" && (
                        <span className="u-small u-muted"> ({line.Quantity_Entered} L)</span>
                      )}
                    </td>
                  </tr>
                ))}
                <tr>
                  <td colSpan={2}><b>Total categorised</b></td>
                  <td className="u-right"><b>{kg(viewing.Categorised_Kg)}</b></td>
                </tr>
                <tr>
                  <td colSpan={2}>Collected on this date</td>
                  <td className="u-right">{kg(viewing.totalKg)}</td>
                </tr>
              </tbody>
            </table>

            {viewing.Categorisation === "Does not match" && (
              <div style={{ marginTop: 14 }}>
                <Banner tone="warn">
                  This break-up adds up to {kg(viewing.Categorised_Kg)}, but the entry
                  records {kg(viewing.totalKg)}. Edit it to re-enter the break-up against
                  the current total.
                </Banner>
              </div>
            )}

            <div className="formactions">
              <Button variant="secondary" onClick={() => setViewing(null)}>Close</Button>
              {isAdmin && isWriteConfigured() && (
                <Button
                  onClick={() => {
                    const row = viewing;
                    setViewing(null);
                    if (dispatchedIn(row).length) setReplacing(row);
                    else setEditing(row);
                  }}
                >
                  <Pencil size={14} aria-hidden="true" />
                  Edit
                </Button>
              )}
            </div>
          </>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(replacing)}
        title="Some of this has already been dispatched"
        subtitle={replacing ? `${replacing.label} · ${date(replacing.collectionDate)}` : ""}
        message={
          replacing
            ? `${dispatchedIn(replacing).join(", ")} ` +
              `${dispatchedIn(replacing).length === 1 ? "has" : "have"} already been ` +
              "dispatched out of this entry. Re-entering the break-up moves its weight to " +
              "the sub-category totals, but those dispatches stay where they are — so the " +
              "categories named above would be left showing stock going out that nothing " +
              "was collected into."
            : ""
        }
        note="Carry on only if you are going to correct those dispatches too. Nothing is changed until the new break-up is submitted."
        confirmLabel="Re-enter the break-up"
        onConfirm={() => { const row = replacing; setReplacing(null); setEditing(row); }}
        onCancel={() => setReplacing(null)}
      />

      <ConfirmDialog
        open={Boolean(confirming)}
        title="Delete this category break-up?"
        subtitle={confirming ? `${confirming.label} · ${date(confirming.collectionDate)}` : ""}
        message={
          confirming
            ? `All ${confirming.lines.length} category ` +
              `${confirming.lines.length === 1 ? "line" : "lines"} ` +
              `(${kg(confirming.Categorised_Kg)}) will be removed, and will no longer ` +
              "count towards stock, certificates or reports. The entry itself and its " +
              `total of ${kg(confirming.totalKg)} are not touched, so it can be ` +
              "categorised again."
            : ""
        }
        note={
          confirming && dispatchedIn(confirming).length
            ? `${dispatchedIn(confirming).join(", ")} has already been dispatched out of ` +
              "this entry; deleting the break-up leaves those dispatches drawing on stock " +
              "that was never collected. A full copy is archived to Deleted_Items first, so " +
              "it can still be restored."
            : "A full copy is archived to Deleted_Items before the rows are removed, so the break-up can still be restored."
        }
        confirmLabel="Delete break-up"
        busy={Boolean(removing)}
        busyText="Deleting and archiving…"
        onConfirm={confirmDelete}
        onCancel={() => setConfirming(null)}
      />
    </>
  );
}
