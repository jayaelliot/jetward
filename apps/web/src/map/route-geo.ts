/* Pure longitude geometry shared by the booklet route map and the Passport stage layers
 * (moved from pages/passport/route-map.ts, FMAP-29). */

/** Longitude wrapped to [-180, 180). */
export function wrapLon(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

/**
 * The meridian to centre on: opposite the middle of the widest gap between the given longitudes
 * (on the circle). One longitude: that one. None: `fallback`.
 */
export function centralLon(lons: readonly number[], fallback: number): number {
  if (lons.length === 0) return wrapLon(fallback);
  const xs = [...new Set(lons.map(wrapLon))].sort((a, b) => a - b);
  if (xs.length === 1) return xs[0] as number;
  let gap = -1;
  let start = 0;
  for (let i = 0; i < xs.length; i++) {
    const a = xs[i] as number;
    const b = i + 1 < xs.length ? (xs[i + 1] as number) : (xs[0] as number) + 360;
    if (b - a > gap) {
      gap = b - a;
      start = a;
    }
  }
  return wrapLon(start + gap / 2 + 180);
}

/**
 * A recorded strand is drawn thinner than the route's arc, so a route flown often becomes a braid
 * of slightly different lines that still reads about as heavy as its arc would.
 */
export const STRAND_WIDTH = 0.7;
