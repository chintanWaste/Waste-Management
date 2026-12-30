import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { num } from "../../utils/format";

/** Two weights that agree to within half a gram are the same weight. */
const TOLERANCE = 0.005;

const round = (n) => Number(n.toFixed(2));

/**
 * Available stock to dispatch, as stream > material group > category.
 *
 * The flat list said "Dry · Paper" on every paper row and left the reader to
 * add six of them up to see what paper there is. The same rows nested under
 * their group say it once and carry the group's own figure, which is the
 * number someone dispatching paper is actually working from — and it is the
 * shape the stock screen already uses, so the two read alike.
 *
 * A stream carries no purpose and no quantity. It is a heading — "Dry" is not
 * a material a vendor takes, and a weight entered against it had to be shared
 * down over the groups beneath to mean anything, which left the dispatch
 * recorded against materials nobody had chosen. The purpose and the weight are
 * asked for on the rows that name a material: the group, and under it the
 * category where the source is characterised that far.
 *
 * A figure on a group is still shared down over its categories, filling each
 * to its available weight in turn until the figure is used up — and the
 * categories show what they were filled with, so what will actually be
 * dispatched is on screen rather than implied.
 *
 * The figure on a group row is therefore never a second record of the same
 * kilos — it is the sum of its categories, which is why typing into a
 * category changes it straight away.
 *
 * It opens as an accordion: every stream closed, one open at a time, and
 * within it one group at a time. A dispatch is nearly always of one thing, so
 * the whole break-up laid out at once is a long list to scroll past to reach
 * the one line being typed into.
 *
 * Opening a second stream closes the first rather than adding to the list,
 * which is what keeps the screen the same height however much stock there is.
 * Nothing typed is lost by closing a level — the figures live in `amounts`,
 * not in the rows.
 *
 * While a search is running every match is shown open regardless, because a
 * row hidden inside a collapsed group would look like no match at all.
 *
 * Purpose is asked for here rather than once at the top, because one load can
 * leave for more than one reason — the paper to a recycler, the organics to a
 * composter. Like a quantity it is set on a group or a category and shared
 * down; a group whose categories disagree shows "Mixed" and setting it again
 * makes them agree. On submit the lines are grouped by purpose and saved as
 * one dispatch per purpose, so the purpose on a dispatch record still means
 * what it always did.
 *
 * `showCategories` is false for the sources that are only ever broken up as
 * far as the material group — MMRF, RRR on Wheels and Special collection.
 * Their stock is held under the group's own id, so a category line beneath it
 * would be the group's name printed twice, the second time dressed as
 * something finer than it is. Only BWG is characterised to the category, and
 * only BWG shows that level.
 */
