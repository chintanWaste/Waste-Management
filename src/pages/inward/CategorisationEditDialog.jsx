import { useState } from "react";
import { TextInput } from "../../components/common/Field";
import Modal from "../../components/common/Modal";
import { Banner } from "../../components/common/States";
import { useAuth } from "../../context/AuthContext";
import { saveEntryEdit } from "../../services/adminService";
import { replaceCategoryLines, updateBatchAmounts } from "../../services/inwardService";
import { date, kg } from "../../utils/format";
import { BALANCE_TOLERANCE, amountsFromLines, sameAmounts } from "./categorisation";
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
 * The sheet is on screen from the moment the dialog opens, with every group
 * holding what it was saved with. Someone who comes here to move 20 kg from
 * Paper to Plastic came for the break-up, not the weight, and the figures
 * they are correcting are the ones they need to see; a dialog that showed
 * only the total made them change it to reach them. Nothing is written unless
 * a figure actually moves — Save stays disabled while the sheet still says
 * what it said on opening.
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

  // The break-up as it was saved, and the sheet's boxes seeded from it. Held
  // here rather than inside the sheet so the dialog can tell whether anything
  // has actually been changed.
  const [savedAmounts] = useState(() => amountsFromLines(job?.lines));
  const [amountsEntered, setAmountsEntered] = useState(savedAmounts);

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
   * A break-up that no longer adds up to its entry — the total was corrected
   * on the entry tab after the lines were saved, and nothing reopened this
   * screen when it happened. The sheet is shown for every entry now, so this
   * only decides what the banner above it says.
   */
  const stale = job?.Categorisation === "Does not match";

  const breakUpChanged = !sameAmounts(savedAmounts, amountsEntered);
  const nothingChanged = !totalChanged && !breakUpChanged;

  /** Why Save is held back, when it is. */
  const blockedBecause = !totalValid
    ? "Enter the total above."
    : askCentres && !centresBalanced
      ? `The ${source.rowNoun}s have to add up to ${kg(nextTotal)} first.`
      : nothingChanged
        ? "Nothing has changed yet."
        : "";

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
        The break-up is on screen from the start, holding what was saved. A
        changed total leaves it no longer adding up, and the banner says so;
        otherwise it is simply the figures as they stand, there to be
        corrected.
      */}
      <div style={{ marginTop: 18 }}>
        {(totalChanged || stale) && (
          <div style={{ marginBottom: 14 }}>
            <Banner tone="warn">
              {totalChanged
                ? `The total has changed, so the break-up below no longer adds up to it. ` +
                  `Correct it — it has to come to ${kg(nextTotal)} exactly.`
                : `This entry's break-up adds up to ${kg(job.Categorised_Kg)}, not the ` +
                  `${kg(originalTotal)} it records. Correct it against the current total.`}
            </Banner>
          </div>
        )}

        <GroupCategorySheet
          title="Categories of waste"
          subtitle={
            totalValid
              ? `What this entry was broken into. Changing it replaces the saved break-up, and it must add up to ${kg(nextTotal)}.`
              : "Enter the total above before breaking it up."
          }
          totalKg={totalValid ? nextTotal : 0}
          // The break-up that is there now, so only what actually changed has
          // to be typed.
          initialAmounts={savedAmounts}
          amounts={amountsEntered}
          onAmountsChange={setAmountsEntered}
          submitLabel="Save change"
          submitDisabled={Boolean(blockedBecause)}
          submitHint={blockedBecause}
          onSubmit={save}
          onCancel={onClose}
        />
      </div>
    </Modal>
  );
}
