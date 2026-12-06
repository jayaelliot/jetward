import type { ButtonHTMLAttributes, ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { Spinner } from "./icons.tsx";
import "./Button.css";

type ButtonAttrs = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "disabled" | "loading">;

export interface ButtonProps extends ButtonAttrs {
  /** primary: filled accent · secondary: fill + accent text · plain: accent text · destructive. */
  variant?: "primary" | "secondary" | "plain" | "destructive";
  /** Small: 36 tall, .t-subhead 600 (keeps a 44 px target). */
  small?: boolean;
  /** Full width (primary buttons in sheets). */
  block?: boolean;
  /** Destructive on a --fill pill (confirm dialogs). */
  fill?: boolean;
  /**
   * true: natively disabled. "focusable": aria-disabled, still focusable, clicks ignored. Use it
   * when a reason sits next to the button (link it with aria-describedby).
   */
  disabled?: boolean | "focusable";
  /** While set, the label changes to this ("Looking up…"), a spinner shows and the width holds. */
  loading?: string | false | undefined;
  icon?: ComponentChildren;
  children?: ComponentChildren;
}

/** The app's button. */
export function Button({
  variant = "primary",
  small = false,
  block = false,
  fill = false,
  disabled = false,
  loading,
  icon,
  children,
  class: className,
  type = "button",
  onClick,
  style,
  ...rest
}: ButtonProps) {
  const ref = useRef<HTMLButtonElement>(null);
  const width = useRef(0);
  const busy = typeof loading === "string" && loading !== "";

  // Remember the resting width so the loading label can't resize the button. Keep it current if
  // the button's intrinsic width changes, without reading layout on every parent render.
  useLayoutEffect(() => {
    if (busy || block || !ref.current) return;
    const button = ref.current;
    const measure = () => {
      if (ref.current === button) width.current = button.getBoundingClientRect().width;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(button);
    return () => observer.disconnect();
  }, [busy, children, icon, variant, small, block, fill, className, style]);

  const soft = disabled === "focusable" || busy;
  const cls = ["ui-btn", `ui-btn--${variant}`];
  if (small) cls.push("ui-btn--small");
  if (block) cls.push("ui-btn--block");
  if (fill) cls.push("ui-btn--fill");
  if (busy && !block) cls.push("ui-btn--locked");
  if (className) cls.push(String(className));

  const lockStyle = busy && !block && width.current > 0 ? { width: `${width.current}px` } : null;
  const mergedStyle =
    lockStyle && typeof style === "object" && style !== null
      ? { ...(style as Record<string, string>), ...lockStyle }
      : (lockStyle ?? style);

  return (
    <button
      {...rest}
      ref={ref}
      type={type}
      class={cls.join(" ")}
      style={mergedStyle}
      disabled={disabled === true}
      aria-disabled={soft ? "true" : undefined}
      aria-busy={busy ? "true" : undefined}
      onClick={(e) => {
        if (soft) {
          e.preventDefault();
          return;
        }
        onClick?.(e);
      }}
    >
      {busy ? <Spinner size={16} /> : icon}
      <span class="ui-btn__label">{busy ? loading : children}</span>
    </button>
  );
}
