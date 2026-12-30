import { useCallback, useMemo, useState } from "react";
import { Pencil } from "lucide-react";
import Badge from "../../components/common/Badge";
import Button from "../../components/common/Button";
import Card from "../../components/common/Card";
import ConfirmDialog from "../../components/common/ConfirmDialog";
import DataTable from "../../components/common/DataTable";
import { SelectInput } from "../../components/common/Field";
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
 * The list says what left, not which record it is filed under. A dispatch
 * code is a reference someone needs when they are already looking at one
 * dispatch — it tells nobody scanning the table what the lorry took — and the
 * centre column said "MMRF pooled" on every row from the day MMRF stopped
 * being dispatched per centre. Both are gone; the stream and the material
 * group of the dispatch's own lines are in their place, a column each, which
 * is the question the table is read to answer. A column each rather than one
 * because they are two different things to scan down, and because a sort or a
 * search on the stream should not be answered by a material group. The code
 * is still on the View dialog, in the delete confirmation and in the export.
 *
 * View shows the whole record and its lines, and is open to anyone who can
 * see the tab. Edit and Delete are a Super Admin's alone: a dispatch is the
 * record of waste that has left the premises, and changing one moves stock,
 * the certificates built on it and every report that counts it — so it is
 * not work a Supervisor can do, nor one they can send for approval.
 */
