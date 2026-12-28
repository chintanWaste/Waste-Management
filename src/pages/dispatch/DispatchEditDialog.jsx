import { useMemo, useState } from "react";
import Button from "../../components/common/Button";
import Modal from "../../components/common/Modal";
import { SelectInput } from "../../components/common/Field";
import { Banner } from "../../components/common/States";
import { SETTING } from "../../config/appConfig";
import { useAuth } from "../../context/AuthContext";
import { useSettings } from "../../context/SettingsContext";
import { useToast } from "../../context/ToastContext";
import { active } from "../../hooks/useSheets";
import { updateDispatch } from "../../services/dispatchService";
import { kg, num, today } from "../../utils/format";
import { availableOn, mmrfAvailableOn } from "../../utils/stock";

/**
 * Correct one dispatch — section 14.6, Super Admin only.
 *
 * A dispatch records waste that has already gone to a vendor, so this is a
 * correction rather than a second chance at the form: the header can be put
 * right, and each category line's quantity changed or zeroed to take that
 * category off the dispatch. Adding a category is deliberately not offered —
 * the stock a dispatch draws on is picked on the tab behind this dialog, and
 * a dispatch that gains a category is a different dispatch, not a corrected
 * one. Delete it and make it again.
 *
 * Available stock is shown with this dispatch's own kilos added back, because
 * they are the ones being re-decided here; the service re-checks the same
 * figures against the live sheet before anything is written.
 */
