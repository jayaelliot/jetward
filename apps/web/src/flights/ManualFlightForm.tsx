import type { ComponentChildren } from "preact";
import type { ManualDraft } from "../lib/add-flight.ts";
import type { buildManual } from "../lib/manual.ts";
import { Group } from "../ui/Field.tsx";
import { AirportRow } from "./AirportPicker.tsx";

export type AirportEnd = "origin" | "dest";

interface ManualFlightFormProps {
  formId: string;
  manual: ManualDraft;
  /** The draft as `buildManual` reads it right now (only its arrival-day note is used here). */
  preview: ReturnType<typeof buildManual>;
  setM: (patch: Partial<ManualDraft>) => void;
  onSubmit: (e: Event) => void;
  /** Open the airport search step for one end of the route. */
  onOpenAirport: (end: AirportEnd) => void;
  errorBanner: ComponentChildren;
}

/** The by-hand entry form: number, route, local times, aircraft. */
export function ManualFlightForm({
  formId,
  manual,
  preview,
  setM,
  onSubmit,
  onOpenAirport,
  errorBanner,
}: ManualFlightFormProps) {
  const dayNote =
    preview.ok && preview.arrivesDayOffset > 0
      ? `Arrives ${preview.arrivesDayOffset === 1 ? "the next day" : `${preview.arrivesDayOffset} days later`}.`
      : preview.ok && preview.arrivesDayOffset < 0
        ? "Arrives the day before, local time."
        : "Times are local to each airport.";
  return (
    <form id={formId} class="af-form" onSubmit={onSubmit} noValidate>
      <Group title="Flight number (optional)">
        <label class="ui-row af-row">
          <span class="ui-row__label">Airline code</span>
          <input
            class="af-row__input"
            type="text"
            placeholder="KL"
            maxLength={3}
            autocapitalize="characters"
            autocomplete="off"
            autoCorrect="off"
            spellcheck={false}
            value={manual.carrier}
            onInput={(e) => setM({ carrier: e.currentTarget.value })}
          />
        </label>
        <label class="ui-row af-row">
          <span class="ui-row__label">Number</span>
          <input
            class="af-row__input"
            type="text"
            placeholder="1521"
            maxLength={5}
            inputMode="numeric"
            autocomplete="off"
            value={manual.number}
            onInput={(e) => setM({ number: e.currentTarget.value })}
          />
        </label>
      </Group>
      <Group title="Route">
        <AirportRow
          field="origin"
          label="From"
          value={manual.origin}
          onOpen={() => onOpenAirport("origin")}
        />
        <AirportRow
          field="dest"
          label="To"
          value={manual.dest}
          onOpen={() => onOpenAirport("dest")}
        />
        <label class="ui-row af-row">
          <span class="ui-row__label">Departure date</span>
          <input
            class="af-row__input"
            type="date"
            value={manual.date}
            onInput={(e) => setM({ date: e.currentTarget.value })}
          />
        </label>
      </Group>
      <Group title="Times" footer={dayNote}>
        <label class="ui-row af-row">
          <span class="ui-row__label">
            Departs
            <span class="af-row__sub t-foot">
              {manual.origin ? `${manual.origin.iata} time` : "Local time"}
            </span>
          </span>
          <input
            class="af-row__input"
            type="time"
            value={manual.depTime}
            onInput={(e) => setM({ depTime: e.currentTarget.value })}
          />
        </label>
        <label class="ui-row af-row">
          <span class="ui-row__label">
            Arrives
            <span class="af-row__sub t-foot">
              {manual.dest ? `${manual.dest.iata} time` : "Local time"}
            </span>
          </span>
          <input
            class="af-row__input"
            type="time"
            value={manual.arrTime}
            onInput={(e) => setM({ arrTime: e.currentTarget.value })}
          />
        </label>
      </Group>
      <Group title="Aircraft (optional)">
        <label class="ui-row af-row">
          <span class="ui-row__label">Type</span>
          <input
            class="af-row__input"
            type="text"
            placeholder="B738"
            maxLength={20}
            autocapitalize="characters"
            autocomplete="off"
            spellcheck={false}
            value={manual.aircraftType}
            onInput={(e) => setM({ aircraftType: e.currentTarget.value })}
          />
        </label>
        <label class="ui-row af-row">
          <span class="ui-row__label">Registration</span>
          <input
            class="af-row__input"
            type="text"
            placeholder="PH-BXA"
            maxLength={12}
            autocapitalize="characters"
            autocomplete="off"
            spellcheck={false}
            value={manual.tail}
            onInput={(e) => setM({ tail: e.currentTarget.value })}
          />
        </label>
      </Group>
      <p class="af-note t-foot">
        Flights added by hand aren't tracked. Their times stay as you enter them.
      </p>
      {errorBanner}
    </form>
  );
}
