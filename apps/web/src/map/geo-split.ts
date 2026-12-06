import type { LatLon } from "@jetward/core";

/** [lon, lat]; lon may leave [-180, 180] (unwrapped path, see greatCirclePath). */
export type Coord = [number, number];

export interface RouteSplit {
  /** Path from the origin up to the plane (empty before departure). */
  flown: Coord[];
  /** Path from the plane to the destination (the whole path when there is no plane). */
  rest: Coord[];
  /** Where to draw the plane, longitude unwrapped to sit next to the path. Null without a plane. */
  plane: Coord | null;
}

export const DEG = Math.PI / 180;

/** Shift `lon` by a multiple of 360 so it lies within 180 degrees of `ref`. */
export function unwrapLonNear(lon: number, ref: number): number {
  let l = lon;
  while (l - ref > 180) l -= 360;
  while (l - ref < -180) l += 360;
  return l;
}

interface Hit {
  seg: number;
  t: number;
  point: Coord;
  dist2: number;
}

/** Nearest point on one segment in a local equirectangular frame (good enough to place a cut). */
function nearestOnSegment(a: Coord, b: Coord, p: Coord): { t: number; dist2: number } {
  const k = Math.cos(((a[1] + b[1]) / 2) * DEG);
  const ax = a[0] * k;
  const bx = b[0] * k;
  const px = p[0] * k;
  const dx = bx - ax;
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (p[1] - a[1]) * dy) / len2));
  const ex = ax + t * dx - px;
  const ey = a[1] + t * dy - p[1];
  return { t, dist2: ex * ex + ey * ey };
}

/**
 * Cut `path` at the point nearest to `pos`: flown part (solid) and the rest (dashed). The cut
 * sits on the path itself, so the route stays a clean great circle even if an ADS-B fix is a few
 * km off it. `plane` is the position itself, with its longitude moved by +/-360 to match the
 * path's unwrapped longitudes. Pure.
 */
export function splitRouteAt(path: readonly Coord[], pos: LatLon | null): RouteSplit {
  if (!pos || path.length < 2) return { flown: [], rest: [...path], plane: null };

  let best: Hit | null = null;
  for (const shift of [-360, 0, 360]) {
    const p: Coord = [pos.lon + shift, pos.lat];
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i] as Coord;
      const b = path[i + 1] as Coord;
      const { t, dist2 } = nearestOnSegment(a, b, p);
      if (!best || dist2 < best.dist2) {
        best = {
          seg: i,
          t,
          dist2,
          point: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])],
        };
      }
    }
  }
  // Unreachable (path.length >= 2), but keeps the types honest.
  if (!best) return { flown: [], rest: [...path], plane: null };

  const cut = best.point;
  const flown: Coord[] = [...path.slice(0, best.seg + 1), cut];
  const rest: Coord[] = [cut, ...path.slice(best.seg + 1)];
  const plane: Coord = [unwrapLonNear(pos.lon, cut[0]), pos.lat];
  return { flown: dedupe(flown), rest: dedupe(rest), plane };
}

/** Drop consecutive duplicates; a line needs at least two distinct points, else it is empty. */
function dedupe(line: Coord[]): Coord[] {
  const out: Coord[] = [];
  for (const c of line) {
    const last = out[out.length - 1];
    if (!last || last[0] !== c[0] || last[1] !== c[1]) out.push(c);
  }
  return out.length >= 2 ? out : [];
}
