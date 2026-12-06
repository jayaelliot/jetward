import { memo } from "preact/compat";
import { type LandPaths, landCopies, landTransform, type View } from "../passport/route-map.ts";
import type { DrawnCountry } from "./entry-map.ts";

export interface MapGeo {
  w: number;
  h: number;
  view: View;
}

export interface MapSvgProps {
  geo: MapGeo;
  /** The countries drawn, null while the shapes load or if they failed (the bare land shows). */
  countries: readonly DrawnCountry[] | null;
  land: LandPaths | null;
  label: string;
}

/** The fills of one world copy. Memoised: the picture is drawn once. */
const Fills = memo(function Fills({ countries }: { countries: readonly DrawnCountry[] }) {
  return (
    <>
      {countries.map((c) => (
        <path key={c.id} class={`wg-c wg-c--${c.fill}`} d={c.d} />
      ))}
    </>
  );
});

/** The outline of the home countries, above the fills. */
const Homes = memo(function Homes({ countries }: { countries: readonly DrawnCountry[] }) {
  return (
    <>
      {countries
        .filter((c) => c.home)
        .map((c) => (
          <path key={c.id} class="wg-home" d={c.d} />
        ))}
    </>
  );
});

/**
 * The still picture of the Where page: the world's countries in their four tier colours,
 * drawn once at the width of the card, with no gestures, rings or overlays. Countries are placed
 * with the Passport map's transform and drawn largest first. Strokes are set in user units
 * (px = 1 / view.s) on the groups, so they keep their size on screen.
 */
export function MapSvg({ geo, countries, land, label }: MapSvgProps) {
  const copies = landCopies(geo.view, geo.w);
  const px = 1 / geo.view.s;

  return (
    <svg
      class="wg-map__svg"
      viewBox={`0 0 ${geo.w} ${geo.h}`}
      width={geo.w}
      height={geo.h}
      role="img"
      aria-label={label}
    >
      <rect class="wg-map__sea" width={geo.w} height={geo.h} />
      {countries ? (
        <>
          <g stroke-width={0.4 * px}>
            {copies.map((dx) => (
              <g key={dx} transform={landTransform(geo.view, dx)}>
                <Fills countries={countries} />
              </g>
            ))}
          </g>
          <g stroke-width={1 * px}>
            {copies.map((dx) => (
              <g key={dx} transform={landTransform(geo.view, dx)}>
                <Homes countries={countries} />
              </g>
            ))}
          </g>
        </>
      ) : land ? (
        <g stroke-width={0.5 * px}>
          {copies.map((dx) => (
            <g key={dx} transform={landTransform(geo.view, dx)}>
              <path class="wg-bare" d={land.fill} />
              <path class="wg-bare-coast" d={land.coast} />
            </g>
          ))}
        </g>
      ) : null}
    </svg>
  );
}
