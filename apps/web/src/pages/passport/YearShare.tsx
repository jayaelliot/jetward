import type { PassportFlight } from "@jetward/core";
import { useId, useState } from "preact/hooks";
import { showToast } from "../../lib/toast.ts";
import { airport } from "../../ref/airports.ts";
import { Button } from "../../ui/Button.tsx";
import { loadLand } from "./land.ts";
import type { PassportModel } from "./model.ts";
import "./YearShare.css";
import { mapAirportsOf } from "./route-map.ts";
import { defaultShareYear, shareYearCard, yearData } from "./year-card.ts";

/**
 * Share a year: after the last page of the open booklet, pick a year and send it as one image to the
 * share sheet (Messages, WhatsApp, Photos), or save it where sharing files isn't offered. In
 * January it offers the year that just ended.
 */
export function YearShare({
  model,
  flights,
  name,
  homeAirport,
}: {
  model: PassportModel;
  flights: readonly PassportFlight[];
  name: string;
  homeAirport: string | null;
}) {
  const years = model.years.map((y) => y.year);
  const [year, setYear] = useState(() => defaultShareYear(years, new Date()));
  const [busy, setBusy] = useState(false);
  const id = useId();
  const y = model.years.find((x) => x.year === year);
  if (!y) return null;

  async function share() {
    if (!y || busy) return;
    setBusy(true);
    try {
      const land = await loadLand();
      const lookup = (iata: string) => {
        const a = airport(iata);
        return a && a.lat != null && a.lon != null ? { lat: a.lat, lon: a.lon } : null;
      };
      const now = Math.floor(Date.now() / 1000);
      const data = yearData(flights, y.year, airport, now, homeAirport);
      const out = await shareYearCard({
        year: y,
        name,
        data,
        home: model.routes.home,
        airports: mapAirportsOf(data, lookup),
        land,
        font: getComputedStyle(document.body).fontFamily || "system-ui, sans-serif",
      });
      if (out === "saved") showToast(`Saved passport-${y.year}.png`);
    } catch {
      showToast("Couldn't make the image. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section class="pt-share" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} class="pt-share__title t-headline">
        Share a year
      </h2>
      <p class="pt-share__sub t-foot">One image: the year's numbers, its map and new stamps.</p>
      <div class="pt-share__row">
        {years.length > 1 ? (
          <select
            class="pt-share__year tnum"
            aria-label="Year"
            value={String(y.year)}
            onChange={(e) => setYear(Number(e.currentTarget.value))}
          >
            {years.map((n) => (
              <option key={n} value={String(n)}>
                {n}
              </option>
            ))}
          </select>
        ) : null}
        <Button
          variant="secondary"
          onClick={() => void share()}
          loading={busy ? "Making image…" : false}
        >
          Share {y.year}
        </Button>
      </div>
    </section>
  );
}
