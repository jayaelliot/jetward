import { bestTime, CHECK_NOW, type FlightView } from "@jetward/core";

/*
 * When "Check now" may run, from the flight and the clock. The same limits as the server
 * (CHECK_NOW in core); the server stays the judge. Pure, so
 * test/check-now.test.ts covers the freshness-line messages.
 */

export type CheckNowState =
  /** Manual flights, no times, or the flight is over: the line shows only "Last checked". */
  | { kind: "hidden" }
  /** More than 6 h before departure. */
  | { kind: "too_early" }
  /** Checked less than 15 min ago: available again at `until`. */
  | { kind: "too_soon"; until: number }
  | { kind: "offline" }
  | { kind: "ready" };

export function checkNowState(
  f: FlightView,
  now: number,
  online: boolean,
  retryAt: number | null,
): CheckNowState {
  if (f.manual) return { kind: "hidden" };
  const dep = bestTime(f.state.times.gateDep);
  const arr = bestTime(f.state.times.gateArr);
  if (dep == null) return { kind: "hidden" };
  if (dep - now > CHECK_NOW.window) return { kind: "too_early" };
  if ((arr ?? dep) + 3600 <= now) return { kind: "hidden" };
  const lastTouch = Math.max(f.checkNowAt ?? 0, f.lastCheckedAt ?? 0);
  const until = Math.max(retryAt ?? 0, lastTouch + CHECK_NOW.minGap);
  if (now < until) return { kind: "too_soon", until };
  if (!online) return { kind: "offline" };
  return { kind: "ready" };
}
