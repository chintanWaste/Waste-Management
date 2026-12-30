import { useMemo, useState } from "react";
import { Truck } from "lucide-react";
import Button from "../../components/common/Button";
import Card from "../../components/common/Card";
import { SearchBox } from "../../components/common/Field";
import { Banner, EmptyState } from "../../components/common/States";
import { SETTING } from "../../config/appConfig";
import { useAuth } from "../../context/AuthContext";
import { useSettings } from "../../context/SettingsContext";
import { useToast } from "../../context/ToastContext";
import { useCategories } from "../../hooks/useCategories";
import { createCategoryDispatch } from "../../services/dispatchService";
import { kg, num, today } from "../../utils/format";
import { availableOn } from "../../utils/stock";
import DispatchHeaderFields from "./DispatchHeaderFields";
import DispatchStockPicker from "./DispatchStockPicker";
import DispatchList from "./DispatchList";

const EMPTY = {
  Dispatch_Date: today(), Vendor_Code: "", Financials: "", Area: "",
};

/**
 * Dispatch of categorised stock — Special collection, RRR on Wheels and BWG
 * (specification sections 14.3–14.5). BWG stock is pooled across all collection
 * vendors, and the buying vendor can be any vendor.
 *
 * Purpose is chosen per line, not once for the load, so a single pass over
 * this screen can send the dry waste to a recycler and the wet to a composter.
 * The dispatch record still holds one purpose each: the lines are grouped by
 * purpose on submit and saved as one dispatch per group, which leaves every
 * report, certificate and diversion figure reading exactly what it did before.
 */
