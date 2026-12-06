import type { ComponentChildren, PartialInputHTMLAttributes, TargetedMouseEvent } from "preact";
import { useId } from "preact/hooks";
import { IconChevronRight, IconExternalLink, IconTriangleAlert } from "./icons.tsx";
import "./Field.css";

/* ---- Grouped rows ------------------------------------------------------------------------- */

export interface GroupProps {
  /** Optional heading above the group (.t-foot, --ink-2). */
  title?: ComponentChildren;
  /** Optional note under the group. */
  footer?: ComponentChildren;
  /** A plain control at the end of the heading ("Edit"). Needs `title`. */
  action?: ComponentChildren;
  /** Heading level: 2 on a page under its h1 (Settings, Data sources); 3 inside a modal's h2. */
  level?: 2 | 3;
  children: ComponentChildren;
  class?: string;
}

/** A radius-16 group of rows. */
export function Group({
  title,
  footer,
  action,
  level = 3,
  children,
  class: className,
}: GroupProps) {
  const id = useId();
  const H = level === 2 ? "h2" : "h3";
  const head = title ? (
    <H id={id} class="ui-group__head t-foot">
      {title}
    </H>
  ) : null;
  return (
    <section class={className} aria-labelledby={title ? id : undefined}>
      {head && action ? (
        <div class="ui-group__headrow">
          {head}
          {action}
        </div>
      ) : (
        head
      )}
      <div class="ui-group">{children}</div>
      {footer ? <p class="ui-group__foot t-foot">{footer}</p> : null}
    </section>
  );
}

export interface RowProps {
  label: ComponentChildren;
  /** Right-hand value in --ink-2. */
  value?: ComponentChildren;
  /** Leading icon (inline size; accent colour). */
  icon?: ComponentChildren;
  /** Renders a link; external links get the external-link mark and open in a new tab. */
  href?: string;
  external?: boolean;
  onClick?: (e: TargetedMouseEvent<HTMLButtonElement>) => void;
  /** Disclosure chevron; on by default for internal links and buttons. */
  chevron?: boolean;
  destructive?: boolean;
  /**
   * aria-disabled: still focusable, taps ignored, drawn in --ink-3. Use it when the reason sits
   * in the text next to the row and `describedBy` points at it.
   */
  disabled?: boolean;
  describedBy?: string | undefined;
  class?: string;
}

