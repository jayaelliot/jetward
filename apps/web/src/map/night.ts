/*
 * The night side of the globe: where the sun is below the horizon, computed from the sun's
 * position for a given moment. Thirteen thin polygons, from just before sunset to the end of
 * astronomical twilight, each drawn at a low opacity, stack into a soft terminator. Pure, so
 * test/map/night.test.ts can check the numbers.
 */

export const NIGHT_SOURCE = "lf-night";
export const NIGHT_LAYER = "lf-night";

/** Sun depressions below the horizon, in degrees: -1, 0, ... 11 (step 1): sunset to past nautical twilight. */
export const NIGHT_DEPRESSIONS: readonly number[] = Array.from({ length: 13 }, (_, i) => -1 + i);

/** The whole night side's opacity over each kind of map (all bands together). */
export const NIGHT_TOTAL = { satellite: 0.78, mapDark: 0.68, mapLight: 0.453 } as const;

/** The colour the bands are drawn in. */
export const NIGHT_COLOR = "#000814";

/** Refresh the bands this often while the map is visible. */
export const NIGHT_REFRESH_MS = 5 * 60_000;

const RAD = Math.PI / 180;

/**
 * Where the sun is straight overhead: declination (degrees, north positive) and longitude
 * (degrees, -180..180). The low-precision formula of the Astronomical Almanac, good to well under
 * a degree, which is plenty for a shaded globe.
 */
export function subsolar(date: Date | number): { dec: number; lon: number } {
  const ms = typeof date === "number" ? date : date.getTime();
  const n = ms / 86_400_000 + 2_440_587.5 - 2_451_545.0; // days since J2000
  const meanLon = (280.46 + 0.9856474 * n) % 360;
  const g = ((357.528 + 0.9856003 * n) % 360) * RAD;
  const lambda = (meanLon + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const eps = (23.439 - 4e-7 * n) * RAD;
  const dec = Math.asin(Math.sin(eps) * Math.sin(lambda)) / RAD;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda)) / RAD;
  const gmst = (280.46061837 + 360.98564736629 * n) % 360;
  const lon = ((((ra - gmst) % 360) + 540) % 360) - 180;
  return { dec, lon };
}

type Ring = [number, number][];
export interface NightFeature {
  type: "Feature";
  properties: { h: number };
  geometry: { type: "Polygon"; coordinates: Ring[] };
}
export interface NightCollection {
  type: "FeatureCollection";
  features: NightFeature[];
}

/**
 * The region where the sun is more than `h` degrees below the horizon, as one polygon closed over
 * the dark pole (the north pole while the sun is south of the equator). Sampled every 2 degrees of
 * longitude: the boundary is a smooth curve of latitude against longitude.
 */
export function nightPolygon(sun: { dec: number; lon: number }, h: number): NightFeature {
  // Exactly on an equinox the terminator is a meridian: nudge it off so a pole is always chosen.
  const dec = (Math.abs(sun.dec) < 1e-6 ? 1e-6 : sun.dec) * RAD;
  const north = dec < 0;
  const s = -Math.sin(h * RAD);
  const ring: Ring = [];
  for (let lon = -180; lon <= 180; lon += 2) {
    const hourAngle = (lon - sun.lon) * RAD;
    const r = Math.hypot(Math.sin(dec), Math.cos(dec) * Math.cos(hourAngle));
    const top = Math.atan2(Math.sin(dec), Math.cos(dec) * Math.cos(hourAngle));
    const k = Math.acos(Math.max(-1, Math.min(1, s / r)));
    const lat = Math.max(-90, Math.min(90, (north ? top + k : top - k) / RAD));
    ring.push([lon, lat]);
  }
  const pole = north ? 90 : -90;
  ring.push([180, pole], [-180, pole]);
  ring.push(ring[0] as [number, number]);
  return { type: "Feature", properties: { h }, geometry: { type: "Polygon", coordinates: [ring] } };
}

/** The thirteen bands for the moment `date`, lightest edge first. */
export function nightBands(date: Date | number): NightCollection {
  const sun = subsolar(date);
  return {
    type: "FeatureCollection",
    features: NIGHT_DEPRESSIONS.map((h) => nightPolygon(sun, h)),
  };
}

/** Per-band opacity so that the stacked bands add up to `total`: 1 - (1 - total)^(1/13). */
export function bandOpacity(total: number): number {
  return 1 - (1 - total) ** (1 / NIGHT_DEPRESSIONS.length);
}

/** The night layer's source (data from `nightBands`). */
export function nightSource(date: Date | number) {
  return { type: "geojson", data: nightBands(date) };
}

/** The night layer: one fill, no antialias seam between the bands. */
export function nightLayer(total: number) {
  return {
    id: NIGHT_LAYER,
    type: "fill",
    source: NIGHT_SOURCE,
    paint: {
      "fill-color": NIGHT_COLOR,
      "fill-opacity": bandOpacity(total),
      "fill-antialias": false,
    },
  };
}

/** Theme or mode change: the band opacity for a total, for `setPaintProperty`. */
export function nightPaintOps(total: number): [string, string, number][] {
  return [[NIGHT_LAYER, "fill-opacity", bandOpacity(total)]];
}
