import type { FlightView } from "@jetward/core";
import { phaseOf } from "../lib/describe.ts";

/** A flight leaving within this long gets the pill on the home map. */
const NEXT_FLIGHT_WINDOW_S = 24 * 3600;

export interface NextFlight {
  id: string;
  /** "KL 1521" */
  label: string;
  /** "leaves in 10 hours", "leaves in 45 min", "leaves in 1 min" */
  text: string;
}

/** "10 hours", "1 hour", "45 min": whole hours from one hour up, rounded down like the row's rail. */
export function timeLeft(seconds: number): string {
  const min = Math.max(1, Math.ceil(seconds / 60));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return `${h} ${h === 1 ? "hour" : "hours"}`;
}

/**
 * The user's own next flight if it leaves within 24 hours (by its best departure time), else
 * null. Followed flights, cancelled flights and flights whose departure time has passed never
 * show: the row's own state says those.
 */
export function nextFlight(flights: readonly FlightView[], now: number): NextFlight | null {
  let best: { f: FlightView; at: number } | null = null;
  for (const f of flights) {
    if (f.role !== "traveller") continue;
    const p = phaseOf(f, now);
    if (p.phase !== "future" && p.phase !== "soon") continue;
    const at = p.target;
    if (at == null || at <= now || at - now > NEXT_FLIGHT_WINDOW_S) continue;
    if (!best || at < best.at) best = { f, at };
  }
  if (!best) return null;
  return { id: best.f.id, label: best.f.label, text: `leaves in ${timeLeft(best.at - now)}` };
}
