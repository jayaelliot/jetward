import {
  bearingDeg,
  bestLanding,
  CONFIG,
  type FlightState,
  landingFromFix,
  scheduledTime,
} from "@jetward/core";
import type { AdsbMemory } from "../flights/service.ts";

/**
 * A flight that goes quiet gets an estimated landing. It took off, nobody has seen it
 * land (no runway or gate actual, status not landed/arrived/diverted/cancelled), the ADS-B
 * window is over and the last status poll (schedule.ts lastStatusStage) is done or there is none:
 * without this the flight would drop out of the due set for good (for example when the last fix
 * is 300 km out over open water, with no receiver near the destination and a stale provider
 * record).
 *
 * The estimate, in order: the last airborne fix (`landingFromFix` at the fix's own time) when it
 * is flying at least 120 kt towards the destination; else the provider's best landing time; else
 * takeoff + the scheduled block time. Never earlier than takeoff + 20 min, and never in the
 * future: if it is later than `now` the flight is not quiet yet, and waits for it.
 */
export const QUIET = {
  minAfterTakeoff: 20 * 60,
  /** The last fix counts as "heading to the destination" within this many degrees. */
  headingDeg: 45,
} as const;

export type QuietDecision =
  | { kind: "none" }
  /** Everything holds except the estimate lies ahead: wake the flight at `at`. */
  | { kind: "wait"; at: number }
  | { kind: "write"; at: number };

const angleDiff = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

export interface QuietInput {
  state: FlightState;
  memory: AdsbMemory;
  dest: { lat: number; lon: number } | null;
  now: number;
  /** `nextAdsbCheck` is null: the ADS-B window is over. */
  adsbOver: boolean;
  /** `nextStatusPoll` is null: the last status stage has been polled (or there is none). */
  statusDone: boolean;
}

/** The estimate alone (no gating on the window or the polls). Null without anything to go on. */
export function quietLandingEstimate(
  s: FlightState,
  mem: AdsbMemory,
  dest: { lat: number; lon: number } | null,
): number | null {
  const takeoff = s.times.rwyDep.actual;
  if (takeoff == null) return null;
  const fix = mem.lastFix;
  let est: number | null = null;
  if (
    fix &&
    dest &&
    !fix.onGround &&
    (fix.gsKt ?? 0) >= CONFIG.track.estimateMinGsKt &&
    fix.trackDeg != null &&
    angleDiff(fix.trackDeg, bearingDeg(fix, dest)) < QUIET.headingDeg
  ) {
    est = landingFromFix(fix, dest);
  }
  if (est == null) est = bestLanding(s.times);
  if (est == null) {
    const dep = scheduledTime(s.times.gateDep);
    const arr = scheduledTime(s.times.gateArr);
    if (dep != null && arr != null && arr > dep) est = takeoff + (arr - dep);
  }
  if (est == null) return null;
  return Math.max(est, takeoff + QUIET.minAfterTakeoff);
}

/** Should the flight get an estimated landing now? Pure. */
export function quietLanding(i: QuietInput): QuietDecision {
  const { state: s } = i;
  if (s.times.rwyDep.actual == null) return { kind: "none" };
  if (s.times.rwyArr.actual != null || s.times.gateArr.actual != null) return { kind: "none" };
  if (["landed", "arrived", "diverted", "cancelled"].includes(s.status)) return { kind: "none" };
  if (i.memory.landedAt != null) return { kind: "none" };
  if (!i.adsbOver || !i.statusDone) return { kind: "none" };
  const at = quietLandingEstimate(s, i.memory, i.dest);
  if (at == null) return { kind: "none" };
  return at > i.now ? { kind: "wait", at } : { kind: "write", at };
}
