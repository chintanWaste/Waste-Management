import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { num } from "../../utils/format";

/**
 * Available stock to dispatch, as stream > material group > category.
 *
 * The flat list said "Dry · Paper" on every paper row and left the reader to
 * add six of them up to see what paper there is. The same rows nested under
 * their group say it once and carry the group's own figure, which is the
 * number someone dispatching paper is actually working from — and it is the
 * shape the stock screen already uses, so the two read alike.
 *
 * Everything starts open: this is a form to type into, not a report to
 * explore, and a stream that has to be opened before a figure can be entered
 * is a click in the way. Closing one is for tidying a long list.
 *
 * While a search is running every match is shown open regardless, because a
 * row hidden inside a collapsed group would look like no match at all.
 *
 * `showCategories` is false for the sources that are only ever broken up as
 * far as the material group — MMRF, RRR on Wheels and Special collection.
 * Their stock is held under the group's own id, so a category line beneath it
 * would be the group's name printed twice, the second time dressed as
 * something finer than it is. Only BWG is characterised to the category, and
 * only BWG shows that level.
 */
export default function DispatchStockPicker({
  rows, amounts, onChange, searching, showCategories = true,
}) {
  const [closedStreams, setClosedStreams] = useState(() => new Set());
  const [closedGroups, setClosedGroups] = useState(() => new Set());

  const toggle = (set, key, update) => {
    const next = new Set(set);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    update(next);
  };

  /** The rows nested under their stream and group, with each level's totals. */
  const streams = useMemo(() => {
    const out = [];
    for (const row of rows) {
      let stream = out.find((s) => s.name === row.stream);
      if (!stream) {
        stream = { name: row.stream, groups: [], available: 0 };
        out.push(stream);
      }
      let group = stream.groups.find((g) => g.name === row.group);
      if (!group) {
        group = { name: row.group, items: [], available: 0 };
        stream.groups.push(group);
      }
      group.items.push(row);
      group.available += row.available;
      stream.available += row.available;
    }
    return out;
  }, [rows]);

  /** What has been typed so far, per group and per stream. */
  const entered = (items) =>
    items.reduce((sum, r) => sum + (Number(amounts[r.categoryId]) || 0), 0);

  const figure = (value) => (value ? num(value, 2) : "—");

  return (
    <div className="tablewrap">
      <table className="table stocktable">
        <thead>
          <tr>
            <th>
              {showCategories
                ? "Stream · material group · category"
                : "Stream · material group"}
            </th>
            <th className="u-right">Available (kg)</th>
            <th style={{ width: 170 }}>Quantity to dispatch (kg)</th>
          </tr>
        </thead>
        <tbody>
          {streams.map((stream) => {
            const streamOpen = searching || !closedStreams.has(stream.name);
            const streamEntered = stream.groups.reduce(
              (sum, g) => sum + entered(g.items),
              0
            );

            return [
              <tr key={stream.name} className="stockrow stockrow--stream">
                <td>
                  <button
                    type="button"
                    className="stocktoggle"
                    onClick={() => toggle(closedStreams, stream.name, setClosedStreams)}
                    aria-expanded={streamOpen}
                  >
                    {streamOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    {stream.name}
                  </button>
                </td>
                <td className="u-right u-mono"><b>{figure(stream.available)}</b></td>
                <td className="u-right u-mono">{figure(streamEntered)}</td>
              </tr>,

              ...(streamOpen
                ? stream.groups.flatMap((group) => {
                    const key = `${stream.name}/${group.name}`;
                    const groupEntered = entered(group.items);

                    /*
                     * A group that is the whole story — the only line under it
                     * is the group's own — takes the input itself. That is
                     * every group of a source categorised only to this level,
                     * and it keeps the figure on the row that names it.
                     */
                    const onlyLine =
                      !showCategories && group.items.length === 1 ? group.items[0] : null;
                    const groupOpen =
                      !onlyLine && (searching || !closedGroups.has(key));
                    const over =
                      onlyLine &&
                      (Number(amounts[onlyLine.categoryId]) || 0) > onlyLine.available + 0.005;

                    return [
                      <tr key={key} className="stockrow stockrow--group">
                        <td>
                          {onlyLine ? (
                            <span className="stocktoggle stocktoggle--indent">
                              {group.name}
                              {onlyLine.certificate === "Required" && (
                                <span className="badge badge--info" style={{ marginLeft: 8 }}>
                                  Certificate
                                </span>
                              )}
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="stocktoggle stocktoggle--indent"
                              onClick={() => toggle(closedGroups, key, setClosedGroups)}
                              aria-expanded={groupOpen}
                            >
                              {groupOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                              {group.name}
                              <span className="u-small u-muted" style={{ marginLeft: 6 }}>
                                {group.items.length}
                              </span>
                            </button>
                          )}
                        </td>
                        <td className="u-right u-mono"><b>{figure(group.available)}</b></td>
                        {onlyLine ? (
                          <td>
                            <input
                              type="number" min="0" max={onlyLine.available} step="0.01"
                              className={`input ${over ? "input--error" : ""}`}
                              style={{ textAlign: "right" }} placeholder="0"
                              value={amounts[onlyLine.categoryId] ?? ""}
                              onChange={(e) => onChange(onlyLine.categoryId, e.target.value)}
                            />
                          </td>
                        ) : (
                          <td className="u-right u-mono">{figure(groupEntered)}</td>
                        )}
                      </tr>,

                      ...(groupOpen
                        ? group.items.map((r) => {
                            const value = Number(amounts[r.categoryId]) || 0;
                            const over = value > r.available + 0.005;
                            return (
                              <tr key={r.categoryId} className="stockrow stockrow--item">
                                <td className="stockitem">
                                  {r.name}
                                  {r.certificate === "Required" && (
                                    <span
                                      className="badge badge--info"
                                      style={{ marginLeft: 8 }}
                                    >
                                      Certificate
                                    </span>
                                  )}
                                </td>
                                <td className="u-right u-mono">{num(r.available, 2)}</td>
                                <td>
                                  <input
                                    type="number" min="0" max={r.available} step="0.01"
                                    className={`input ${over ? "input--error" : ""}`}
                                    style={{ textAlign: "right" }} placeholder="0"
                                    value={amounts[r.categoryId] ?? ""}
                                    onChange={(e) => onChange(r.categoryId, e.target.value)}
                                  />
                                </td>
                              </tr>
                            );
                          })
                        : []),
                    ];
                  })
                : []),
            ];
          })}
        </tbody>
      </table>
    </div>
  );
}
