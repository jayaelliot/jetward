import { CONFIG } from "./config.ts";
import { bestLanding, bestTakeoff, bestTime, calendarDaysBetween } from "./time.ts";
import type { FlightStatus, FlightTimes } from "./types.ts";

/** Flight phase ladder, checked top-down against "now". */
export type Phase =
  | "future"
  | "soon"
  | "departure_due"
  | "left_gate"
  | "takeoff_due"
  | "took_off_just_now"
  | "took_off_minutes_ago"
  | "in_air"
  | "landing"
  | "landing_due"
  | "landed"
  | "gate_arrival_due"
  | "arrived"
  | "cancelled"
  | "diverted"
  | "unknown";

export interface PhaseResult {
  phase: Phase;
  /** Instant the phase started from (e.g. actual takeoff), if known. */
  since?: number;
  /** Instant the phase counts towards (e.g. best landing), if known. */
  target?: number;
  /** Arrived more than an hour ago. */
  longAgo?: boolean;
  /** No actual time backs this phase; it is assumed from the timetable. */
  inferred?: boolean;
  /** Calendar days to departure at the origin airport (only for "future", when `originTz` given). */
  daysAway?: number;
}

export interface PhaseInput {
  status: FlightStatus;
  times: FlightTimes;
  originTz?: string;
  /** The runway landing time is our own estimate: the landed phases carry `inferred`. */
  landingEstimated?: boolean;
}

const P = CONFIG.phase;

function airborne(
  times: FlightTimes,
  now: number,
  takeoffAt: number,
  inferred: boolean,
): PhaseResult {
  const landing = bestLanding(times);
  const extra = inferred ? { inferred: true } : {};
  // No landing actual reaches here (flightPhase returns earlier when one exists), so an old
  // estimate means the report never came: assume arrived, whether the takeoff was
  // inferred or an actual one.
  if (landing != null && now > landing) {
    if (now - landing >= P.inferArrivedAfter) {
      return {
        phase: "arrived",
        since: bestTime(times.gateArr) ?? landing,
        longAgo: true,
        inferred: true,
      };
    }
    return { phase: "landing_due", target: landing, ...extra };
  }
  // With no landing time at all, an actual takeoff ends the airborne state after a day.
  if (landing == null && !inferred && now - takeoffAt >= P.inferArrivedNoLandingAfter) {
    return {
      phase: "arrived",
      since: takeoffAt + P.inferArrivedNoLandingAfter,
      longAgo: true,
      inferred: true,
    };
  }
  if (landing != null && landing - now <= P.landingWindow) {
    return { phase: "landing", target: landing, ...extra };
  }
  const elapsed = now - takeoffAt;
  if (!inferred && elapsed < P.tookOffJustNow)
    return { phase: "took_off_just_now", since: takeoffAt };
  if (!inferred && elapsed < P.tookOffMinutesAgo) {
    return { phase: "took_off_minutes_ago", since: takeoffAt };
  }
  return {
    phase: "in_air",
    since: takeoffAt,
    ...(landing != null ? { target: landing } : {}),
    ...extra,
  };
}

