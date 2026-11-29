/*
 * Where the Passport was scrolled to when the full-screen route map opened, so Close can
 * return to the same spot. Module memory only: nothing is stored, and a reload forgets it.
 * Passport.tsx calls `rememberPassportScroll` when it opens the map and `takePassportScroll`
 * when it mounts.
 */
import { onSignOut } from "../../data/sign-out.ts";

let top: number | null = null;

/** Sign-out or account switch: forget the position. */
export function resetPassportScroll() {
  top = null;
}
onSignOut(resetPassportScroll);

export function rememberPassportScroll(value: number) {
  top = Number.isFinite(value) ? Math.max(0, value) : null;
}

/** The remembered position, once: a second call (or none remembered) gives null. */
export function takePassportScroll(): number | null {
  const v = top;
  top = null;
  return v;
}
