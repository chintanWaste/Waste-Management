import { X } from "lucide-react";
import { useState } from "react";
import Button from "../../components/common/Button";
import Modal from "../../components/common/Modal";
import PhotoUpload from "../../components/common/PhotoUpload";
import { SelectInput, TextInput } from "../../components/common/Field";
import { Banner } from "../../components/common/States";
import { SETTING } from "../../config/appConfig";
import { useAuth } from "../../context/AuthContext";
import { useSettings } from "../../context/SettingsContext";
import { useToast } from "../../context/ToastContext";
import {
  SUPERVISOR_EDIT_DAYS, saveEntryEdit, withinSupervisorEditWindow,
} from "../../services/adminService";
import { viewUrl } from "../../services/drive";
import { uploadPhotos } from "../../services/inwardService";
import { date, kg } from "../../utils/format";
import { amountsFromLines, sameAmounts } from "./categorisation";
import CategorySheet from "./CategorySheet";
import GroupCategorySheet from "./GroupCategorySheet";

/**
 * Edit one inward entry — sections 3.3 and 12.4.
 *
 * A Super Admin's change is written immediately. A Supervisor's is saved as a
 * pending approval, and only within the edit window set in Settings — three
 * days unless that says otherwise; the entry keeps its original values until
 * a Super Admin decides.
 *
 * `fields` are the columns besides the total that this source lets an editor
 * change — the collection date, the vehicle, the area and so on. A caller that
 * passes none gets the total on its own, which is how this dialog began.
 *
 * `photoField` names the column holding the entry's photo file ids, and turns
 * on the photo editor. A photo that is taken off the entry keeps its file in
 * Drive; only the entry stops pointing at it, so nothing that was once
 * evidence is destroyed from a screen like this.
 *
 * `categorised` marks the sources whose total is broken down in
 * Entry_Categories — MMRF, RRR on Wheels, Special collection and BWG
 * characterisation. For those, changing the total means the break-up no
 * longer adds up, so section 12.4 requires it to be re-entered in the same
 * step. The sheet below only appears once the total has actually changed.
 *
 * `categoryLevel` says how deep that re-entry goes, and must match the level
 * the source was categorised at in the first place — "group" for MMRF, RRR on
 * Wheels and Special collection, which stop at the material group, and
 * "category" for BWG characterisation, which records all three levels. Asking
 * at the wrong level would file the replacement under ids the original break-up
 * never used.
 */
