/**
 * A button.
 *
 * It does not carry a spinner of its own: the one loader for the whole
 * application sits in the middle of the window, so a button says what it is
 * doing in words — "Saving…", "Dispatching…" — and nothing competes with it.
 */
export default function Button({
  variant = "primary",
  size,
  block = false,
  icon,
  children,
  className = "",
  ...rest
}) {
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
    <button className={classes} {...rest}>
      {icon && <span aria-hidden="true">{icon}</span>}
      {children}
    </button>
  );
}