export default function CategoryDispatchTab({ sourceType, label, data, reload, loading, error }) {
  const { user } = useAuth();
  const toast = useToast();
  const { byId } = useCategories();
  const { list } = useSettings();

  const purposeOptions = useMemo(
    () => list(SETTING.dispatchPurposes).map((o) => (typeof o === "string" ? o : o.value)),
    [list]
  );

  const [values, setValues] = useState(EMPTY);
  const [amounts, setAmounts] = useState({});
  /*
   * Which row of the table each figure was typed on. A weight typed on a
   * stream is shared down over the groups under it, so the saved line cannot
   * say by itself whether the stream or the group was the thing dispatched —
   * and where a stream holds one group the two are identical. Kept here and
   * written to the line, so the entry reads back at the level it was made at.
   */
  const [levels, setLevels] = useState({});
  const [purposes, setPurposes] = useState({});
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);

  /** Stock available on the chosen dispatch date (section 5.1). */
  const available = useMemo(
    () =>
      availableOn({
        sourceType,
        dispatchDate: values.Dispatch_Date,
        entryCategories: data.entryCategories,
        dispatch: data.dispatch,
        dispatchLines: data.dispatchLines,
      }),
    [sourceType, values.Dispatch_Date, data]
  );

  const stockRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return Object.entries(available)
      .map(([categoryId, kgAvailable]) => {
        const category = byId[categoryId];
        return {
          categoryId,
          name: category?.name || categoryId,
          group: category?.group || "Unspecified",
          stream: category?.stream || "Unspecified",
          certificate: category?.certificate || "",
          available: kgAvailable,
        };
      })
      .filter((r) => !q || r.name.toLowerCase().includes(q))
      .sort((a, b) => a.stream.localeCompare(b.stream) || a.group.localeCompare(b.group));
  }, [available, byId, query]);

  const lines = stockRows
    .map((r) => ({
      ...r,
      quantityKg: Number(amounts[r.categoryId]) || 0,
      purpose: purposes[r.categoryId] || "",
      enteredAt: levels[r.categoryId] || "category",
    }))
    .filter((r) => r.quantityKg > 0);

  const total = lines.reduce((sum, l) => sum + l.quantityKg, 0);
  const overdrawn = lines.filter((l) => l.quantityKg > l.available + 0.005);

  /* A quantity with no purpose has nowhere to be filed, so it blocks the save. */
  const unpurposed = lines.filter((l) => !l.purpose);

  const ready =
    values.Dispatch_Date && values.Vendor_Code && values.Financials &&
    lines.length > 0 && overdrawn.length === 0 && unpurposed.length === 0;

  /*
   * What the button is still waiting for, said beside it.
   *
   * A disabled Submit that does not say why reads as a broken one: the click
   * lands on nothing, no request is made, so the loader that covers the page
   * on every save never appears either — and the screen looks stuck when it
   * is simply holding out for a vendor. The two levels of the stock table
   * already explain themselves through their own banners, so only the header
   * fields and an empty table are named here.
   */
  const missing = [
    !values.Dispatch_Date && "a dispatch date",
    !values.Vendor_Code && "a vendor",
    !values.Financials && "the financials",
    lines.length === 0 && "a quantity on at least one line",
  ].filter(Boolean);

  const andList = (items) =>
    items.length <= 1
      ? items.join("")
      : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

  const submit = async () => {
    setSaving(true);
    try {
      const { codes, totalKg } = await createCategoryDispatch({
        sourceType, values, lines, user,
      });
      toast.success(
        codes.length === 1
          ? `Dispatch ${codes[0]} created`
          : `${codes.length} dispatches created`,
        `${kg(totalKg)} to ${values.Vendor_Code}` +
          (codes.length === 1 ? "." : `, one per purpose — ${codes.join(", ")}.`)
      );
      setAmounts({});
      setLevels({});
      setPurposes({});
      setValues({ ...EMPTY, Dispatch_Date: values.Dispatch_Date });
      reload();
    } catch (err) {
      toast.error("Could not create the dispatch", err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Card
        title={`Dispatch ${label} stock`}
        subtitle={
          sourceType === "BWG"
            ? "BWG stock is pooled across all collection vendors — the buying vendor can be any vendor"
            : `Only ${label} stock can be dispatched here`
        }
      >
        <DispatchHeaderFields values={values} onChange={setValues} vendors={data.vendors} />

        <div className="formsection">
          <div className="u-row-between u-wrap" style={{ marginBottom: 12 }}>
            <div>
              <div className="formsection__title" style={{ margin: 0, border: "none", padding: 0 }}>
                Available stock on {values.Dispatch_Date}
              </div>
              <span className="u-small u-muted">
                Open a stream to enter against its material groups
                {sourceType === "BWG" ? " and the categories under them" : ""}. Lines
                with different purposes are saved as separate dispatches.
              </span>
            </div>
            <SearchBox value={query} onChange={setQuery} placeholder="Find a category…" />
          </div>

          {stockRows.length === 0 ? (
            <EmptyState
              title="No Stock Available"
              text={`Nothing categorised and undispatched is held in ${label} stock on this date. An entry has to be categorised before it can be dispatched — it can be dispatched the same day it was collected.`}
            />
          ) : (
            <DispatchStockPicker
              rows={stockRows}
              amounts={amounts}
              purposes={purposes}
              purposeOptions={purposeOptions}
              onPurpose={(categoryId, value) =>
                setPurposes((p) => ({ ...p, [categoryId]: value }))
              }
              onPurposeMany={(patch) => setPurposes((p) => ({ ...p, ...patch }))}
              searching={Boolean(query.trim())}
              // Only BWG is characterised to the category; the rest stop at
              // the material group, so that is where their rows stop too.
              showCategories={sourceType === "BWG"}
              onChange={(categoryId, value, level) => {
                setAmounts((a) => ({ ...a, [categoryId]: value }));
                setLevels((l) => ({ ...l, [categoryId]: level }));
              }}
              // A figure entered on a stream or a group lands on several
              // categories at once, and they all carry the level it was
              // entered at.
              onChangeMany={(patch, level) => {
                setAmounts((a) => ({ ...a, ...patch }));
                setLevels((l) => ({
                  ...l,
                  ...Object.fromEntries(Object.keys(patch).map((id) => [id, level])),
                }));
              }}
            />
          )}
        </div>

        {unpurposed.length > 0 && overdrawn.length === 0 && (
          <Banner tone="warn">
            {unpurposed.length === 1
              ? `Choose a purpose for ${unpurposed[0].name}.`
              : `${unpurposed.length} lines still need a purpose.`}{" "}
            Every line has to say why it is leaving.
          </Banner>
        )}

        {overdrawn.length > 0 && (
          <Banner tone="danger">
            {overdrawn.length === 1
              ? `${overdrawn[0].name} exceeds the available ${num(overdrawn[0].available, 2)} kg.`
              : `${overdrawn.length} categories exceed the stock available.`}{" "}
            Stock can never go negative.
          </Banner>
        )}

        {stockRows.length > 0 && (
          <div className="formactions">
            <span className="u-grow u-small u-muted">
              Total to dispatch: <b>{kg(total)}</b> across {lines.length} categor
              {lines.length === 1 ? "y" : "ies"}
              {missing.length > 0 && (
                <>
                  {" · "}
                  <span className="u-pending">Still needed: {andList(missing)}</span>
                </>
              )}
            </span>
            <Button onClick={submit} disabled={!ready || saving}>
              <Truck size={15} aria-hidden="true" />
              {saving ? "Dispatching…" : "Submit dispatch"}
            </Button>
          </div>
        )}
      </Card>

      <div style={{ marginTop: 16 }}>
        <DispatchList
          sourceType={sourceType}
          dispatch={data.dispatch}
          dispatchLines={data.dispatchLines}
          vendors={data.vendors}
          data={data}
          loading={loading}
          error={error}
          reload={reload}
        />
      </div>
    </>
  );
}
