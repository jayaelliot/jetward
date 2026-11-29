import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { MapAirport, MapRoute } from "../../map/route-map-types.ts";
import { useLand } from "./land.ts";
import { buildRouteMap, landTransform } from "./route-map.ts";

export interface RouteMapProps {
  routes: readonly MapRoute[];
  airports: readonly MapAirport[];
  home: string | null;
  /** The summary VoiceOver reads (role="img"). */
  label: string;
}

/** Height ÷ width of the map band (about 16:10). */
const ASPECT = 0.62;

/**
 * The routes page map: always the bundled offline world, no tiles. One SVG sized
 * in real pixels (measured), so arc widths are true px: sea, land with a hairline coast, the
 * great-circle arcs (1.3–3 px by frequency), or the paths actually flown where they were
 * recorded (a braid of thinner strands), airport dots and the labels that fit. The home
 * airport is an accent dot with a card ring. Static: role="img" with a summary label.
 */
export function RouteMap({ routes, airports, home, label }: RouteMapProps) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  const land = useLand();

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setW(Math.round(el.getBoundingClientRect().width));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const h = Math.round(w * ASPECT);
  const geo = useMemo(
    () => (w > 0 ? buildRouteMap(routes, airports, home, w, h) : null),
    [routes, airports, home, w, h],
  );

  return (
    <div ref={box} class="bk-map">
      {geo ? (
        <svg
          class="bk-map__svg"
          viewBox={`0 0 ${geo.w} ${geo.h}`}
          width={geo.w}
          height={geo.h}
          role="img"
          aria-label={label}
        >
          <rect class="bk-map__sea" width={geo.w} height={geo.h} />
          {land ? (
            <g class="bk-map__world">
              {geo.copies.map((dx) => (
                <g key={dx} transform={landTransform(geo.view, dx)}>
                  <path class="bk-map__land" d={land.fill} />
                  <path class="bk-map__coast" d={land.coast} />
                </g>
              ))}
            </g>
          ) : null}
          <g class="bk-map__arcs">
            {geo.arcs.map((a) => (
              <path
                key={a.key}
                d={a.d}
                stroke-width={a.widthPx}
                stroke-opacity={a.flown ? 0.8 : undefined}
              />
            ))}
          </g>
          <g class="bk-map__dots">
            {geo.dots.map((d) =>
              d.home ? (
                <circle key={d.iata} class="bk-map__home" cx={d.x} cy={d.y} r={d.r} />
              ) : (
                <circle key={d.iata} class="bk-map__apt" cx={d.x} cy={d.y} r={d.r} />
              ),
            )}
          </g>
          <g class="bk-map__labels">
            {geo.labels.map((l) => (
              <text
                key={l.iata}
                class={l.home ? "bk-map__label bk-map__label--home" : "bk-map__label"}
                x={Math.round(l.x * 10) / 10}
                y={Math.round(l.y * 10) / 10}
                text-anchor={l.anchor}
              >
                {l.iata}
              </text>
            ))}
          </g>
        </svg>
      ) : null}
    </div>
  );
}