/** Phase of a flight at `now` (epoch seconds). Pure. */
export function flightPhase(input: PhaseInput, now: number): PhaseResult {
  const { status, times } = input;
  if (status === "cancelled") return { phase: "cancelled" };
  if (status === "diverted") return { phase: "diverted" };

  const gateArrAct = times.gateArr.actual;
  if (gateArrAct != null) {
    return { phase: "arrived", since: gateArrAct, longAgo: now - gateArrAct >= P.arrivedLongAgo };
  }
  const landAct = times.rwyArr.actual;
  if (landAct != null || status === "arrived" || status === "landed") {
    const since = landAct ?? bestLanding(times) ?? undefined;
    const guess = input.landingEstimated === true && landAct != null ? { inferred: true } : {};
    if (status === "arrived") {
      return {
        phase: "arrived",
        ...(since != null ? { since } : {}),
        longAgo: since != null && now - since >= P.arrivedLongAgo,
        ...guess,
      };
    }
    const ga = bestTime(times.gateArr);
    if (ga != null && now > ga) return { phase: "gate_arrival_due", target: ga, ...guess };
    return { phase: "landed", ...(since != null ? { since } : {}), ...guess };
  }

  const takeoffAct = times.rwyDep.actual;
  if (takeoffAct != null) return airborne(times, now, takeoffAct, false);
  if (status === "departed") return airborne(times, now, bestTakeoff(times) ?? now, true);

  const takeoff = bestTakeoff(times);
  const inferAirborne = takeoff != null && now - takeoff >= P.inferAirborneAfter;

  if (times.gateDep.actual != null) {
    if (inferAirborne) return airborne(times, now, takeoff, true);
    const rd = bestTime(times.rwyDep);
    if (rd != null && now > rd) return { phase: "takeoff_due", target: rd };
    return { phase: "left_gate", since: times.gateDep.actual };
  }

  const gd = bestTime(times.gateDep);
  if (gd == null) return { phase: "unknown" };
  if (now > gd) {
    if (inferAirborne) return airborne(times, now, takeoff, true);
    return { phase: "departure_due", target: gd };
  }
  if (gd - now <= P.soonWindow) return { phase: "soon", target: gd };
  return {
    phase: "future",
    target: gd,
    ...(input.originTz ? { daysAway: calendarDaysBetween(now, gd, input.originTz) } : {}),
  };
}

/** True once the flight is over (arrived, landed, cancelled or diverted). */
export function isFinished(p: Phase): boolean {
  return (
    p === "arrived" ||
    p === "landed" ||
    p === "gate_arrival_due" ||
    p === "cancelled" ||
    p === "diverted"
  );
}

/** True while the aircraft is between takeoff and landing. */
export function isAirborne(p: Phase): boolean {
  return (
    p === "took_off_just_now" ||
    p === "took_off_minutes_ago" ||
    p === "in_air" ||
    p === "landing" ||
    p === "landing_due"
  );
}

export type CountdownKind = "in" | "shortly" | "overdue" | "ago";

/**
 * Countdown to `target`: "in X", then "shortly" for up to 3 min past, then "X overdue".
 * Once the event has an actual time, it reads "X ago" (`happened`).
 */
export function countdown(
  target: number,
  now: number,
  happened = false,
): { kind: CountdownKind; seconds: number } {
  if (happened) return { kind: "ago", seconds: Math.max(0, now - target) };
  const d = target - now;
  if (d > 0) return { kind: "in", seconds: d };
  if (-d <= CONFIG.countdown.shortly) return { kind: "shortly", seconds: -d };
  return { kind: "overdue", seconds: -d };
}

/** Boarding-type items are hidden 3 h after the event. */
export function boardingItemVisible(eventAt: number, now: number): boolean {
  return now - eventAt < CONFIG.countdown.boardingHideAfter;
}

/** Compact duration: "45 min", "3 h 05 min", "2 days". Whole minutes, rounded down. */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const min = Math.floor(s / 60);
  if (min < 1) return "<1 min";
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} h ${String(min % 60).padStart(2, "0")} min`;
  return `${Math.floor(h / 24)} days`;
}

/** Share of the flight flown: (now − takeoff) ÷ (best landing − takeoff), within [0, 1]. */
export function flightProgress(times: FlightTimes, now: number): number | null {
  const takeoff = times.rwyDep.actual ?? bestTakeoff(times);
  const landing = bestLanding(times);
  if (takeoff == null || landing == null || landing <= takeoff) return null;
  if (times.rwyArr.actual != null || times.gateArr.actual != null) return 1;
  return Math.min(1, Math.max(0, (now - takeoff) / (landing - takeoff)));
}
