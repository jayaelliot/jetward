// Where the stage's style comes from: the online basemap (fetched once, recoloured, or turned into
// the Satellite style) or the bundled outline map, with the fallbacks between them.
// Split out of stage-engine.ts; the map instance, the `offline` flag and the style switch itself
// stay with the engine.
import type { StyleSpecification } from "maplibre-gl";
import {
  type MapPalette,
  recolourBasemap,
  type StyleLike,
  withAntarcticaMask,
} from "./basemap-style.ts";
import { offlinePaletteFrom, offlineStyle } from "./offline-style.ts";
import { satelliteBasemap } from "./satellite-style.ts";
import { withTexture } from "./texture.ts";

/**
 * Our own copy of the OpenFreeMap Positron style (public/map/positron-style.json, licence notice
 * in public/map/POSITRON-LICENSE.md; layer ids checked 2026-11-29). One style for both themes,
 * recoloured in basemap-style.ts. Only the tiles come from OpenFreeMap (https://openfreemap.org/tos/);
 * hosting the style ourselves is what their quick start asks of anyone who modifies it. The credit
 * is shown by MapCredit.
 */
const POSITRON_URL = new URL(`${import.meta.env.BASE_URL}map/positron-style.json`, document.baseURI)
  .href;
/** Give up on the online style after this long and use the bundled outline map. */
const STYLE_TIMEOUT_MS = 4000;
/** More than this many tile errors within the window also switches to the outline map. */
const TILE_ERRORS = 3;
const TILE_ERROR_WINDOW_MS = 10_000;

const LAND_URL = new URL(`${import.meta.env.BASE_URL}map/land-110m.json`, document.baseURI).href;
/** The Antarctic land the outline globe adds (flat maps leave it out). */
const ANTARCTICA_URL = new URL(`${import.meta.env.BASE_URL}map/land-aq-110m.json`, document.baseURI)
  .href;

/** The thin atmosphere around the globe: strong far out, gone by zoom 5. */
export const SKY = {
  "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 0.7, 3, 0.4, 5, 0],
};

/** What kind of style to build; the engine decides (Satellite is never wanted on the flat visa map). */
export interface StyleOptions {
  /** The Satellite style instead of the vector one (online only). */
  satellite?: boolean;
  /** Mercator, no atmosphere: the visa map and the Welcome backdrop. Otherwise a globe. */
  flat?: boolean;
  /** The dark theme: the imagery's brightness ceiling. */
  dark?: boolean;
}

let positron: Promise<StyleLike> | null = null;
function fetchPositron(): Promise<StyleLike> {
  positron ??= fetch(POSITRON_URL, { signal: AbortSignal.timeout(STYLE_TIMEOUT_MS) })
    .then((r) => {
      if (!r.ok) throw new Error(`style ${r.status}`);
      return r.json() as Promise<StyleLike>;
    })
    .catch((error: unknown) => {
      positron = null;
      throw error;
    });
  return positron;
}

/** The projection (and, on the globe, the sky) go in the style: MapLibre applies them as it loads. */
export function withProjection<T extends object>(style: T, flat: boolean): T {
  const {
    sky: _sky,
    projection: _projection,
    ...rest
  } = style as T & {
    sky?: unknown;
    projection?: unknown;
  };
  return (
    flat
      ? { ...rest, projection: { type: "mercator" } }
      : { ...rest, projection: { type: "globe" }, sky: SKY }
  ) as T;
}

function styleFor(
  off: boolean,
  palette: () => MapPalette,
  opts: StyleOptions,
): Promise<StyleSpecification> {
  const flat = opts.flat === true;
  const outline = () =>
    withProjection(
      offlineStyle(
        LAND_URL,
        offlinePaletteFrom(palette()),
        flat ? undefined : ANTARCTICA_URL,
      ) as unknown as StyleSpecification,
      flat,
    );
  if (off) return Promise.resolve(outline());
  return fetchPositron().then((raw) => {
    const p = palette();
    // Antarctica is painted over on the flat Map only; a globe, and the imagery, keep it.
    const styled = opts.satellite
      ? satelliteBasemap(raw, p, { dark: opts.dark === true, now: Date.now() })
      : withAntarcticaMask(withTexture(recolourBasemap(raw, p), p), flat);
    return withProjection(styled as unknown as StyleSpecification, flat);
  });
}

/**
 * Load the online or outline style; a failed online load falls back to the outline. `setOffline`
 * is told which one it is the moment the load settles, before the caller resumes. `palette` is
 * read when the style is built (after the fetch), so a theme change during the fetch is honoured.
 */
export async function loadStyle(
  wantOffline: boolean,
  palette: () => MapPalette,
  setOffline: (offline: boolean) => void,
  opts: StyleOptions = {},
): Promise<StyleSpecification> {
  try {
    const style = await styleFor(wantOffline, palette, opts);
    setOffline(wantOffline);
    return style;
  } catch {
    setOffline(true);
    return styleFor(true, palette, opts);
  }
}

/**
 * Note a tile error at time `t` in the running list (ms timestamps, oldest first), dropping those
 * outside the window. True when there have been too many recently: switch to the outline map (or,
 * for the imagery, to the vector map).
 */
export function tileErrorTripped(errors: number[], t: number): boolean {
  errors.push(t);
  while (errors.length && t - (errors[0] ?? t) > TILE_ERROR_WINDOW_MS) {
    errors.shift();
  }
  return errors.length > TILE_ERRORS;
}
