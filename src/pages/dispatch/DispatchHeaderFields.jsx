import { SelectInput } from "../../components/common/Field";
import { SETTING } from "../../config/appConfig";
import { useSettings } from "../../context/SettingsContext";
import { active } from "../../hooks/useSheets";
import { today } from "../../utils/format";

/**
 * The fields every dispatch tab shares (section 14.1).
 * No rate or amount is entered — that is tracked outside the application.
 *
 * Purpose is not here. One load can leave for more than one reason — the dry
 * waste to a recycler, the wet to a composter — and a single box at the top
 * forced that out into two passes over the same screen. It is asked for on
 * each row of stock instead, and the dispatch is split by it on submit.
 */
export default function DispatchHeaderFields({ values, onChange, vendors }) {
  const { list } = useSettings();
  const set = (key) => (e) => onChange({ ...values, [key]: e.target.value });

  return (
    <div className="formgrid">
      <div className="field">
        <label className="field__label">Dispatch date<span className="req">*</span></label>
        <input
          type="date" className="input" max={today()}
          value={values.Dispatch_Date} onChange={set("Dispatch_Date")}
        />
        <span className="field__hint">Cannot be in the future</span>
      </div>

      <SelectInput
        label="Vendor" required value={values.Vendor_Code} onChange={set("Vendor_Code")}
        options={active(vendors).map((v) => ({
          value: v.Vendor_Code, label: `${v.Vendor_Code} — ${v.Vendor_Name}`,
        }))}
        placeholder="Choose the buying vendor…"
      />

      <SelectInput
        label="Financials" required value={values.Financials} onChange={set("Financials")}
        options={list(SETTING.financials)}
        hint="No rate or amount is recorded here"
      />
    </div>
  );
}
