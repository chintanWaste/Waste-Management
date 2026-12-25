import { useEffect, useState } from "react";
import { onSheetActivity } from "../../services/sheetsApi";

/**
 * One indicator for the whole application, shown whenever it is waiting on
 * the Google Sheet.
 *
 * Every read and every write goes through one file, so the waiting can be
 * shown from one place: a line across the top of the window while anything is
 * in flight, and a word for what it is doing. A form that forgets to disable
 * its own button still cannot leave the user wondering whether the save
 * landed.
 *
 * Saving outranks loading, because a write is the one worth waiting for. A
 * read on its own waits a moment before it says anything: most reads come
 * back quickly, and a bar that flickers on every tab change is noise.
 */
export default function ActivityBar() {
  const [state, setState] = useState({ reading: 0, writing: 0, busy: false });
  const [slowRead, setSlowRead] = useState(false);

  useEffect(() => onSheetActivity(setState), []);

  const saving = state.writing > 0;
  const waiting = state.busy && !saving;

  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setTimeout(() => setSlowRead(true), 400);
    return () => {
      clearTimeout(timer);
      setSlowRead(false);
    };
  }, [waiting]);

  if (!saving && !(waiting && slowRead)) return null;

  return (
    <div className="activity" role="status" aria-live="polite">
      <div className={`activity__bar ${saving ? "activity__bar--saving" : ""}`} />
      <div className="activity__pill">
        <span className="activity__spinner" aria-hidden="true" />
        {saving ? "Saving…" : "Loading…"}
      </div>
    </div>
  );
}