export default function InwardEditDialog({
  open,
  tab,
  row,
  quantityField,
  label,
  fields = [],
  photoField,
  photosRequired = false,
  categorised = false,
  categoryLevel = "category",
  /**
   * The entry's saved Entry_Categories lines. A re-entered break-up starts
   * from them, so what was counted before is there to correct rather than to
   * remember and type again.
   */
  savedCategories = [],
  /** Optional caller check, e.g. one entry per vehicle per date. */
  validate,
  onSaved,
  onClose,
}) {
  const { user, isAdmin } = useAuth();
  const { number } = useSettings();
  const toast = useToast();

  const originalTotal = Number(row?.[quantityField] ?? 0);
  // Each caller mounts this per row (`key` on the row's id) and only while a
  // row is being edited, so the fields can be seeded once from that row. It
  // used to be mounted permanently behind the table, where this ran with no
  // row and left 0 in the box however many entries were opened afterwards.
  const [total, setTotal] = useState(() =>
    row?.[quantityField] == null ? "" : String(originalTotal)
  );
  const [values, setValues] = useState(() =>
    Object.fromEntries(fields.map((f) => [f.key, row?.[f.key] ?? ""]))
  );

  const originalPhotoIds = String(row?.[photoField] || "")
    .split("|")
    .map((id) => id.trim())
    .filter(Boolean);
  const [keptPhotos, setKeptPhotos] = useState(originalPhotoIds);
  const [newPhotos, setNewPhotos] = useState([]);

  // The break-up as it was saved, and the sheet's boxes seeded from it. Held
  // here rather than inside the sheet so the dialog can tell whether anything
  // has actually been changed — and so a break-up left alone is not rewritten.
  const [savedAmounts] = useState(() => amountsFromLines(savedCategories));
  const [amountsEntered, setAmountsEntered] = useState(savedAmounts);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const setField = (key) => (e) =>
    setValues((all) => ({ ...all, [key]: e.target.value }));

  const nextTotal = Number(total);
  const totalValid = Number.isFinite(nextTotal) && nextTotal > 0;
  const totalChanged = totalValid && Math.abs(nextTotal - originalTotal) > 0.005;

  const fieldsChanged = fields.some(
    (f) => String(values[f.key] ?? "") !== String(row?.[f.key] ?? "")
  );
  const photosChanged =
    Boolean(photoField) &&
    (newPhotos.length > 0 || keptPhotos.length !== originalPhotoIds.length);

  const breakUpChanged =
    categorised && !sameAmounts(savedAmounts, amountsEntered);

  const changed = totalChanged || fieldsChanged || photosChanged || breakUpChanged;

  const missing = fields.find((f) => f.required && !String(values[f.key] ?? "").trim());
  const photoCount = keptPhotos.length + newPhotos.length;
  const photosMissing = Boolean(photoField) && photosRequired && photoCount === 0;

  // The caller knows the rules that span rows, such as one entry per vehicle
  // per date; it is given the values as they would be saved.
  const clash = validate?.({ ...row, ...values, [quantityField]: String(nextTotal) }) || "";

  // Settings decides how long the window is; the constant is only its default.
  const editWindowDays = number(SETTING.supervisorEditWindowDays, SUPERVISOR_EDIT_DAYS);
  const inWindow = isAdmin || withinSupervisorEditWindow(row, editWindowDays);
  /*
   * The break-up is on screen whenever there is one to show, so the figures
   * someone came to correct are the figures in front of them — a dialog that
   * showed only the total made them change a weight that was right to reach
   * the categories. An entry with no break-up yet has nothing to show, and
   * only has to be broken up when its total moves, as before.
   */
  const showCategories = categorised && (savedCategories.length > 0 || totalChanged);
  const canSubmit =
    inWindow && totalValid && changed && !missing && !photosMissing && !clash && !saving;

  /** Why Save is held back, when the sheet is the thing holding it. */
  const blockedBecause = !inWindow
    ? "This entry is outside the edit window."
    : !totalValid
      ? "Enter the total above."
      : missing
        ? `${missing.label} is required.`
        : clash || (photosMissing ? "An entry of this kind has to keep a photo." : "") ||
          (!changed ? "Nothing has changed yet." : "");

  const save = async (categories) => {
    setSaving(true);
    setError("");
    try {
      const newValues = { ...values, [quantityField]: String(nextTotal) };

      if (photoField) {
        /*
         * Uploaded before the write, so a failed upload never leaves the entry
         * pointing at a photo that does not exist. A Supervisor's edit uploads
         * too — the ids only reach the entry if the change is approved.
         */
        const uploaded = newPhotos.length
          ? await uploadPhotos(newPhotos, row[tab.idColumn])
          : [];
        newValues[photoField] = [...keptPhotos, ...uploaded].join("|");
      }

      const result = await saveEntryEdit({
        tab,
        recordId: row[tab.idColumn],
        record: row,
        newValues,
        categories,
        appliesDirectly: isAdmin,
        editWindowDays,
        user,
      });

      if (result.applied) {
        toast.success("Entry updated", `${label} is now ${kg(nextTotal)}.`);
      } else {
        toast.success(
          "Sent for approval",
          `${label} keeps its current values until a Super Admin approves the change.`
        );
      }
      onSaved?.(result);
    } catch (err) {
      setError(err.message);
      throw err;
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      title={`Edit ${row?.[tab?.idColumn] || "entry"}`}
      subtitle={label}
      onClose={onClose}
      busy={saving}
      busyText={isAdmin ? "Saving the change…" : "Sending for approval…"}
    >
      {error && (
        <div style={{ marginBottom: 16 }}><Banner tone="danger">{error}</Banner></div>
      )}

      {!inWindow && (
        <div style={{ marginBottom: 16 }}>
          <Banner tone="warn">
            This entry was created more than {editWindowDays} days ago
            {row?.Created_On ? ` (on ${date(row.Created_On)})` : ""}, so it can no longer
            be edited. Ask a Super Admin to make the change.
          </Banner>
        </div>
      )}

      {inWindow && !isAdmin && (
        <div style={{ marginBottom: 16 }}>
          <Banner tone="info">
            Your change is saved for a Super Admin to approve. Until then the entry
            keeps its current figures in stock, the dashboard and reports.
          </Banner>
        </div>
      )}

      <div className="formgrid">
        {fields.map((field) =>
          field.type === "select" ? (
            <SelectInput
              key={field.key}
              label={field.label}
              required={field.required}
              value={values[field.key] ?? ""}
              disabled={!inWindow}
              options={field.options || []}
              placeholder={field.placeholder}
              hint={field.hint}
              onChange={setField(field.key)}
            />
          ) : (
            <TextInput
              key={field.key}
              label={field.label}
              required={field.required}
              type={field.type || "text"}
              min={field.min}
              max={field.max}
              value={values[field.key] ?? ""}
              disabled={!inWindow}
              hint={field.hint}
              onChange={setField(field.key)}
            />
          )
        )}

        {/* The date is read-only for a source that does not list it above. */}
        {!fields.some((f) => f.key === "Collection_Date") && (
          <TextInput label="Recorded on" value={date(row?.Collection_Date)} disabled />
        )}

        <TextInput
          label="Total waste collected (kg)"
          required
          type="number"
          min="0"
          step="0.01"
          value={total}
          disabled={!inWindow}
          hint={`Currently ${kg(originalTotal)}`}
          onChange={(e) => setTotal(e.target.value)}
        />
      </div>

      {clash && (
        <div style={{ marginTop: 14 }}><Banner tone="danger">{clash}</Banner></div>
      )}

      {photoField && (
        <div style={{ marginTop: 18 }}>
          <div className="field__label" style={{ marginBottom: 8 }}>
            Photos{photosRequired && <span className="req">*</span>}
          </div>

          {keptPhotos.length > 0 && (
            <div className="u-row u-wrap" style={{ gap: 8, marginBottom: 10 }}>
              {keptPhotos.map((id) => (
                <span key={id} className="chip">
                  <a href={viewUrl(id)} target="_blank" rel="noreferrer">Photo</a>
                  {inWindow && (
                    <button
                      type="button"
                      className="chip__remove"
                      aria-label="Remove this photo from the entry"
                      title="Remove from the entry — the file stays in Drive"
                      onClick={() => setKeptPhotos((ids) => ids.filter((x) => x !== id))}
                    >
                      <X size={12} aria-hidden="true" />
                    </button>
                  )}
                </span>
              ))}
            </div>
          )}

          {inWindow && (
            <PhotoUpload
              label="Add photos"
              value={newPhotos}
              onChange={setNewPhotos}
              maxFiles={Math.max(0, 5 - keptPhotos.length)}
            />
          )}

          {photosMissing && (
            <div className="field__error">
              An entry of this kind has to keep at least one photo.
            </div>
          )}
        </div>
      )}

      {showCategories ? (
        <div style={{ marginTop: 18 }}>
          {totalChanged && (
            <Banner tone="warn">
              The total has changed, so the category break-up no longer adds up to it.
              Correct it below — the edit cannot be submitted until the categories
              match {kg(nextTotal)} exactly.
            </Banner>
          )}

          {(() => {
            const Sheet = categoryLevel === "group" ? GroupCategorySheet : CategorySheet;
            return (
              <Sheet
                title="Categories of waste"
                subtitle={`What this entry was broken into — must add up to ${kg(nextTotal)}`}
                totalKg={totalValid ? nextTotal : 0}
                initialAmounts={savedAmounts}
                amounts={amountsEntered}
                onAmountsChange={setAmountsEntered}
                submitLabel={isAdmin ? "Save change" : "Send for approval"}
                submitDisabled={!canSubmit}
                submitHint={blockedBecause}
                // The lines are rewritten only when they are what changed, or
                // when a moved total has left them to be re-entered. An edit
                // to the vehicle leaves the break-up untouched.
                onSubmit={(lines) =>
                  save(breakUpChanged || totalChanged ? lines : undefined)
                }
                onCancel={onClose}
              />
            );
          })()}
        </div>
      ) : (
        <div className="formactions">
          <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="button" onClick={() => save()} disabled={!canSubmit}>
            {isAdmin ? "Save change" : "Send for approval"}
          </Button>
        </div>
      )}

      {inWindow && !changed && !showCategories && (
        <p className="u-small u-muted" style={{ textAlign: "right", marginTop: 8 }}>
          Change something to enable this button.
        </p>
      )}

      {inWindow && changed && missing && !showCategories && (
        <p className="u-small u-muted" style={{ textAlign: "right", marginTop: 8 }}>
          {missing.label} is required.
        </p>
      )}
    </Modal>
  );
}
