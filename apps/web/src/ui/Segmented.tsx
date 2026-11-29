import type { ComponentChildren } from "preact";
import { useId } from "preact/hooks";
import "./Segmented.css";

export interface SegmentedProps<T extends string> {
  /** Accessible name of the group (a visible label nearby can use `labelledBy` instead). */
  label: string;
  labelledBy?: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (v: T) => void;
  disabled?: boolean;
  class?: string;
}

/**
 * Segmented control: native radios in a radiogroup with a sliding thumb, so
 * arrow keys, one tab stop and screen-reader semantics come from the browser.
 */
export function Segmented<T extends string>({
  label,
  labelledBy,
  value,
  options,
  onChange,
  disabled = false,
  class: className,
}: SegmentedProps<T>) {
  const name = useId();
  const selected = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const style = { "--n": String(options.length), "--i": String(selected) };
  return (
    <div
      role="radiogroup"
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      aria-disabled={disabled ? "true" : undefined}
      class={className ? `ui-seg ${className}` : "ui-seg"}
      style={style}
    >
      <span class="ui-seg__thumb" aria-hidden="true" />
      {options.map((o, i) => (
        <label key={o.value} class="ui-seg__opt" data-label={o.label}>
          <input
            type="radio"
            class="ui-seg__radio"
            name={name}
            value={o.value}
            checked={i === selected}
            disabled={disabled}
            onChange={() => onChange(o.value)}
          />
          {o.label}
        </label>
      ))}
    </div>
  );
}

export interface SwitchProps {
  label: ComponentChildren;
  description?: ComponentChildren;
  /** Leading icon (a device row): the hairlines then start after it. */
  icon?: ComponentChildren;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  class?: string;
}

/** Switch row: the whole row is the target; on is --ok green. */
export function Switch({
  label,
  description,
  icon,
  checked,
  onChange,
  disabled = false,
  class: className,
}: SwitchProps) {
  const id = useId();
  const cls = ["ui-switch"];
  if (icon) cls.push("ui-switch--icon");
  if (className) cls.push(className);
  return (
    <button
      type="button"
      role="switch"
      class={cls.join(" ")}
      aria-checked={checked}
      aria-labelledby={`${id}-l`}
      aria-describedby={description ? `${id}-d` : undefined}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      {icon ? <span class="ui-switch__icon">{icon}</span> : null}
      <span class="ui-switch__text">
        <span id={`${id}-l`} class="ui-switch__label">
          {label}
        </span>
        {description ? (
          <span id={`${id}-d`} class="ui-switch__desc">
            {description}
          </span>
        ) : null}
      </span>
      <span class="ui-switch__track" aria-hidden="true">
        <span class="ui-switch__knob" />
      </span>
    </button>
  );
}
