import { useState } from "react";
import Button from "../../components/common/Button";
import { TextInput } from "../../components/common/Field";
import Modal from "../../components/common/Modal";
import { Banner } from "../../components/common/States";
import { useAuth } from "../../context/AuthContext";
import { saveEntryEdit } from "../../services/adminService";
import { replaceCategoryLines, updateBatchAmounts } from "../../services/inwardService";
import { date, kg } from "../../utils/format";
import { BALANCE_TOLERANCE } from "./categorisation";
import GroupCategorySheet from "./GroupCategorySheet";

/**
 * Edit a saved break-up on the MMRF, RRR on Wheels or Special collection
 * categorisation tab — section 12.4.
 *
 * It asks the total first and the break-up under it, the same two things in
 * the same order as the BWG characterisation edit, because the two mistakes
 * that bring someone back to a categorised entry are a mistyped weight and a
 * break-up filed under the wrong groups, and one of them cannot be corrected
 * without the other: the lines have to add up to the total exactly, so a
 * changed total leaves the old break-up invalid by definition.
 *
 * So the sheet is asked for only once the total has moved. Until then the
 * dialog is the total box alone: the saved break-up still adds up, and making
 * someone type it again to close a dialog they opened by mistake would be
 * work for nothing.
 *
 * MMRF asks for one thing more. Its total is not a figure anyone recorded —
 * it is the sum of one row per centre — so a corrected total has to be said
 * again centre by centre, exactly as the entry tab asked for it in the first
 * place. The centres are pre-filled with what they hold now, so correcting
 * one of them is one box; nothing is inferred from the total on anybody's
 * behalf, because which centre the extra weight belongs to is not something
 * arithmetic can know.
 *
 * Only an Admin reaches this screen (the tab withholds Edit from everyone
 * else), so the change is written straight away rather than sent for approval
 * the way an entry tab's edit can be.
 */
