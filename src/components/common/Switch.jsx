/**
 * An on/off switch for a two-state status, used where a row is either Active
 * or Inactive and the change is a single click.
 *
 * It is a real <button role="switch">, so the keyboard and screen readers
 * treat it as the control it looks like. While a write is in flight it is
 * disabled and shows the state it is moving to, so a slow sheet write never
 * invites a second click.
 */
export default function Switch({
  checked, onChange, disabled = false, busy = false, label,
  onLabel = "Active", offLabel = "Inactive",
}) {
  const classes = [
    "switch",
    checked ? "switch--on" : "switch--off",
    busy ? "switch--busy" : "",
  ].filter(Boolean).join(" ");

  return (
    <span className="switchwrap">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        className={classes}
        disabled={disabled || busy}
        title={disabled ? "You cannot change this" : `Switch to ${checked ? offLabel : onLabel}`}
        onClick={() => onChange?.(!checked)}
      >
        <span className="switch__knob" />
      </button>
      <span className="switch__label">{checked ? onLabel : offLabel}</span>
    </span>
  );
}
