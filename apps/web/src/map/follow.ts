/*
 * Follow the plane, the pure part. While Follow is on, every map tick that has a
 * plane eases the camera centre to it, at most once a second; any drag or zoom by the user turns
 * Follow off. The engine (stage-engine.ts) calls these two and does the `easeTo`.
 */

/** Gap between camera moves (ms). */
export const FOLLOW_MIN_GAP_MS = 1000;
/** Length of each ease (ms): a little under the gap, so one move ends as the next may begin. */
export const FOLLOW_EASE_MS = 900;

/**
 * The centre to ease to now, or null (Follow off, no plane, or the last move was under a second
 * ago). `lastAt`: when the last move began (epoch ms).
 */
export function followCentre(
  on: boolean,
  plane: readonly number[] | null | undefined,
  lastAt: number,
  nowMs: number,
): [number, number] | null {
  if (!on || !plane || plane.length < 2) return null;
  if (nowMs - lastAt < FOLLOW_MIN_GAP_MS) return null;
  return [plane[0] as number, plane[1] as number];
}

/**
 * Follow after a camera gesture: a drag or zoom the user made (MapLibre gives it an
 * `originalEvent`) turns it off; our own `easeTo` has none and leaves it on.
 */
export function followAfterGesture(on: boolean, e: { originalEvent?: unknown }): boolean {
  return e.originalEvent ? false : on;
}
