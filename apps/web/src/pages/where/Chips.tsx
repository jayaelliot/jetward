import { type Chip, chipLabel, type EntryFilter, nextFilter } from "./entry-map.ts";
import "./Where.css";

export interface ChipsProps {
  chips: readonly Chip[];
  filter: EntryFilter;
  onFilter: (f: EntryFilter) => void;
}

/**
 * The legend and filter in one row: a swatch, the category word and the count. Single
 * select; the pressed chip goes back to All. Shared by the Map and the List.
 */
export function Chips({ chips, filter, onFilter }: ChipsProps) {
  return (
    <div class="wg-chips">
      {chips.map((c) => (
        <button
          key={c.filter}
          type="button"
          class="ui-chip wg-chip"
          aria-pressed={filter === c.filter}
          aria-label={chipLabel(c)}
          onClick={() => onFilter(nextFilter(filter, c.filter))}
        >
          {c.kind ? <span class={`wg-sw wg-sw--${c.kind}`} aria-hidden="true" /> : null}
          <span aria-hidden="true">{c.word}</span>
          <span class="wg-chip__n" aria-hidden="true">
            {c.count}
          </span>
        </button>
      ))}
    </div>
  );
}
