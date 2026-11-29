import { unwrapLonNear } from "./geo-split.ts";
import type { BubbleCandidate, ScreenPt } from "./passport-layers.ts";

type Project = (c: [number, number]) => ScreenPt;

/**
 * Passport map taps. Features are stored with longitudes in -180..180, but the map draws extra
 * world copies, so a tap on the next copy has to compare against the feature on that copy: move each
 * longitude to within 180 degrees of the tap's own longitude before projecting.
 */
export function airportCandidate(
  iata: string,
  coord: [number, number],
  tapLng: number,
  project: Project,
): { iata: string; x: number; y: number } {
  const p = project([unwrapLonNear(coord[0], tapLng), coord[1]]);
  return { iata, x: p.x, y: p.y };
}

/** A bubble on the copy of the world under the tap (same rule as `airportCandidate`). */
export function bubbleCandidate(
  id: number,
  r: number,
  coord: [number, number],
  tapLng: number,
  project: Project,
): BubbleCandidate {
  const at: [number, number] = [unwrapLonNear(coord[0], tapLng), coord[1]];
  const p = project(at);
  return { id, r, x: p.x, y: p.y, coord: at };
}

/** One candidate per line part. The first coordinate follows the tap, each next one the previous. */
export function routeCandidates(
  rk: string,
  parts: number[][][],
  tapLng: number,
  project: Project,
): { rk: string; pts: ScreenPt[] }[] {
  return parts.map((part) => {
    let ref = tapLng;
    const pts: ScreenPt[] = [];
    for (const c of part) {
      const lng = unwrapLonNear(c[0] as number, ref);
      ref = lng;
      const p = project([lng, c[1] as number]);
      pts.push({ x: p.x, y: p.y });
    }
    return { rk, pts };
  });
}
