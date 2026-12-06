import type { PassportData } from "@jetward/core";
import { useMemo } from "preact/hooks";
import type { MapAirport } from "../../../map/route-map-types.ts";
import { airport } from "../../../ref/airports.ts";
import { IconMaximize } from "../../../ui/icons.tsx";
import type { RoutesModel } from "../model.ts";
import { RouteMap } from "../RouteMap.tsx";
import { mapAirportsOf } from "../route-map.ts";

function Legend({ m }: { m: RoutesModel }) {
  const one = m.minCount === m.maxCount;
  const word = (n: number) => `${n} ${n === 1 ? "flight" : "flights"}`;
  return (
    <ul class="bk-legend t-foot" aria-label="Legend">
      {m.home ? (
        <li class="bk-legend__item">
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" focusable="false">
            <circle class="bk-map__home" cx="7" cy="7" r="4.5" />
          </svg>
          Home, {m.homeCity}
        </li>
      ) : null}
      <li class="bk-legend__item">
        <svg width="22" height="14" viewBox="0 0 22 14" aria-hidden="true" focusable="false">
          <path class="bk-legend__line" d="M2 7h18" stroke-width={m.minWidth} />
        </svg>
        {one ? `${word(m.minCount)} each` : word(m.minCount)}
      </li>
      {one ? null : (
        <li class="bk-legend__item">
          <svg width="22" height="14" viewBox="0 0 22 14" aria-hidden="true" focusable="false">
            <path class="bk-legend__line" d="M2 7h18" stroke-width={m.maxWidth} />
          </svg>
          {word(m.maxCount)}
        </li>
      )}
    </ul>
  );
}

export function RoutesPage({
  m,
  data,
  onExpand,
}: {
  m: RoutesModel;
  data: PassportData;
  /** Part B passes this to open the full-screen map; without it the map is plain. */
  onExpand?: (() => void) | undefined;
}) {
  const airports = useMemo<MapAirport[]>(() => mapAirportsOf(data, airport), [data]);

  const map = (
    <RouteMap routes={data.routes} airports={airports} home={m.home} label={m.mapLabel} />
  );
  return (
    <section class="bk-page bk-routes" aria-labelledby="bk-routes-title">
      <header class="bk-title">
        <h2 id="bk-routes-title" class="t-large">
          Routes
        </h2>
        <p class="bk-title__sub t-foot">{m.sub}</p>
      </header>
      {onExpand ? (
        <button
          type="button"
          class="bk-routes__map bk-routes__map--btn"
          aria-label="Open the route map"
          onClick={onExpand}
        >
          {map}
          <span class="bk-routes__expand" aria-hidden="true">
            <IconMaximize size={16} />
          </span>
        </button>
      ) : (
        <div class="bk-routes__map">{map}</div>
      )}
      <Legend m={m} />
    </section>
  );
}
