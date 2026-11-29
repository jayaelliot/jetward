import { IconChevronsUpDown } from "../../ui/icons.tsx";

/**
 * A unit setting: the row shows the value and a chevron; the native <select> covers it, so the
 * system picker opens on tap and keyboard and screen readers get a real select.
 */
export function SelectRow<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (v: T) => void;
}) {
  const current = options.find((o) => o.value === value)?.label ?? value;
  return (
    <div class="ui-row st-select">
      <span class="ui-row__label" aria-hidden="true">
        {label}
      </span>
      <span class="ui-row__value" aria-hidden="true">
        {current}
      </span>
      <IconChevronsUpDown size={14} stroke={2.4} class="ui-row__chev" />
      <select
        class="st-select__native"
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.currentTarget.value as T)}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}