export default function DispatchEditDialog({ open, row, lines, data, onSaved, onClose }) {
  const { user } = useAuth();
  const { list } = useSettings();
  const toast = useToast();

  const isMmrf = row?.Source_Type === "MMRF";

  const [values, setValues] = useState(() => ({
    Dispatch_Date: row?.Dispatch_Date || today(),
    Area: row?.Area || "",
    Vendor_Code: row?.Vendor_Code || "",
    Purpose: row?.Purpose || "",
    Financials: row?.Financials || "",
  }));
  const [total, setTotal] = useState(() => String(row?.Total_Quantity_Kg ?? ""));
  const [amounts, setAmounts] = useState(() =>
    Object.fromEntries(lines.map((l) => [l.Line_Id, String(l.Quantity_Kg ?? "")]))
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const set = (key) => (e) => setValues((all) => ({ ...all, [key]: e.target.value }));

  /** The sheet as it would read without this dispatch, for the stock check. */
  const others = useMemo(
    () => data.dispatch.filter((d) => String(d.Dispatch_Code) !== String(row?.Dispatch_Code)),
    [data.dispatch, row]
  );

  const available = useMemo(() => {
    if (isMmrf) return {};
    return availableOn({
      sourceType: row.Source_Type,
      dispatchDate: values.Dispatch_Date,
      entryCategories: data.entryCategories,
      dispatch: others,
      dispatchLines: data.dispatchLines,
    });
  }, [isMmrf, row, values.Dispatch_Date, data.entryCategories, data.dispatchLines, others]);

  const mmrfAvailable = useMemo(() => {
    if (!isMmrf) return 0;
    return mmrfAvailableOn({
      mmrfCode: row.Source_Ref,
      dispatchDate: values.Dispatch_Date,
      inwardMmrf: data.inwardMmrf || [],
      dispatch: others,
    });
  }, [isMmrf, row, values.Dispatch_Date, data.inwardMmrf, others]);

  const editedLines = lines.map((l) => ({
    lineId: l.Line_Id,
    categoryId: l.Category_Id,
    name: l.Waste_Category || l.Category_Id,
    group: l.Material_Group,
    stream: l.Waste_Stream,
    was: Number(l.Quantity_Kg) || 0,
    quantityKg: Number(amounts[l.Line_Id]) || 0,
    available: available[l.Category_Id] || 0,
  }));

  const kept = editedLines.filter((l) => l.quantityKg > 0);
  const overdrawn = editedLines.filter((l) => l.quantityKg > l.available + 0.005);
  const newTotal = isMmrf
    ? Number(total) || 0
    : kept.reduce((sum, l) => sum + l.quantityKg, 0);

  const headerReady =
    values.Dispatch_Date && values.Vendor_Code && values.Purpose && values.Financials &&
    (!isMmrf || values.Area);

  const mmrfOver = isMmrf && newTotal > mmrfAvailable + 0.005;

  const changed =
    values.Dispatch_Date !== (row?.Dispatch_Date || "") ||
    values.Area !== (row?.Area || "") ||
    values.Vendor_Code !== (row?.Vendor_Code || "") ||
    values.Purpose !== (row?.Purpose || "") ||
    values.Financials !== (row?.Financials || "") ||
    Math.abs(newTotal - (Number(row?.Total_Quantity_Kg) || 0)) > 0.005 ||
    editedLines.some((l) => Math.abs(l.quantityKg - l.was) > 0.005);

  const ready =
    headerReady && changed && !overdrawn.length && !mmrfOver &&
    (isMmrf ? newTotal > 0 : kept.length > 0);

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const result = await updateDispatch({
        code: row.Dispatch_Code,
        values: { ...values, Total_Quantity_Kg: total },
        lines: editedLines,
        user,
      });
      toast.success(
        `Dispatch ${result.code} updated`,
        `${kg(result.totalKg)} to ${values.Vendor_Code}` +
          (result.removedLines
            ? `, with ${result.removedLines} categor${result.removedLines === 1 ? "y" : "ies"} removed.`
            : ".")
      );
      onSaved?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      title={`Edit ${row?.Dispatch_Code || "dispatch"}`}
      subtitle="The change is written straight away and recorded in the audit log"
      onClose={onClose}
      busy={saving}
      busyText="Saving the change…"
    >
      <Banner tone="info">
        Available stock below already counts this dispatch's own quantities back in, so
        they can be raised as far as the stock on the date allows. A quantity set to 0
        takes that category off the dispatch.
      </Banner>

      <div className="formgrid" style={{ marginTop: 16 }}>
        <div className="field">
          <label className="field__label">Dispatch date<span className="req">*</span></label>
          <input
            type="date" className="input" max={today()}
            value={values.Dispatch_Date} onChange={set("Dispatch_Date")}
          />
          <span className="field__hint">Cannot be in the future</span>
        </div>

        {isMmrf && (
          <SelectInput
            label="Area" required value={values.Area}
            onChange={set("Area")} options={list(SETTING.areas)}
          />
        )}

        <SelectInput
          label="Vendor" required value={values.Vendor_Code} onChange={set("Vendor_Code")}
          options={active(data.vendors).map((v) => ({
            value: v.Vendor_Code, label: `${v.Vendor_Code} — ${v.Vendor_Name}`,
          }))}
          placeholder="Choose the buying vendor…"
        />

        <SelectInput
          label="Purpose" required value={values.Purpose} onChange={set("Purpose")}
          options={list(SETTING.dispatchPurposes)}
          hint="Anything other than Disposal counts as landfill diversion"
        />

        <SelectInput
          label="Financials" required value={values.Financials} onChange={set("Financials")}
          options={list(SETTING.financials)}
          hint="No rate or amount is recorded here"
        />
      </div>

      <div className="formsection">
        <div className="formsection__title">
          {isMmrf ? "Quantity dispatched" : "Category quantities"}
        </div>

        {isMmrf ? (
          <div className="formgrid">
            <div className="field">
              <label className="field__label">
                Total quantity (kg)<span className="req">*</span>
              </label>
              <input
                type="number" min="0" step="0.01"
                className={`input ${mmrfOver ? "input--error" : ""}`}
                style={{ textAlign: "right" }}
                value={total} onChange={(e) => setTotal(e.target.value)}
              />
              <span className="field__hint">
                {num(mmrfAvailable, 2)} kg available at {row?.Source_Ref} on{" "}
                {values.Dispatch_Date}
              </span>
            </div>
          </div>
        ) : lines.length === 0 ? (
          <Banner tone="warn">
            This dispatch has no category lines, so only its header can be corrected here.
          </Banner>
        ) : (
          <div className="tablewrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th className="u-right">Available (kg)</th>
                  <th style={{ width: 170 }}>Quantity (kg)</th>
                </tr>
              </thead>
              <tbody>
                {editedLines.map((l) => {
                  const over = l.quantityKg > l.available + 0.005;
                  return (
                    <tr key={l.lineId}>
                      <td>
                        {l.name}
                        <div className="u-small u-muted">{l.stream} · {l.group}</div>
                      </td>
                      <td className="u-right u-mono">{num(l.available, 2)}</td>
                      <td>
                        <input
                          type="number" min="0" step="0.01"
                          className={`input ${over ? "input--error" : ""}`}
                          style={{ textAlign: "right" }}
                          value={amounts[l.lineId] ?? ""}
                          onChange={(e) =>
                            setAmounts((a) => ({ ...a, [l.lineId]: e.target.value }))
                          }
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {overdrawn.length > 0 && (
        <Banner tone="danger">
          {overdrawn.length === 1
            ? `${overdrawn[0].name} exceeds the available ${num(overdrawn[0].available, 2)} kg.`
            : `${overdrawn.length} categories exceed the stock available.`}{" "}
          Stock can never go negative.
        </Banner>
      )}

      {mmrfOver && (
        <Banner tone="danger">
          {num(mmrfAvailable, 2)} kg is all that is available at {row?.Source_Ref} on{" "}
          {values.Dispatch_Date}. Stock can never go negative.
        </Banner>
      )}

      {!isMmrf && kept.length === 0 && lines.length > 0 && (
        <Banner tone="warn">
          Every category is set to 0. A dispatch has to keep at least one — delete the
          whole dispatch instead.
        </Banner>
      )}

      {error && <Banner tone="danger">{error}</Banner>}

      <div className="formactions">
        <span className="u-grow u-small u-muted">
          New total: <b>{kg(newTotal)}</b>
        </span>
        <Button variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button>
        <Button onClick={save} disabled={!ready || saving}>
          {saving ? "Saving…" : "Save changes"}
        </Button>
      </div>
    </Modal>
  );
}
