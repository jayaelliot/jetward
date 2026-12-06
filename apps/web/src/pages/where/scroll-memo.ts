/*
 * Where the Where-can-I-go page was scrolled to when the full-screen map opened, so Close
 * can return to the same spot, as on the Passport. Module memory only: nothing is stored, and a
 * reload forgets it. WhereCanIGo calls `rememberWhereScroll` when it opens the map and
 * `takeWhereScroll` when it mounts.
 */
import { onSignOut } from "../../data/sign-out.ts";

let top: number | null = null;

/** Sign-out or account switch: forget the position. */
export function resetWhereScroll() {
  top = null;
}
onSignOut(resetWhereScroll);

export function rememberWhereScroll(value: number) {
  top = Number.isFinite(value) ? Math.max(0, value) : null;
}

/** The remembered position, once: a second call (or none remembered) gives null. */
export function takeWhereScroll(): number | null {
  const v = top;
  top = null;
  return v;
}
