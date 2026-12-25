import { useEffect, useState } from "react";
import { onSheetActivity } from "../../services/sheetsApi";

/**
 * One loader for the whole application, in the middle of the window,
 * whenever it is waiting on the Google Sheet.
 *
 * Every read and every write goes through one file, so the waiting is shown
 * from one place rather than each of the forty-odd forms having to remember
 * to say so for itself. It covers the page while it is up, which also stops a
 * second click landing on a form that is already saving.
 *
 * Saving outranks loading, because a write is the one worth waiting for. A
 * read on its own waits a moment before anything appears: most reads come
 * back quickly, and a loader that flashes on every tab change is noise.
 */
export default function ActivityOverlay() {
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
    <div className="loading" role="status" aria-live="polite">
      <div className="loading__box">
        <span className="loading__spinner" aria-hidden="true" />
        <span className="loading__label">{saving ? "Saving…" : "Loading…"}</span>
        <span className="loading__hint">
          {saving ? "Writing to the Google Sheet" : "Reading from the Google Sheet"}
        </span>
      </div>
    </div>
  );
}
