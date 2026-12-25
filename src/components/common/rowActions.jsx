import { Eye, Pencil, Trash2 } from "lucide-react";

/**
 * A row left over from when deleting only set a status.
 *
 * Deleting now removes the row outright, so these only appear in sheets
 * written by the earlier behaviour. They cannot be edited — the record is
 * meant to be gone — but Delete stays available so they can be cleared out.
 */
export const isDeletedRow = (row) =>
  String(row?.Status || "").toLowerCase() === "deleted";

/**
 * The View / Edit / Delete column shared by every directory table.
 *
 * Centred, never sorted, and excluded from exports — buttons mean nothing in
 * a spreadsheet. Pass only the handlers a table supports: each button is left
 * out when its handler is missing, so a read-only list can offer View alone.
 *
 *   columns={[ ...theRealColumns, rowActionsColumn({ onView, onEdit, onDelete }) ]}
 *
 * `canWrite` false (saving not configured) leaves Edit and Delete visible but
 * disabled, with a tooltip saying why, rather than hiding them and making the
 * table look different depending on configuration.
 *
 * `rowNotReady` does the same for one row at a time: return why that row has
 * nothing to act on yet and all three buttons are shown disabled, carrying the
 * reason as their tooltip. A table that lists rows before they have a record —
 * BWG collection waiting to be categorised — keeps one shape that way, instead
 * of swapping the column for a note.
 */
export function rowActionsColumn({
  onView,
  onEdit,
  onDelete,
  canWrite = true,
  busyId = "",
  idKey = "",
  header = "Actions",
  disabledReason = "Saving is not connected",
  rowNotReady = () => "",
  labelFor = (row) => (idKey ? row[idKey] : "") || "this record",
}) {
  return {
    key: "actions",
    header,
    sortable: false,
    align: "center",
    exportValue: () => "",
    render: (row) => {
      const deleted = isDeletedRow(row);
      const busy = busyId && idKey && String(row[idKey]) === String(busyId);
      const label = labelFor(row);
      const notReady = rowNotReady(row);

      return (
        <div className="u-row" style={{ gap: 4, justifyContent: "center" }}>
          {onView && (
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => onView(row)}
              disabled={Boolean(notReady)}
              title={notReady || `View ${label}`}
            >
              <Eye size={13} aria-hidden="true" />
              View
            </button>
          )}

          {onEdit && !deleted && (
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => onEdit(row)}
              disabled={!canWrite || busy || Boolean(notReady)}
              title={notReady || (canWrite ? `Edit ${label}` : disabledReason)}
            >
              <Pencil size={13} aria-hidden="true" />
              Edit
            </button>
          )}

          {onDelete && (
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => onDelete(row)}
              disabled={!canWrite || busy || Boolean(notReady)}
              title={notReady || (canWrite ? `Delete ${label}` : disabledReason)}
            >
              {busy ? (
                <span className="btn__spinner" aria-hidden="true" />
              ) : (
                <Trash2 size={13} aria-hidden="true" />
              )}
              {busy ? "Deleting…" : "Delete"}
            </button>
          )}
        </div>
      );
    },
  };
}