export default function CategorisationEditDialog({ open, source, job, onSaved, onClose }) {
  const { user } = useAuth();

  const idColumn = source.editTab.idColumn;
  const batchRows = source.batch ? job?.rows || [] : [];

  const originalTotal = Number(job?.totalKg) || 0;
  const [total, setTotal] = useState(() => String(originalTotal));

  // Pre-filled with what each row holds now: a corrected total usually comes
  // from one centre being wrong, and that is then one box to retype.
  const [amounts, setAmounts] = useState(() =>
    Object.fromEntries(
      batchRows.map((r) => [r[idColumn], String(Number(r[source.quantityField]) || 0)])
    )
  );

  const nextTotal = Number(total);
  const totalValid = Number.isFinite(nextTotal) && nextTotal > 0;
  const totalChanged = totalValid && Math.abs(nextTotal - originalTotal) > BALANCE_TOLERANCE;

  /** The centres as they would be saved, and what they come to. */
  const updates = batchRows.map((row) => ({
    row,
    kg: Number(amounts[row[idColumn]]) || 0,
  }));
  const centresEntered = Number(
    updates.reduce((sum, u) => sum + u.kg, 0).toFixed(2)
  );
  const centresRemaining = Number((nextTotal - centresEntered).toFixed(2));

  // The centres are only asked for when the total they add up to has moved.
  const askCentres = source.batch && totalChanged;
  const centresBalanced = !askCentres || Math.abs(centresRemaining) < BALANCE_TOLERANCE;

  /*
   * A break-up that no longer adds up to its entry is the one case where the
   * lines have to be re-enterable without touching the total: the total is
   * already right — it was corrected on the entry tab — and the lines are what
   * fell behind. The tab's own banner sends those rows here, so the sheet has
   * to be there for them whether or not the box is touched.
   */
  const stale = job?.Categorisation === "Does not match";
  const askCategories = (totalChanged || stale) && centresBalanced;

  /** Called by the sheet once its figures add up to the total exactly. */
  const save = async (lines) => {
    const replaceLines = () =>
      replaceCategoryLines({
        sourceType: source.type,
        entryRefId: job.refId,
        collectionDate: job.collectionDate,
        lines,
        user,
      });

    if (!totalChanged) {
      // The total is right and only the lines were wrong — nothing to write
      // to the entry itself.
      await replaceLines();
    } else if (source.batch) {
      await updateBatchAmounts({
        tab: source.editTab,
        quantityField: source.quantityField,
        // Only the centres that actually moved are rewritten.
        updates: updates
          .filter(
            (u) =>
              Math.abs(u.kg - (Number(u.row[source.quantityField]) || 0)) >= BALANCE_TOLERANCE
          )
          .map((u) => ({ id: u.row[idColumn], kg: u.kg })),
        user,
      });
      await replaceLines();
    } else {
      // One record, one cell: the entry's own edit path writes the new total
      // and swaps the break-up in the same step.
      await saveEntryEdit({
        tab: source.editTab,
        recordId: job.refId,
        record: job.row,
        newValues: { [source.quantityField]: String(nextTotal) },
        categories: lines,
        appliesDirectly: true,
        user,
      });
    }

    onSaved?.({ totalChanged, totalKg: nextTotal });
  };

  return (
    <Modal
      open={open}
      title={`Edit ${job?.refId || "entry"}`}
      subtitle={job ? `${job.label} on ${date(job.collectionDate)}` : ""}
      size="xl"
      onClose={onClose}
    >
      <div className="formgrid">
        <TextInput label="Recorded on" value={date(job?.collectionDate)} disabled />

        <TextInput
          label="Total waste collected (kg)"
          required
          type="number"
          min="0"
          step="0.01"
          value={total}
          hint={`Currently ${kg(originalTotal)}`}
          error={total !== "" && !totalValid ? "Enter a weight above zero" : ""}
          onChange={(e) => setTotal(e.target.value)}
        />
      </div>

      {askCentres && (
        <div style={{ marginTop: 14 }}>
          <Banner tone="warn">
            This total is the sum of {batchRows.length}{" "}
            {batchRows.length === 1 ? source.rowNoun : `${source.rowNoun}s`}, so say what
            each one collected. They have to add up to {kg(nextTotal)} exactly — correct the{" "}
            {source.rowNoun} the change belongs to and leave the rest as they are.
          </Banner>

          <div className="tablewrap" style={{ marginTop: 12 }}>
            <table className="table">
              <thead>
                <tr>
                  <th>{source.rowNoun === "centre" ? "Centre" : "Row"}</th>
                  <th className="u-right">Recorded</th>
                  <th className="u-right" style={{ width: 190 }}>
                    Waste collected (kg)
                  </th>
                </tr>
              </thead>
              <tbody>
                {updates.map((u) => {
                  const id = u.row[idColumn];
                  const before = Number(u.row[source.quantityField]) || 0;
                  const moved = Math.abs(u.kg - before) >= BALANCE_TOLERANCE;
                  return (
                    <tr key={id}>
                      <td>
                        <span className="table__code">
                          {u.row[source.rowCodeField] || id}
                        </span>
                      </td>
                      <td className="u-right u-muted">{kg(before)}</td>
                      <td>
                        <input
                          type="number" min="0" step="0.01" className="input"
                          style={{ textAlign: "right" }} placeholder="0"
                          value={amounts[id] ?? ""}
                          onChange={(e) =>
                            setAmounts((all) => ({ ...all, [id]: e.target.value }))
                          }
                        />
                        {moved && (
                          <div className="u-small u-muted" style={{ textAlign: "right" }}>was {kg(before)}</div>
                        )}
                      </td>
                    </tr>
                  );
                })}

                <tr>
                  <td><b>Total of the {source.rowNoun}s</b></td>
                  <td className="u-right u-muted">{kg(originalTotal)}</td>
                  <td className="u-right">
                    <b>{kg(centresEntered)}</b>
                    {!centresBalanced && (
                      <div className="field__error">
                        {centresRemaining > 0
                          ? `${kg(centresRemaining)} still to account for`
                          : `${kg(Math.abs(centresRemaining))} over the total`}
                      </div>
                    )}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/*
        The break-up is asked for only once the total has actually moved — or
        for an entry whose break-up had already fallen out of step with it. A
        total that still reads what it read when the dialog opened has a
        break-up that already adds up to it, so putting the sheet on screen
        would be asking for something nobody came to change — and re-entering
        it by hand would be the only way out of the dialog.
      */}
      {askCategories ? (
        <div style={{ marginTop: 18 }}>
          <div style={{ marginBottom: 14 }}>
            <Banner tone="warn">
              {totalChanged
                ? `The total has changed, so the break-up saved before it no longer adds up. ` +
                  `Re-enter it below — it has to come to ${kg(nextTotal)} exactly.`
                : `This entry's break-up adds up to ${kg(job.Categorised_Kg)}, not the ` +
                  `${kg(originalTotal)} it records. Re-enter it below against the current total.`}
            </Banner>
          </div>

          <GroupCategorySheet
            title="Categories of waste"
            subtitle={
              totalValid
                ? `The new break-up replaces the one saved before it, and must add up to ${kg(nextTotal)}.`
                : "Enter the total above before breaking it up."
            }
            totalKg={totalValid ? nextTotal : 0}
            submitLabel="Save change"
            onSubmit={save}
            onCancel={onClose}
          />
        </div>
      ) : (
        <>
          <div className="formactions">
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="button" disabled>
              Save change
            </Button>
          </div>

          <p className="u-small u-muted" style={{ textAlign: "right", marginTop: 8 }}>
            {askCentres
              ? `The ${source.rowNoun}s have to add up to ${kg(nextTotal)} before the ` +
                "categories can be entered."
              : "Change the total to enable this button — the categories are asked for again once it moves."}
          </p>
        </>
      )}
    </Modal>
  );
}
