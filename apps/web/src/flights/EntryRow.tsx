import type { FlightView } from "@jetward/core";
import { useState } from "preact/hooks";
import { usePassports } from "../data/passports.ts";
import { navigate } from "../lib/router.ts";
import { airport, useAirportsReady } from "../ref/airports.ts";
import { useEntryData } from "../ref/entry-data.ts";
import { CountrySheet } from "../ui/CountrySheet.tsx";
import { Group } from "../ui/Field.tsx";
import { IconChevronRight } from "../ui/icons.tsx";
import { connectionOf } from "./connections.ts";
import { entryRowModel } from "./entry-row.ts";
import { passStep } from "./pass/pass-model.ts";

/**
 * "Entry" on the flight page: what the saved passports need to enter the arrival
 * country, in words with a swatch. Only on your own upcoming international flights outside
 * Schengen; tapping opens the country card over the page, so Back still returns to Flights.
 */
export function EntryRow({
  f,
  now,
  flights,
}: {
  f: FlightView;
  now: number;
  flights: readonly FlightView[];
}) {
  const { passports } = usePassports();
  const data = useEntryData();
  const [open, setOpen] = useState(false);
  useAirportsReady(); // redraw once the full airport list lands (the countries read it)

  const model = entryRowModel({
    role: f.role,
    status: f.state.status,
    step: passStep(f, now),
    originCountry: airport(f.origin.iata)?.country ?? null,
    destCountry: airport(f.dest.iata)?.country ?? null,
    destIata: f.dest.iata,
    passports,
    matrix: data.matrix,
  });
  if (!model || !data.matrix) return null;
  // Another of your legs leaves from here soon after this one lands (a layover, not a miss).
  const connecting = flights.some((g) => {
    if (g.id === f.id) return false;
    const c = connectionOf(f, g);
    return c != null && !c.airportChange && c.bucket !== "missed";
  });

  return (
    <>
      <Group class="fd-entry">
        <button
          type="button"
          class="ui-row"
          aria-label={model.spoken}
          onClick={() => setOpen(true)}
        >
          <span class="ui-row__label">Entry</span>
          <span class="ui-row__value fd-entry__value">
            <span class={`wg-sw wg-sw--${model.kind}`} aria-hidden="true" />
            {model.value}
          </span>
          <IconChevronRight size={14} stroke={2.4} class="ui-row__chev" />
        </button>
      </Group>
      <CountrySheet
        open={open}
        code={model.country}
        passports={passports}
        matrix={data.matrix}
        connecting={connecting}
        onClose={() => setOpen(false)}
        onSeeAll={() => {
          setOpen(false);
          navigate("/passport/where");
        }}
      />
    </>
  );
}
