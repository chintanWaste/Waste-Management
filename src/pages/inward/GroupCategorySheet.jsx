import { useMemo, useState } from "react";
import { Check, X } from "lucide-react";
import Button from "../../components/common/Button";
import { SearchBox } from "../../components/common/Field";
import { Banner, EmptyState, Loading } from "../../components/common/States";
import { SETTING } from "../../config/appConfig";
import { useSettings } from "../../context/SettingsContext";
import { useCategories } from "../../hooks/useCategories";
import { kg, num } from "../../utils/format";
import { balanceOf, buildGroupLines, groupKg, streamTotals } from "./categorisation";

/**
 * "Categories of waste", recorded two levels deep — specification section 12.4.
 *
 * Shared by MMRF, RRR on Wheels and Special collection. These three are
 * weighed and broken up on the spot, where sorting goes as far as the material
 * group — Dry > Paper, Wet > Organic — and no further. So one figure is
 * entered per group, and the individual categories under it are not asked for.
 *
 * BWG characterisation is the exception and keeps the full three levels: it is
 * a sampling exercise, and the individual categories are the point of it. It
 * uses CategorySheet instead, which is why that component is left alone.
 *
 * A group-level line is still a line like any other — it carries the group's
 * own Category_Id (see `groupCategoryId`), so stock, dispatch and the
 * certificates built on it need no special case. Submit is enabled only when
 * the groups add up exactly to the total. A group counted in litres — Used
 * Cooking Oil is the only one — is converted at the Settings factor so it
 * counts in the kg total like every other group.
 */
export default function GroupCategorySheet({
  title, subtitle, totalKg, onSubmit, onCancel,
  submitLabel = "Submit categories", initialAmounts,
  /**
   * The boxes, when the screen around the sheet needs to read them as they are
   * typed — the edit dialog does, to tell an edit that changed something from
   * one that changed nothing. Left out, the sheet keeps them itself.
   */
  amounts: controlledAmounts,
  onAmountsChange,
  /** A reason outside the sheet to hold Save back, and what to say about it. */
  submitDisabled = false,
  submitHint = "",
}) {
  const { number } = useSettings();
  const { groupCategories, loading } = useCategories();
  const litreToKg = number(SETTING.litreToKgFactor, 0.92);

  // A sheet opened over a break-up that already exists starts from it, so what
  // was counted before is on screen to correct rather than to remember.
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
  const toKg = (group, entered) => groupKg(group, entered, litreToKg);

  const lines = useMemo(
    () => buildGroupLines({ groupCategories, amounts, litreToKg }),
    [amounts, groupCategories, litreToKg]
  );

  /**
   * Running total for each stream, in kg.
   *
   * Built from `lines`, which covers every group rather than whatever the
   * search box happens to be showing — narrowing the list on screen must not
   * change what a stream is reported to hold. Litres are already converted in
   * `lines`, so these add up in the same unit as the footer.
   */
  const byStream = useMemo(() => streamTotals(lines), [lines]);

  const { entered, target, remaining, balanced } = balanceOf(lines, totalKg);

  /** The groups nested under their stream, in master order. */
  const streams = useMemo(() => {
    const out = [];
    for (const group of groupCategories) {
      let stream = out.find((s) => s.stream === group.stream);
      if (!stream) { stream = { stream: group.stream, groups: [] }; out.push(stream); }
      stream.groups.push(group);
    }
    return out;
  }, [groupCategories]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return streams;
    return streams
      .map((s) => ({
        ...s,
        groups: s.groups.filter(
          (g) =>
            g.group.toLowerCase().includes(q) || s.stream.toLowerCase().includes(q)
        ),
      }))
      .filter((s) => s.groups.length);
  }, [streams, query]);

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

  if (!groupCategories.length) {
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
        <SearchBox value={query} onChange={setQuery} placeholder="Find a sub-category…" />
      </header>

      {error && <div style={{ padding: "0 16px" }}><Banner tone="danger">{error}</Banner></div>}

      <div className="catsheet__body">
        {visible.length === 0 ? (
          <EmptyState title="No Category Matches" text="Clear the search to see every category." />
        ) : (
          visible.map((stream) => (
            <section key={stream.stream} className="catgroup">
              <h3 className="catgroup__stream">
                <span>{stream.stream}</span>
                <span className="catgroup__total">
                  Total {stream.stream.toLowerCase()}:{" "}
                  <b>{kg(byStream[stream.stream] || 0)}</b>
                </span>
              </h3>

              <div className="catgrid">
                {stream.groups.map((group) => {
                  const value = amounts[group.id] ?? "";
                  const asKg = toKg(group, value);
                  return (
                    <label key={group.id} className={`catrow ${value ? "catrow--filled" : ""}`}>
                      <span className="catrow__name">{group.group}</span>
                      <span className="catrow__input">
                        <input
                          type="number" min="0" step="0.01" inputMode="decimal"
                          className="input" placeholder="0"
                          value={value}
                          onChange={(e) =>
                            setAmounts((a) => ({ ...a, [group.id]: e.target.value }))
                          }
                        />
                        <span className="catrow__unit">{group.unit === "Litre" ? "L" : "kg"}</span>
                      </span>
                      {group.unit === "Litre" && (
                        <span className="catrow__convert">
                          {value ? `= ${num(asKg, 2)} kg` : `× ${litreToKg} kg/L`}
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>

              {/* Closes the stream, under the last group it adds up. Shown from
                  the start, reading 0.00 kg, so the line the figure will appear
                  on is already there to look at. */}
              <div className="cattotal cattotal--stream">
                <span>Total {stream.stream.toLowerCase()}</span>
                <b>{kg(byStream[stream.stream] || 0)}</b>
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
          read in one go. Each stream closes with its own figure, but those are
          spread down the sheet; this is the break-up checked against the day's
          weight before submitting. Built from every line, not the ones on
          screen, so searching never changes it.
        */}
        {lines.length > 0 && (
          <section className="cattotals">
            <h3 className="cattotals__head">Total by category</h3>
            {streams
              .filter((s) => (byStream[s.stream] || 0) > 0)
              .map((stream) => (
                <div key={stream.stream} className="cattotals__stream">
                  <div className="cattotals__row cattotals__row--stream">
                    <span>{stream.stream}</span>
                    <b>{kg(byStream[stream.stream])}</b>
                  </div>
                  {lines
                    .filter((l) => l.stream === stream.stream)
                    .map((line) => (
                      <div key={line.categoryId} className="cattotals__row">
                        <span>{line.group}</span>
                        <span>{kg(line.quantityKg)}</span>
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