/** One grouped row: label left, value right, optional disclosure chevron at 14. */
export function Row({
  label,
  value,
  icon,
  href,
  external = false,
  onClick,
  chevron,
  destructive = false,
  disabled = false,
  describedBy,
  class: className,
}: RowProps) {
  const cls = ["ui-row"];
  if (icon) cls.push("ui-row--icon");
  if (destructive) cls.push("ui-row--destructive");
  if (className) cls.push(className);
  const interactive = href !== undefined || onClick !== undefined;
  const showChev = chevron ?? (interactive && !external);
  const inner = (
    <>
      {icon ? <span class="ui-row__icon">{icon}</span> : null}
      <span class="ui-row__label">{label}</span>
      {value !== undefined ? <span class="ui-row__value">{value}</span> : null}
      {external ? <IconExternalLink size={14} class="ui-row__chev" /> : null}
      {showChev ? <IconChevronRight size={14} stroke={2.4} class="ui-row__chev" /> : null}
      {external ? <span class="vh"> (opens in a new tab)</span> : null}
    </>
  );
  if (href !== undefined) {
    return (
      <a
        class={cls.join(" ")}
        href={href}
        {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      >
        {inner}
      </a>
    );
  }
  if (onClick) {
    return (
      <button
        type="button"
        class={cls.join(" ")}
        onClick={disabled ? undefined : onClick}
        aria-disabled={disabled ? "true" : undefined}
        aria-describedby={describedBy}
      >
        {inner}
      </button>
    );
  }
  return <div class={cls.join(" ")}>{inner}</div>;
}

/* ---- Text fields -------------------------------------------------------------------------- */

type InputAttrs = Omit<
  PartialInputHTMLAttributes<HTMLInputElement>,
  "value" | "onInput" | "label" | "class" | "type" | "role"
>;

export interface TextFieldProps extends InputAttrs {
  /** Visible caps label above the field. */
  label: string;
  /** Keep the label for screen readers only (the field's purpose is obvious from context). */
  labelHidden?: boolean;
  value: string;
  onValue: (v: string) => void;
  /** Says what's wrong and how to fix it; marks the field invalid. */
  error?: string | null | undefined;
  /** Marks the field invalid when the message is shown elsewhere (a banner). */
  invalid?: boolean;
  /** Id of that message, so the field points at it. */
  describedBy?: string | undefined;
  hint?: ComponentChildren;
  /** Native input type: "email" brings up the right keyboard. Defaults to text. */
  type?: "text" | "email";
  /** "flight": the big flight-number field (.t-title3 600, 56 tall). */
  variant?: "text" | "flight";
  class?: string;
}

/** Labelled text field with an error or hint below, linked by aria-describedby. */
export function TextField({
  label,
  labelHidden = false,
  value,
  onValue,
  error,
  invalid = false,
  describedBy: extraDescribedBy,
  hint,
  variant = "text",
  type = "text",
  class: className,
  id: givenId,
  ...rest
}: TextFieldProps) {
  const auto = useId();
  const id = typeof givenId === "string" ? givenId : `${auto}-in`;
  const errId = `${auto}-err`;
  const hintId = `${auto}-hint`;
  const describedBy = [error ? errId : null, hint ? hintId : null, extraDescribedBy]
    .filter(Boolean)
    .join(" ");
  const cls = ["ui-input"];
  if (variant === "flight") cls.push("ui-input--flight");
  return (
    <div class={className ? `ui-field ${className}` : "ui-field"}>
      <label for={id} class={labelHidden ? "vh" : "ui-field__label t-caps"}>
        {label}
      </label>
      <input
        {...rest}
        type={type as "text"} // Preact types `type` as a union that insists on `list` for some members
        id={id}
        class={cls.join(" ")}
        value={value}
        onInput={(e) => onValue(e.currentTarget.value)}
        aria-invalid={error || invalid ? "true" : undefined}
        aria-describedby={describedBy || undefined}
      />
      {error ? (
        <p id={errId} class="ui-field__error">
          <IconTriangleAlert />
          <span>{error}</span>
        </p>
      ) : null}
      {hint ? (
        <p id={hintId} class="ui-field__hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export type EmailFieldProps = Omit<
  TextFieldProps,
  | "type"
  | "autocomplete"
  | "inputMode"
  | "autocapitalize"
  | "autoCorrect"
  | "spellcheck"
  | "maxLength"
>;

/** Email input with the native keyboard, autofill and capitalization settings used throughout. */
export function EmailField(props: EmailFieldProps) {
  return (
    <TextField
      {...props}
      type="email"
      autocomplete="email"
      inputMode="email"
      autocapitalize="off"
      autoCorrect="off"
      spellcheck={false}
      maxLength={254}
    />
  );
}

/** The flight-number field at the top of Add flight. Autofocused by ModalSheet. */
export function FlightNumberField(props: Omit<TextFieldProps, "variant">) {
  return (
    <TextField
      autocomplete="off"
      autocapitalize="characters"
      autoCorrect="off"
      spellcheck={false}
      enterkeyhint="search"
      inputMode="text"
      data-autofocus=""
      {...props}
      variant="flight"
    />
  );
}

/* ---- Date ------------------------------------------------------------------------------- */

/** Local calendar day `offset` days from `now`, as YYYY-MM-DD (what <input type=date> uses). */
export function isoDay(offset: number, now: Date = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

export interface DateFieldProps {
  label: string;
  /** YYYY-MM-DD, or "" when empty. */
  value: string;
  onValue: (v: string) => void;
  min?: string;
  max?: string;
  /** For tests and previews; defaults to the current time. */
  now?: Date;
  hint?: ComponentChildren;
  class?: string;
}

/** Native date row with Today and Tomorrow chips. */
export function DateField({
  label,
  value,
  onValue,
  min,
  max,
  now,
  hint,
  class: className,
}: DateFieldProps) {
  const id = useId();
  const today = isoDay(0, now);
  const tomorrow = isoDay(1, now);
  return (
    <div class={className ? `ui-field ${className}` : "ui-field"}>
      <label for={`${id}-d`} class="ui-field__label t-caps">
        {label}
      </label>
      <div class="ui-date">
        <input
          id={`${id}-d`}
          type="date"
          class="ui-date__input"
          value={value}
          min={min}
          max={max}
          onInput={(e) => onValue(e.currentTarget.value)}
          aria-describedby={hint ? `${id}-h` : undefined}
        />
        <div class="ui-date__chips">
          <button
            type="button"
            class="ui-chip"
            aria-pressed={value === today}
            onClick={() => onValue(today)}
          >
            Today
          </button>
          <button
            type="button"
            class="ui-chip"
            aria-pressed={value === tomorrow}
            onClick={() => onValue(tomorrow)}
          >
            Tomorrow
          </button>
        </div>
      </div>
      {hint ? (
        <p id={`${id}-h`} class="ui-field__hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
