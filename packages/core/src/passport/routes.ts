import { CONFIG } from "../config.ts";
import type { TrackFix } from "../track.ts";
import { coordsOf } from "./legs.ts";
import type { AirportLookup, PassportLeg } from "./types.ts";

/**
 * A leg's recorded path for the route map, thinned to at most
 * CONFIG.passport.routePathPoints by even spacing, airports at both ends. Only a path that
 * covers the flight (trackStats' "complete") is used: a fragment would draw a misleading shape.
 */
export function routePath(
  l: PassportLeg,
  refs: Map<string, { lat: number; lon: number }>,
  lookup: AirportLookup,
  trackData: { fixes: TrackFix[]; flownKm: number | null } | null,
): [number, number][] | null {
  if (!l.f.track || !trackData) return null;
  const o = coordsOf(l.origin, refs, lookup);
  const d = coordsOf(l.landed, refs, lookup);
  if (!o || !d) return null;
  if (trackData.flownKm == null) return null;
  const fixes = trackData.fixes;
  const n = Math.max(2, CONFIG.passport.routePathPoints - 2);
  const picked: [number, number][] = [];
  for (let k = 0; k < n; k++) {
    const p = fixes[Math.round((k * (fixes.length - 1)) / (n - 1))];
    const prev = picked[picked.length - 1];
    if (p && (!prev || prev[0] !== p.lon || prev[1] !== p.lat)) picked.push([p.lon, p.lat]);
  }
  return [[o.lon, o.lat], ...picked, [d.lon, d.lat]];
}

/** Arc width in px for a route flown `count` times, the busiest route flown `maxCount` times. */
export function arcWidthPx(count: number, maxCount: number): number {
  const { arcWidthMinPx: lo, arcWidthMaxPx: hi } = CONFIG.passport;
  if (maxCount <= 1) return lo;
  const t = Math.min(1, Math.max(0, (count - 1) / (maxCount - 1)));
  return Math.round((lo + (hi - lo) * t) * 100) / 100;
}
