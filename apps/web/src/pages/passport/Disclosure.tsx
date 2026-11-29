import type { ComponentChildren } from "preact";
import { IconChevronDown } from "../../ui/icons.tsx";
import "./Disclosure.css";

export interface DisclosureProps {
  /** The stored id, "year-2026": also names the panel in the DOM. */
  id: string;
  /** What VoiceOver reads for the row ("2023, 3 new countries, 9 flights"). */
  label: string;
  open: boolean;
  onToggle: () => void;
  /** The closed row's visible content, left of the chevron. */
  summary: ComponentChildren;
  children: ComponentChildren;
  class?: string;
}

/**
 * One disclosure row of the Passport: years, record groups and top lists share it. A
 * full-width button with a chevron, and a region that opens by animating grid rows 0fr to 1fr. A
 * closed panel is `inert` and `aria-hidden`, so Tab and VoiceOver skip it.
 */
export function Disclosure({
  id,
  label,
  open,
  onToggle,
  summary,
  children,
  class: cls,
}: DisclosureProps) {
  const panelId = `dsc-${id}`;
  const buttonId = `${panelId}-btn`;
  return (
    <div class={`dsc${open ? " dsc--open" : ""}${cls ? ` ${cls}` : ""}`}>
      <button
        type="button"
        id={buttonId}
        class="dsc__row"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={label}
        onClick={onToggle}
      >
        <span class="dsc__sum">{summary}</span>
        <IconChevronDown class="dsc__chev" size={20} />
      </button>
      <section
        id={panelId}
        class="dsc__panel"
        aria-labelledby={buttonId}
        inert={!open}
        aria-hidden={open ? undefined : "true"}
      >
        <div class="dsc__inner">
          <div class="dsc__body">{children}</div>
        </div>
      </section>
    </div>
  );
}
