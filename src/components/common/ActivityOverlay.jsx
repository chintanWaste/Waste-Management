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
 * A write raises it at once; a read waits a moment first, because most reads
 * come back quickly and a loader that flashes on every tab change is noise.
 * Either way it is the same spinner, with nothing written on it.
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

  const show = saving || (waiting && slowRead);

  /*
   * Hold the page still while it is up, the way a dialog does.
   *
   * The overlay is fixed, so it stayed put while the form behind it scrolled
   * away underneath — a spinner floating over a page that moves reads as a
   * page still in use, and the save it is waiting on is the one thing that
   * cannot be interrupted. The previous value is put back rather than cleared,
   * so a save started from inside a dialog leaves that dialog's own lock
   * standing when the spinner goes.
   */
  useEffect(() => {
    if (!show) return undefined;
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = overflow; };
  }, [show]);

  if (!show) return null;

  return (
    <div
      className="loading"
      role="status"
      aria-live="polite"
      // Nothing is written on it, so the word lives here instead — a screen
      // reader still hears which of the two is happening.
      aria-label={saving ? "Saving" : "Loading"}
    >
      <div className="loading__box">
        <span className="loading__spinner" aria-hidden="true" />
      </div>
    </div>
  );
}