export default function DispatchList({
  sourceType, dispatch, dispatchLines, vendors, data = null,
  loading, error, reload,
}) {
  const { user, isSuperAdmin } = useAuth();
  const toast = useToast();

  // What the list is narrowed to. The search box answers "find this one";
  // these answer "show me everything of this kind", which is the question the
  // table is scanned for — what went for composting, what paper left at all.
  const [streamFilter, setStreamFilter] = useState("");
  const [groupFilter, setGroupFilter] = useState("");
  const [purposeFilter, setPurposeFilter] = useState("");

  const [viewing, setViewing] = useState(null);
  const [editing, setEditing] = useState(null);
  const [confirming, setConfirming] = useState(null);
  const [removing, setRemoving] = useState("");

  const vendorName = useMemo(
    () => Object.fromEntries(vendors.map((v) => [v.Vendor_Code, v.Vendor_Name])),
    [vendors]
  );
  /**
   * What each dispatch was made of: every stream with the material groups
   * taken from it, in the order the lines were saved.
   */
  const breakdown = useMemo(() => {
    const byCode = new Map();
    for (const line of dispatchLines) {
      const code = line.Dispatch_Code;
      if (!byCode.has(code)) byCode.set(code, new Map());
      const streams = byCode.get(code);
      const stream = line.Waste_Stream || "Unspecified";
      if (!streams.has(stream)) streams.set(stream, new Set());
      streams.get(stream).add(line.Material_Group || "Unspecified");
    }
    return byCode;
  }, [dispatchLines]);

  /**
   * Streams whose weight was typed on the stream row, from the line's own
   * record of it: Map(Dispatch_Code -> Set(stream)).
   *
   * A dispatch whose lines carry no level at all was made before the column
   * existed, or into a Sheet that has not got the column yet — those are left
   * out here and fall back to being worked out from the stock, below.
   */
  const declared = useMemo(() => {
    /* Dispatch_Code -> stream -> whether every line of it was typed on the
       stream row. One group filled in by hand makes the stream no longer the
       thing that was dispatched, so the groups are named again. */
    const seen = new Map();
    for (const line of dispatchLines) {
      if (!line.Entered_At) continue;
      const code = line.Dispatch_Code;
      if (!seen.has(code)) seen.set(code, new Map());
      const streams = seen.get(code);
      const stream = line.Waste_Stream || "Unspecified";
      const atStream = line.Entered_At === "stream";
      streams.set(stream, streams.has(stream) ? streams.get(stream) && atStream : atStream);
    }

    const byCode = new Map();
    for (const [code, streams] of seen) {
      const whole = new Set();
      for (const [stream, all] of streams) if (all) whole.add(stream);
      byCode.set(code, whole);
    }
    return byCode;
  }, [dispatchLines]);

  /**
   * What to name under a stream: its material groups, or the stream itself
   * where the stream is what was dispatched.
   *
   * Only what the line itself recorded counts. This was worked out from the
   * stock as well, for the dispatches saved before the level could be
   * recorded — but that reading moves. It depends on what else had been
   * categorised and dispatched by then, so a row already on screen changed
   * its mind the next time anything was collected, and a table of finished
   * work should not do that. A line with no level recorded is shown as it was
   * saved: its material group, the same tomorrow as today.
   */
  const groupsFor = useCallback(
    (code, stream, groups) =>
      declared.get(code)?.has(stream) ? stream : [...groups].join(", "),
    [declared]
  );

  const rows = useMemo(
    () =>
      dispatch
        .filter(
          (d) =>
            d.Source_Type === sourceType &&
            String(d.Status || "").toLowerCase() !== "deleted"
        )
        .sort(
          (a, b) =>
            String(b.Dispatch_Date).localeCompare(String(a.Dispatch_Date)) ||
            // Without the code on screen, two dispatches on one date would
            // otherwise sit in whatever order the Sheet returned them. Newest
            // first within the day keeps a fresh entry at the top.
            String(b.Dispatch_Code).localeCompare(String(a.Dispatch_Code))
        )
        /*
         * The break-up is written onto the row as plain text as well as
         * drawn. The table searches, sorts and exports what the row holds
         * under a column's key, so without this the new column would be
         * unsearchable and would export empty.
         */
        .map((d) => {
          const streams = breakdown.get(d.Dispatch_Code) || new Map();
          return {
            ...d,
            Waste_Stream: [...streams.keys()].join(", ") || "Total only",
            Material_Group:
              [...streams]
                .map(([stream, groups]) => groupsFor(d.Dispatch_Code, stream, groups))
                .filter(Boolean)
                .join(", ") || "—",
          };
        }),
    [dispatch, sourceType, breakdown, groupsFor]
  );

  /**
   * The choices each filter offers, taken from the dispatches this tab
   * actually holds. A list offering a stream nothing was ever dispatched from
   * invites a filter that answers "no records", which is not a question worth
   * being able to ask.
   */
  const choices = useMemo(() => {
    const streams = new Set();
    const groups = new Set();
    const purposes = new Set();

    for (const row of rows) {
      if (row.Purpose) purposes.add(row.Purpose);
      const byStream = breakdown.get(row.Dispatch_Code);
      if (!byStream) continue;
      for (const [stream, inStream] of byStream) {
        streams.add(stream);
        for (const group of inStream) groups.add(group);
      }
    }

    const sorted = (set) => [...set].sort((a, b) => a.localeCompare(b));
    return { streams: sorted(streams), groups: sorted(groups), purposes: sorted(purposes) };
  }, [rows, breakdown]);

  const filtered = useMemo(() => {
    if (!streamFilter && !groupFilter && !purposeFilter) return rows;

    return rows.filter((row) => {
      if (purposeFilter && row.Purpose !== purposeFilter) return false;
      if (!streamFilter && !groupFilter) return true;

      // A dispatch recorded as a total only belongs to no stream or group, so
      // either of those filters excludes it rather than quietly keeping it.
      const byStream = breakdown.get(row.Dispatch_Code);
      if (!byStream) return false;

      if (streamFilter && !byStream.has(streamFilter)) return false;
      if (
        groupFilter &&
        ![...byStream].some(
          ([stream, groups]) =>
            (!streamFilter || stream === streamFilter) && groups.has(groupFilter)
        )
      ) {
        return false;
      }
      return true;
    });
  }, [rows, breakdown, streamFilter, groupFilter, purposeFilter]);

  const filtering = Boolean(streamFilter || groupFilter || purposeFilter);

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
      {(choices.streams.length > 0 || choices.purposes.length > 0) && (
        <div className="filterbar">
          {choices.streams.length > 0 && (
            <SelectInput
              label="Stream" value={streamFilter}
              onChange={(e) => setStreamFilter(e.target.value)}
              options={choices.streams.map((s) => ({ value: s, label: s }))}
              placeholder="All streams"
            />
          )}

          {choices.groups.length > 0 && (
            <SelectInput
              label="Material group" value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value)}
              options={choices.groups.map((g) => ({ value: g, label: g }))}
              placeholder="All material groups"
            />
          )}

          {choices.purposes.length > 0 && (
            <SelectInput
              label="Purpose" value={purposeFilter}
              onChange={(e) => setPurposeFilter(e.target.value)}
              options={choices.purposes.map((p) => ({ value: p, label: p }))}
              placeholder="All purposes"
            />
          )}

          <div className="u-grow" />
          <button
            className="btn btn--secondary"
            disabled={!filtering}
            onClick={() => { setStreamFilter(""); setGroupFilter(""); setPurposeFilter(""); }}
          >
            Clear filters
          </button>
        </div>
      )}

      <Card title="Dispatch Entries" flush>
        <DataTable
          rows={filtered} loading={loading} error={error} onRetry={reload}
          exportName={`Dispatch_${sourceType}`}
          emptyText={filtering ? "No dispatch matches these filters" : "No dispatches yet"}
          columns={[
            { key: "Dispatch_Date", header: "Date", render: (r) => date(r.Dispatch_Date) },
            {
              key: "Waste_Stream", header: "Stream",
              /*
               * A dispatch drawing on two streams gets a row each, and the
               * material group column lines up with them because it is drawn
               * from the same list in the same order.
               */
              render: (r) => {
                const streams = breakdown.get(r.Dispatch_Code);
                /*
                 * No lines means a total recorded on its own — every MMRF
                 * dispatch made before MMRF was categorised. It says so,
                 * rather than leaving a blank that reads as still loading.
                 */
                if (!streams || streams.size === 0) {
                  return <span className="u-small u-muted">Total only</span>;
                }
                return [...streams.keys()].map((stream) => <div key={stream}>{stream}</div>);
              },
            },
            {
              key: "Material_Group", header: "Material group",
              render: (r) => {
                const streams = breakdown.get(r.Dispatch_Code);
                if (!streams || streams.size === 0) return <span className="u-muted">—</span>;
                return [...streams].map(([stream, groups]) => (
                  <div key={stream}>{groupsFor(r.Dispatch_Code, stream, groups)}</div>
                ));
              },
            },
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
