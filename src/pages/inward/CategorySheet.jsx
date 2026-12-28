import { useMemo, useState } from "react";
import { Check, X } from "lucide-react";
import Button from "../../components/common/Button";
import { SearchBox } from "../../components/common/Field";
import { Banner, EmptyState, Loading } from "../../components/common/States";
import { SETTING } from "../../config/appConfig";
import { useSettings } from "../../context/SettingsContext";
import { useCategories } from "../../hooks/useCategories";
import { kg, num } from "../../utils/format";

/**
 * "Categories of waste" — specification section 12.4.
 *
 * Shared by RRR on Wheels, Special collection and BWG characterisation.
 * Submit is enabled only when the categories add up exactly to the total.
 * Used Cooking Oil is entered in litres and converted at the Settings factor,
 * so it counts in the kg total like every other category.
 */
export default function CategorySheet({
  title, subtitle, totalKg, onSubmit, onCancel, initialAmounts,
  /**
   * The boxes, when the screen around the sheet needs to read them as they
   * are typed — the edit dialog does, to tell an edit that changed something
   * from one that changed nothing. Left out, the sheet keeps them itself.
   */
  amounts: controlledAmounts,
  onAmountsChange,
  submitLabel = "Submit categories",
  /** A reason outside the sheet to hold Save back, and what to say about it. */
  submitDisabled = false,
  submitHint = "",
}) {
  const { number } = useSettings();
  const { grouped, loading } = useCategories();
  const litreToKg = number(SETTING.litreToKgFactor, 0.92);

  // A sheet opened over a break-up that already exists starts from it, so
  // what was counted before is on screen to correct rather than to remember.
  const [ownAmounts, setOwnAmounts] = useState(() => ({ ...initialAmounts }));
  const amounts = controlledAmounts ?? ownAmounts;
  const setAmounts = (update) => {
    const next = typeof update === "function" ? update(amounts) : update;
    if (onAmountsChange) onAmountsChange(next);
    else setOwnAmounts(next);
  };
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  /** Entered value converted to kg — litres multiplied by the factor. */
  const toKg = (category, entered) => {
    const n = Number(entered);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return category.unit === "Litre" ? n * litreToKg : n;
  };

  const lines = useMemo(() => {
    const out = [];
    for (const stream of grouped) {
      for (const group of stream.groups) {
        for (const category of group.items) {
          const entered = amounts[category.id];
          if (entered === undefined || entered === "") continue;
          const quantityKg = toKg(category, entered);
          if (quantityKg <= 0) continue;
          out.push({
            categoryId: category.id,
            name: category.name,
            group: category.group,
            stream: category.stream,
            unit: category.unit,
            quantityEntered: Number(entered),
            quantityKg: Number(quantityKg.toFixed(2)),
          });
        }
      }
    }
    return out;
  }, [amounts, grouped, litreToKg]);

  /**
   * Running subtotals for each material group and each stream, in kg.
   *
   * Built from `lines`, which covers the whole master rather than whatever
   * the search box happens to be showing — narrowing the list on screen must
   * not change what a group or stream is reported to hold. Litres are already
   * converted in `lines`, so these add up in the same unit as the footer.
   */
  const subtotals = useMemo(() => {
    const byGroup = {};
    const byStream = {};
    for (const line of lines) {
      const key = `${line.stream}|${line.group}`;
      byGroup[key] = (byGroup[key] || 0) + line.quantityKg;
      byStream[line.stream] = (byStream[line.stream] || 0) + line.quantityKg;
    }
    return { byGroup, byStream };
  }, [lines]);

  /**
   * The same subtotals as a list, for the summary at the foot of the sheet.
   *
   * Streams and groups keep the master's order, and only the ones carrying
   * weight are listed — the summary is there to be read back against the
   * weighbridge figure, so an empty group would only pad it.
   */
  const summary = useMemo(
    () =>
      grouped
        .map((stream) => ({
          stream: stream.stream,
          total: subtotals.byStream[stream.stream] || 0,
          groups: stream.groups
            .map((g) => ({
              group: g.group,
              total: subtotals.byGroup[`${stream.stream}|${g.group}`] || 0,
            }))
            .filter((g) => g.total > 0),
        }))
        .filter((s) => s.total > 0),
    [grouped, subtotals]
  );

  const entered = lines.reduce((sum, l) => sum + l.quantityKg, 0);
  const target = Number(totalKg) || 0;
  const remaining = Number((target - entered).toFixed(2));
  const balanced = Math.abs(remaining) < 0.005 && target > 0;

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return grouped;
    return grouped
      .map((stream) => ({
        ...stream,
        groups: stream.groups
          .map((g) => ({ ...g, items: g.items.filter((c) => c.name.toLowerCase().includes(q)) }))
          .filter((g) => g.items.length),
      }))
      .filter((s) => s.groups.length);
  }, [grouped, query]);

  const submit = async () => {
    setSaving(true);
    setError("");
    try {
      await onSubmit(lines);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <Loading text="Loading the category master…" />;

  if (!grouped.length) {
    return (
      <EmptyState
        title="No Waste Categories"
        text="The Waste_Categories tab is empty. Import the template into the Google Sheet first."
      />
    );
  }

  return (
    <div className="catsheet">
      <header className="catsheet__head">
        <div>
          <div className="card__title">{title}</div>
          {subtitle && <div className="u-small u-muted">{subtitle}</div>}
        </div>
        <SearchBox value={query} onChange={setQuery} placeholder="Find a category…" />
      </header>

      {error && <div style={{ padding: "0 16px" }}><Banner tone="danger">{error}</Banner></div>}

      <div className="catsheet__body">
        {visible.length === 0 ? (
          <EmptyState title="No Category Matches" text="Clear the search to see the full master." />
        ) : (
          visible.map((stream) => (
            <section key={stream.stream} className="catgroup">
              <h3 className="catgroup__stream">
                <span>{stream.stream}</span>
                <span className="catgroup__total">
                  Total {stream.stream.toLowerCase()}:{" "}
                  <b>{kg(subtotals.byStream[stream.stream] || 0)}</b>
                </span>
              </h3>
              {stream.groups.map((group) => (
                <div key={group.group} className="catgroup__material">
                  <div className="catgroup__materialname">
                    <span>{group.group}</span>
                  </div>
                  <div className="catgrid">
                    {group.items.map((category) => {
                      const value = amounts[category.id] ?? "";
                      const asKg = toKg(category, value);
                      return (
                        <label key={category.id} className={`catrow ${value ? "catrow--filled" : ""}`}>
                          <span className="catrow__name">{category.name}</span>
                          <span className="catrow__input">
                            <input
                              type="number" min="0" step="0.01" inputMode="decimal"
                              className="input" placeholder="0"
                              value={value}
                              onChange={(e) =>
                                setAmounts((a) => ({ ...a, [category.id]: e.target.value }))
                              }
                            />
                            <span className="catrow__unit">{category.unit === "Litre" ? "L" : "kg"}</span>
                          </span>
                          {category.unit === "Litre" && (
                            <span className="catrow__convert">
                              {value ? `= ${num(asKg, 2)} kg` : `× ${litreToKg} kg/L`}
                            </span>
                          )}
                        </label>
                      );
                    })}
                  </div>

                  {/*
                    Closes the group, under the last row it adds up. Shown
                    from the start, reading 0.00 kg, so the line the figure
                    will appear on is already there to look at — a total that
                    only materialises once something is typed is easy to miss.
                  */}
                  <div className="cattotal">
                    <span>Total {group.group.toLowerCase()}</span>
                    <b>{kg(subtotals.byGroup[`${stream.stream}|${group.group}`] || 0)}</b>
                  </div>
                </div>
              ))}

              {/* …and this closes the stream, after its last group. */}
              <div className="cattotal cattotal--stream">
                <span>Total {stream.stream.toLowerCase()}</span>
                <b>{kg(subtotals.byStream[stream.stream] || 0)}</b>
              </div>
            </section>
          ))
        )}

        <div className="cattotal cattotal--grand">
          <span>Total waste</span>
          <b>{kg(entered)}</b>
        </div>

        {/*
          What has been entered so far, added up a second time where it can be
          read in one go. Each group and stream closes with its own figure, but
          those are spread down a long sheet; this is the break-up the
          supervisor checks against the day's weight before submitting.

          It is built from every line, not the ones on screen, so searching
          never changes it.
        */}
        {summary.length > 0 && (
          <section className="cattotals">
            <h3 className="cattotals__head">Total by category</h3>
            {summary.map((stream) => (
              <div key={stream.stream} className="cattotals__stream">
                <div className="cattotals__row cattotals__row--stream">
                  <span>{stream.stream}</span>
                  <b>{kg(stream.total)}</b>
                </div>
                {stream.groups.map((group) => (
                  <div key={group.group} className="cattotals__row">
                    <span>{group.group}</span>
                    <span>{kg(group.total)}</span>
                  </div>
                ))}
              </div>
            ))}

            <div className="cattotals__row cattotals__row--grand">
              <span>Total entered</span>
              <b>{kg(entered)}</b>
            </div>
            <div className="cattotals__row">
              <span>Collected on this date</span>
              <span>{kg(target)}</span>
            </div>
            <div
              className={`cattotals__row cattotals__row--grand ${
                balanced ? "cattotals__row--ok" : "cattotals__row--off"
              }`}
            >
              <span>{balanced ? "Balanced" : remaining > 0 ? "Still to enter" : "Over by"}</span>
              <b>{balanced ? kg(0) : kg(Math.abs(remaining))}</b>
            </div>
          </section>
        )}
      </div>

      <footer className={`catsheet__foot ${balanced ? "catsheet__foot--ok" : ""}`}>
        <div className="catsheet__counter">
          Entered: <b>{kg(entered)}</b> of <b>{kg(target)}</b>
          {" — "}
          {balanced ? (
            <span className="catsheet__balanced"><Check size={14} aria-hidden="true" /> balanced</span>
          ) : remaining > 0 ? (
            <>Remaining: <b>{kg(remaining)}</b></>
          ) : (
            <span className="catsheet__over">Over by <b>{kg(Math.abs(remaining))}</b></span>
          )}
        </div>

        <div className="u-row">
          {submitHint && balanced && submitDisabled && (
            <span className="u-small u-muted">{submitHint}</span>
          )}
          {onCancel && (
            <Button variant="secondary" onClick={onCancel} disabled={saving}>
              <X size={15} aria-hidden="true" />Cancel
            </Button>
          )}
          <Button onClick={submit} disabled={!balanced || saving || submitDisabled}>
            {saving ? "Saving…" : submitLabel}
          </Button>
        </div>
      </footer>
    </div>
  );
}
