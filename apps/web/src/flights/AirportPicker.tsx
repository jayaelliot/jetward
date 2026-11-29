import { useState } from "preact/hooks";
import { type Airport, searchAirports } from "../ref/airports.ts";
import { Group, TextField } from "../ui/Field.tsx";
import { IconChevronRight } from "../ui/icons.tsx";

/*
 * Airport choice for the manual form. The form shows a disclosure row per
 * end ("From", "To"); a tap swaps the sheet to a search step. Both parts read the bundled
 * reference data, so they work offline.
 */

export interface AirportRowProps {
  label: string;
  value: Airport | null;
  onOpen: () => void;
  /** Which row asked, so focus can come back to it. */
  field: string;
}

/** A grouped row: label left, the chosen airport (or "Choose") right, chevron at 14. */
export function AirportRow({ label, value, onOpen, field }: AirportRowProps) {
  return (
    <button type="button" class="ui-row af-airport-row" data-airport-field={field} onClick={onOpen}>
      <span class="ui-row__label">{label}</span>
      <span class={value ? "ui-row__value af-picked" : "ui-row__value"}>
        {value ? (
          <>
            <b class="af-picked__iata">{value.iata}</b>
            <span class="af-picked__city"> {value.city}</span>
          </>
        ) : (
          "Choose"
        )}
      </span>
      <IconChevronRight size={14} stroke={2.4} class="ui-row__chev" />
    </button>
  );
}

export interface AirportSearchProps {
  /** "From" or "To": names the list for screen readers. */
  label: string;
  onPick: (a: Airport) => void;
}

/** Search-as-you-type over the reference data: a field, then matches as grouped rows. */
export function AirportSearch({ label, onPick }: AirportSearchProps) {
  const [text, setText] = useState("");
  const results = searchAirports(text);
  const asked = text.trim() !== "";
  return (
    <div class="af-search">
      <TextField
        label={`Search airports for ${label}`}
        labelHidden
        placeholder="City, airport or code"
        value={text}
        onValue={setText}
        autocomplete="off"
        autocapitalize="off"
        autoCorrect="off"
        spellcheck={false}
        enterkeyhint="search"
        data-autofocus=""
      />
      <p class="vh" role="status">
        {asked ? `${results.length} ${results.length === 1 ? "airport" : "airports"} found` : ""}
      </p>
      {results.length > 0 ? (
        <Group>
          {results.map((a) => (
            <button key={a.iata} type="button" class="ui-row af-match" onClick={() => onPick(a)}>
              <b class="af-match__iata">{a.iata}</b>
              <span class="af-match__text">
                {a.name}
                <span class="af-match__where">
                  {a.city}, {a.country}
                </span>
              </span>
            </button>
          ))}
        </Group>
      ) : (
        <p class="ui-field__hint">
          {asked
            ? "No airport matches that. Try the city or the three-letter code."
            : "Type a city, an airport name or its code."}
        </p>
      )}
    </div>
  );
}
