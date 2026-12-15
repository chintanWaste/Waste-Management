import { useState } from "react";
import Button from "../../components/common/Button";
import Modal from "../../components/common/Modal";
import { Banner } from "../../components/common/States";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { updateBatchAmounts } from "../../services/inwardService";
import { date, kg } from "../../utils/format";

/**
 * View or correct one batch inward entry — MMRF (12.2) and BWG daily (12.5).
 *
 * Those two are recorded as one row per centre or generator, submitted
 * together for an area and a date, so there is no single row to open in the
 * ordinary edit dialog. This shows the batch as it was saved and, for a Super
 * Admin, lets the figures be corrected one by one.
 *
 * Only the amounts can change. The date, the area and which centres were
 * collected from are what the entry *is* — changing those would make it a
 * different entry rather than a corrected one, and the entry should be
 * deleted and re-recorded instead.
 */
export default function BatchEntryDialog({
  open,
  tab,
  entry,
  rows = [],
  quantityField,
  codeField,
  codeHeader = "Source",
  nameFor = () => "",
  readOnly = false,
  onSaved,
  onClose,
}) {
  const { user } = useAuth();
  const toast = useToast();

  // Seeded once per mount; the caller keys this on the batch so opening
  // another entry builds a fresh dialog with that entry's figures.
  const [amounts, setAmounts] = useState(() =>
    Object.fromEntries(
      rows.map((r) => [r[tab.idColumn], String(Number(r[quantityField]) || 0)])
    )
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const originalTotal = rows.reduce((sum, r) => sum + (Number(r[quantityField]) || 0), 0);
  const newTotal = rows.reduce(
    (sum, r) => sum + (Number(amounts[r[tab.idColumn]]) || 0),
    0
  );

  const changedRows = rows.filter((r) => {
    const id = r[tab.idColumn];
    const before = Number(r[quantityField]) || 0;
    const after = Number(amounts[id]);
    return Number.isFinite(after) && Math.abs(after - before) > 0.005;
  });

  const allValid = rows.every((r) => {
    const value = amounts[r[tab.idColumn]];
    return value !== "" && Number.isFinite(Number(value)) && Number(value) >= 0;
  });

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const { changed } = await updateBatchAmounts({
        tab,
        quantityField,
        updates: changedRows.map((r) => ({
          id: r[tab.idColumn],
          kg: Number(amounts[r[tab.idColumn]]),
        })),
        user,
      });

      toast.success(
        "Entry updated",
        `${changed} ${changed === 1 ? "figure" : "figures"} corrected — the entry now totals ${kg(newTotal)}.`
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
      title={readOnly ? "Entry details" : "Edit entry"}
      subtitle={`${entry?.Area || ""} · ${date(entry?.Collection_Date)}`}
      onClose={onClose}
      busy={saving}
      busyText="Saving the corrected figures…"
    >
      {error && (
        <div style={{ marginBottom: 16 }}><Banner tone="danger">{error}</Banner></div>
      )}

      {!readOnly && (
        <div style={{ marginBottom: 16 }}>
          <Banner tone="info">
            Only the amounts can be corrected here. To change the date or the area,
            delete this entry and record it again.
          </Banner>
        </div>
      )}

      <div className="formgrid">
        <div className="field">
          <label className="field__label">Collection date</label>
          <input className="input" value={date(entry?.Collection_Date)} disabled />
        </div>
        <div className="field">
          <label className="field__label">Area</label>
          <input className="input" value={entry?.Area || ""} disabled />
        </div>
        <div className="field">
          <label className="field__label">Total</label>
          <input className="input" value={kg(newTotal)} disabled />
          <span className="field__hint">
            {Math.abs(newTotal - originalTotal) > 0.005
              ? `Was ${kg(originalTotal)}`
              : "Added up from the rows below"}
          </span>
        </div>
      </div>

      <div className="tablewrap" style={{ marginTop: 16 }}>
        <table className="table">
          <thead>
            <tr>
              <th>{codeHeader}</th>
              <th style={{ width: 190 }}>Waste collected (kg)</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const id = row[tab.idColumn];
              return (
                <tr key={id}>
                  <td>
                    <span className="table__code">{row[codeField]}</span> {nameFor(row)}
                  </td>
                  <td>
                    {readOnly ? (
                      <div style={{ textAlign: "right" }}>{kg(row[quantityField])}</div>
                    ) : (
                      <input
                        type="number" min="0" step="0.01" className="input"
                        style={{ textAlign: "right" }}
                        value={amounts[id] ?? ""}
                        onChange={(e) =>
                          setAmounts((a) => ({ ...a, [id]: e.target.value }))
                        }
                      />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="formactions">
        <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>
          {readOnly ? "Close" : "Cancel"}
        </Button>
        {!readOnly && (
          <Button
            type="button"
            onClick={save}
            disabled={!allValid || changedRows.length === 0 || saving}
          >
            {saving ? "Saving…" : "Save changes"}
          </Button>
        )}
      </div>

      {!readOnly && allValid && changedRows.length === 0 && (
        <p className="u-small u-muted" style={{ textAlign: "right", marginTop: 8 }}>
          Change a figure to enable this button.
        </p>
      )}
    </Modal>
  );
}
