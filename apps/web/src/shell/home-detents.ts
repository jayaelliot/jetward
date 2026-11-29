/*
 * Home sheet geometry: two detents stored by name, their y positions for a
 * frame, and which gestures may move the sheet. Pure (test/home-detents.test.ts); HomeSheet.tsx
 * wires the pointers and sheet-physics.ts does the spring.
 */

export type DetentName = "low" | "high" | "min" | "replay";

/** One sheet carries the list and each flight's detail; the low detent differs. */
export type SheetMode = "home" | "detail";

/** Detail: the sheet's top at 28 % of the frame, so the route stays visible above the pass. */
const DETAIL_LOW = 0.28;

/**
 * Replay detent (detail only): the sheet's top at half the frame, so a flight's replay shows on the
 * map above it while the profile card stays inside the sheet. Requested by the replay, never
 * dragged to; kept between the low and the lowered detent on short screens.
 */
const REPLAY = 0.5;

/**
 * Lowered detent (flights list and flight detail): the sheet tucked down so just its grabber and the top of the
 * pass show (the sheet is never shorter than 120 px plus its 8 px bottom inset), leaving the map
 * and the flown route clear. It can rest here to scroll around the map; a flight is left with Back, not by dragging.
 */
const DETAIL_MIN_SHOW = 128;

/** Sheet top at the low detent, as a share of the frame height (about 47 % of sheet showing:
 * two full rows). Was 0.62 (to hide the third row under the tab bar); raised once the tab
 * bar got its blurred fade, owner 2026-11-09 (IMG_4094). */
const HOME_LOW = 0.53;
/**
 * The highest the low detent may sit when the first row needs more room (short screens): the
 * map keeps at least this share of the frame above the sheet.
 */
const HOME_LOW_MIN = 0.36;

export interface SheetMetrics {
  /** Frame (window) height. */
  height: number;
  safeTop: number;
  /**
   * Sheet height that must show at the low detent: the header, the first full row (or the empty
   * state) and the tab-bar clearance, measured by the sheet. Unknown until it has rendered.
   */
  peek?: number | undefined;
  /**
   * Sheet height that must show at the lowered detent on the home list: grabber and header
   * (title, "Updated at", bell) plus the tab-bar clearance, measured by the sheet. The floating
   * tab bar sits over the sheet's bottom, so a fixed height would hide the header behind it.
   */
  minShow?: number | undefined;
}

/** Recomputed from the name after every resize; never guessed from y (the v4 bug). */
export function detentY(name: DetentName, m: SheetMetrics, mode: SheetMode = "home"): number {
  const high = m.safeTop + 8;
  if (name === "high") return high;
  if (name === "min") {
    const show = Math.max(DETAIL_MIN_SHOW, m.minShow ?? 0);
    return Math.max(detentY("low", m, mode), Math.round(m.height - show));
  }
  if (name === "replay") {
    return Math.min(
      detentY("min", m, mode),
      Math.max(detentY("low", m, mode), Math.round(m.height * REPLAY)),
    );
  }
  if (mode === "detail") return Math.max(high, Math.round(m.height * DETAIL_LOW));
  const share = Math.round(m.height * HOME_LOW);
  const fit = m.peek != null && m.peek > 0 ? Math.round(m.height - m.peek) : share;
  return Math.max(high, Math.round(m.height * HOME_LOW_MIN), Math.min(share, fit));
}

/** Tab bar (62 tall, 12 above the safe area or more) plus 8 px of air: the peek's bottom margin. */
export function tabClearance(safeBottom: number): number {
  return Math.max(12, safeBottom - 12) + 62 + 8;
}

export function detentList(
  m: SheetMetrics,
  mode: SheetMode = "home",
  lowerable = false,
): [low: number, high: number, min?: number] {
  const low = detentY("low", m, mode);
  const high = detentY("high", m, mode);
  return lowerable ? [low, high, detentY("min", m, mode)] : [low, high];
}

/** The detent names in the same order as `detentList`, to turn a picked index back into a name. */
export function detentNames(lowerable = false): DetentName[] {
  return lowerable ? ["low", "high", "min"] : ["low", "high"];
}

/** Detail dismiss: a finger more than 120 px below the low detent, or a flick down. */
const DISMISS = { distance: 120, velocity: 900 } as const;

/**
 * Whether releasing the detail sheet goes back to the list. `fingerY` is where the finger would
 * have put the sheet's top (no rubber band), `startDetent` the detent the drag began on, and `v`
 * the release velocity in px/s (down is positive).
 */
export function shouldDismissDetail(
  fingerY: number,
  low: number,
  startDetent: DetentName,
  v: number,
): boolean {
  if (fingerY - low > DISMISS.distance) return true;
  return startDetent === "low" && v > DISMISS.velocity && fingerY > low - 24;
}

/** Grabber and header drag after 4 px; the body needs 8 px so taps still open rows. */
const SLOP = { handle: 4, body: 8 } as const;

export type Zone = "handle" | "body";

export type Claim = "wait" | "drag" | "release";

/**
 * Whether a pointer that has moved (dx, dy) since pointer-down should move the sheet ("drag"),
 * be left to the browser ("release": a sideways swipe, or a body scroll at the high detent), or
 * hasn't moved far enough to tell yet ("wait"). dy > 0 is downward.
 */
export function claimGesture(
  zone: Zone,
  detent: DetentName,
  dx: number,
  dy: number,
  bodyScrollTop: number,
): Claim {
  const slop = zone === "body" ? SLOP.body : SLOP.handle;
  if (Math.hypot(dx, dy) < slop) return "wait";
  if (Math.abs(dx) > Math.abs(dy)) return "release";
  if (zone === "handle" || detent !== "high") return "drag";
  // High detent, body: only a pull down from the very top moves the sheet; the rest scrolls.
  return dy > 0 && bodyScrollTop <= 0 ? "drag" : "release";
}

/** The other detent, for a grabber tap or Enter/Space on it. From the lowered or replay one it comes to low. */
export function toggled(d: DetentName): DetentName {
  return d === "low" ? "high" : "low";
}

/**
 * What a replay request does to the sheet: `goto` is the detent to spring to (null: stay), and
 * `returnTo` the memory to keep: the detent the sheet was at before the replay took it, so
 * `null` (the replay ended) can give it back. A hand drag clears the memory; the caller does that.
 */
export function replayStep(
  request: "replay" | null,
  current: DetentName,
  returnTo: DetentName | null,
): { goto: DetentName | null; returnTo: DetentName | null } {
  if (request === "replay") {
    if (current === "replay") return { goto: null, returnTo };
    return { goto: "replay", returnTo: current };
  }
  return { goto: current === "replay" ? returnTo : null, returnTo: null };
}

/** Sheet top above this share of the frame hides the map credit. */
export function creditHidden(y: number, height: number): boolean {
  return y < height * 0.25;
}
