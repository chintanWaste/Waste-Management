/**
 * The text of a button, however it was nested.
 *
 * Buttons here are written as an icon and a label, and the label is what says
 * whether anything is happening.
 */
function textOf(children) {
  if (children === null || children === undefined || typeof children === "boolean") return "";
  if (Array.isArray(children)) return children.map(textOf).join("");
  if (typeof children === "object") return textOf(children.props?.children);
  return String(children);
}

/**
 * A button, with a spinner while it is working.
 *
 * `busy` turns the spinner on. A disabled button whose label trails off —
 * "Saving…", "Dispatching…", "Deleting and archiving…" — is taken to be
 * working too, which is how every form in the application already writes the
 * waiting state, so they all show it without being changed one by one.
 */
export default function Button({
  variant = "primary",
  size,
  block = false,
  icon,
  busy = false,
  children,
  className = "",
  ...rest
}) {
  const working = busy || (rest.disabled && textOf(children).trim().endsWith("…"));
  const classes = [
    "btn",
    `btn--${variant}`,
    size === "sm" ? "btn--sm" : "",
    block ? "btn--block" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <button className={classes} {...rest} aria-busy={working || undefined}>
      {working && <span className="btn__spinner" aria-hidden="true" />}
      {icon && <span aria-hidden="true">{icon}</span>}
      {children}
    </button>
  );
}
