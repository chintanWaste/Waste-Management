import { useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { deleteInwardEntry } from "../../services/inwardService";

/**
 * Deleting one inward entry, shared by the three single-row tabs — RRR on
 * Wheels (12.3), Special collection (12.7) and BWG characterisation (12.6).
 *
 * The three differ only in which tab the entry is in and what it is called on
 * screen, so the confirmation state, the write and the toast live here rather
 * than three times over.
 *
 * `labelFor` names the entry in the toast; `onDone` is the tab's reload.
 */
export function useEntryDelete({ tab, labelFor = (row) => row?.[tab.idColumn], onDone }) {
  const { user } = useAuth();
  const toast = useToast();

  const [confirming, setConfirming] = useState(null);
  const [removing, setRemoving] = useState("");

  const confirmDelete = async () => {
    const row = confirming;
    if (!row) return;

    const id = row[tab.idColumn];
    setRemoving(id);
    try {
      const { categoryLines } = await deleteInwardEntry({
        tab,
        id,
        label: labelFor(row),
        user,
      });
      setConfirming(null);
      toast.success(
        "Entry deleted",
        `${labelFor(row)} has been removed and archived` +
          (categoryLines
            ? `, along with its ${categoryLines} category ${categoryLines === 1 ? "line" : "lines"}.`
            : ".")
      );
      onDone?.();
    } catch (err) {
      toast.error("Could not delete the entry", err.message);
    } finally {
      setRemoving("");
    }
  };

  return { confirming, setConfirming, removing, confirmDelete };
}