export default function DispatchStockPicker({
  rows, amounts, onChange, onChangeMany,
  purposes, purposeOptions, onPurpose, onPurposeMany,
  searching, showCategories = true,
}) {
  const [openStream, setOpenStream] = useState(null);
  const [openGroup, setOpenGroup] = useState(null);

  /*
   * What is being typed into a parent box right now. The box otherwise shows
   * the sum of its categories, and a sum that corrects itself mid-keystroke —
   * 2 of an available 20 becoming 20 on the way to 25 — fights the person
   * typing. The draft is theirs until they leave the box.
   */
  const [draft, setDraft] = useState(null);

  /* Opening a stream closes whatever group was open inside the last one. */
  const toggleStream = (name) => {
    setOpenStream((prev) => (prev === name ? null : name));
    setOpenGroup(null);
  };

  const toggleGroup = (key) =>
    setOpenGroup((prev) => (prev === key ? null : key));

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

  /** What has been entered against a set of categories. */
  const entered = (items) =>
    round(items.reduce((sum, r) => sum + (Number(amounts[r.categoryId]) || 0), 0));

  /**
   * The purpose a set of categories agrees on, or null where they differ.
   * Blanks are ignored: a group half filled in is still heading one way.
   */
  const commonPurpose = (items) => {
    const set = new Set(items.map((r) => purposes[r.categoryId] || "").filter(Boolean));
    if (set.size === 0) return "";
    if (set.size === 1) return [...set][0];
    return null;
  };

  /** A purpose chosen on any row applies to every category under it. */
  const purposeSelect = (items) => {
    const common = commonPurpose(items);
    const mixed = common === null;
    return (
      <select
        className="select"
        value={mixed ? "" : common}
        title={
          mixed
            ? "These categories are going out for different reasons — choosing one here sets them all"
            : "Why this waste is leaving"
        }
        onChange={(e) => {
          const value = e.target.value;
          if (items.length === 1) onPurpose(items[0].categoryId, value);
          else onPurposeMany(Object.fromEntries(items.map((r) => [r.categoryId, value])));
        }}
      >
        <option value="">{mixed ? "Mixed…" : "Select…"}</option>
        {purposeOptions.map((opt) => (
          <option key={opt} value={opt}>{opt}</option>
        ))}
      </select>
    );
  };

  /**
   * A figure typed on a parent row, shared down over its categories: each
   * takes as much as it has, in the order they are listed, until the figure
   * runs out.
   *
   * More than the level holds is not quietly trimmed to what it holds. The
   * excess stays, on the last category, so it is a figure someone can see and
   * the screen can refuse: a box that silently answers 20 to a typed 200000
   * leaves the person believing they asked for something they did not get.
   * The over-draw it causes is the same one a category typed into directly
   * causes, and is caught the same way.
   */
  const spread = (items, target, level) => {
    let left = Math.max(0, Number(target) || 0);
    const next = {};
    items.forEach((item, i) => {
      const last = i === items.length - 1;
      const take = last ? left : Math.min(item.available, left);
      next[item.categoryId] = take > TOLERANCE ? String(round(take)) : "";
      left = round(left - take);
    });
    onChangeMany(next, level);
  };

  /** The value a parent box shows: what is being typed, else its own sum. */
  const parentValue = (key, items) => {
    if (draft?.key === key) return draft.text;
    const sum = entered(items);
    return sum > TOLERANCE ? String(sum) : "";
  };

  const parentInput = (key, items, available, level) => {
    const sum = entered(items);
    const over = sum > available + TOLERANCE;
    const full = !over && available > 0 && sum >= available - TOLERANCE;
    return (
      <>
        <input
          type="number" min="0" max={available} step="0.01"
          className={`input ${over ? "input--error" : ""}`}
          style={{ textAlign: "right" }} placeholder="0"
          title={
            full
              ? "Everything available here is already taken"
              : "Enter a total for this level — it is shared over the categories under it"
          }
          value={parentValue(key, items)}
          onChange={(e) => {
            setDraft({ key, text: e.target.value });
            spread(items, e.target.value, level);
          }}
          onBlur={() => setDraft(null)}
        />
        {over && (
          <div className="field__error">
            Only {num(available, 2)} kg available
          </div>
        )}
      </>
    );
  };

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
            <th style={{ width: 170 }}>Purpose</th>
            <th style={{ width: 170 }}>Quantity to dispatch (kg)</th>
          </tr>
        </thead>
        <tbody>
          {streams.map((stream) => {
            const streamOpen = searching || openStream === stream.name;

            return [
              <tr key={stream.name} className="stockrow stockrow--stream">
                <td>
                  <button
                    type="button"
                    className="stocktoggle"
                    onClick={() => toggleStream(stream.name)}
                    aria-expanded={streamOpen}
                  >
                    {streamOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    {stream.name}
                  </button>
                </td>
                <td className="u-right u-mono"><b>{figure(stream.available)}</b></td>
                {/*
                  * A stream is a heading, not a thing to dispatch. Its total
                  * is what it is worth knowing; the purpose and the weight are
                  * asked for on the rows that name an actual material.
                  */}
                <td />
                <td />
              </tr>,

              ...(streamOpen
                ? stream.groups.flatMap((group) => {
                    const key = `${stream.name}/${group.name}`;

                    /*
                     * A group that is the whole story — the only line under it
                     * is the group's own — takes the input itself. That is
                     * every group of a source categorised only to this level,
                     * and it keeps the figure on the row that names it.
                     */
                    const onlyLine =
                      !showCategories && group.items.length === 1 ? group.items[0] : null;
                    const groupOpen = !onlyLine && (searching || openGroup === key);
                    const over =
                      onlyLine &&
                      (Number(amounts[onlyLine.categoryId]) || 0) > onlyLine.available + TOLERANCE;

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
                              onClick={() => toggleGroup(key)}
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
                        <td>{purposeSelect(group.items)}</td>
                        {onlyLine ? (
                          <td>
                            <input
                              type="number" min="0" max={onlyLine.available} step="0.01"
                              className={`input ${over ? "input--error" : ""}`}
                              style={{ textAlign: "right" }} placeholder="0"
                              value={amounts[onlyLine.categoryId] ?? ""}
                              // This row is the group's own row, however it
                              // is drawn, so a figure typed here was typed
                              // on the group.
                              onChange={(e) =>
                                onChange(onlyLine.categoryId, e.target.value, "group")
                              }
                            />
                            {over && (
                              <div className="field__error">
                                Only {num(onlyLine.available, 2)} kg available
                              </div>
                            )}
                          </td>
                        ) : (
                          <td>{parentInput(key, group.items, group.available, "group")}</td>
                        )}
                      </tr>,

                      ...(groupOpen
                        ? group.items.map((r) => {
                            const value = Number(amounts[r.categoryId]) || 0;
                            const itemOver = value > r.available + TOLERANCE;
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
                                <td>{purposeSelect([r])}</td>
                                <td>
                                  <input
                                    type="number" min="0" max={r.available} step="0.01"
                                    className={`input ${itemOver ? "input--error" : ""}`}
                                    style={{ textAlign: "right" }} placeholder="0"
                                    value={amounts[r.categoryId] ?? ""}
                                    onChange={(e) =>
                                      onChange(r.categoryId, e.target.value, "category")
                                    }
                                  />
                                  {itemOver && (
                                    <div className="field__error">
                                      Only {num(r.available, 2)} kg available
                                    </div>
                                  )}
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
