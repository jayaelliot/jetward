import { airlineName } from "./airlines.ts";
import type { FriendAlertLevel } from "./alerts.ts";
import { CONFIG } from "./config.ts";
import {
  countdown,
  flightPhase,
  flightProgress,
  formatDuration,
  isAirborne,
  isFinished,
  type Phase,
} from "./phase.ts";
import { arrivalDelay, bestLanding, bestTime, departureDelay, scheduledTime } from "./time.ts";
import type { FlightStatus, FlightTimes, TimeTriple } from "./types.ts";
import type { FlightView } from "./view.ts";

/*
 * The one payload filter for what other people see of your flight: the
 * share page and, later, friends' flights. It names the allowed fields and copies each by hand, so
 * a field added to FlightView never reaches another person by accident. Never in here: PNR, seat,
 * cabin, trip reason, notes, registration, raw provider data, `user_flight` fields, the tail watch,
 * the recorded path, the inbound aircraft. test/public-flight.test.ts pins the key list.
 *
 * Data we don't have is left out of the object, never a placeholder. Phase, delay and progress are
 * not stored: `publicStatus` works them out from these fields and the clock.
 */

/** One event's times. `scheduled` already falls back to the first-seen time (scheduledTime). */
export interface PublicTimes {
  scheduled?: number;
  estimated?: number;
  actual?: number;
}

export interface PublicAirport {
  iata: string;
  /** From the reference data, when the caller has it. */
  city?: string;
  tz: string;
}

export interface PublicFlight {
  /** First name only, never an email. */
  firstName: string;
  /** Operating designator, "KL 1521". */
  flightNumber: string;
  /** Airline name, when we know it. */
  airline?: string;
  /** Our derived status; the phase is worked out from it and the times (`publicStatus`). */
  status: FlightStatus;
  origin: PublicAirport;
  dest: PublicAirport;
  times: {
    gateDep: PublicTimes;
    gateArr: PublicTimes;
    rwyDep: PublicTimes;
    rwyArr: PublicTimes;
  };
  depTerminal?: string;
  depGate?: string;
  arrTerminal?: string;
  arrGate?: string;
  arrBelt?: string;
  /** Aircraft type name, e.g. "Boeing 737-800". */
  aircraftType?: string;
  /** Where a diverted flight went, when known. */
  divertedTo?: string;
  /** The landing time is our own estimate: the flight went quiet. */
  landingEstimated?: boolean;
}

export interface PublicFlightOptions {
  /** City for an IATA code (the Worker has no airport table of its own). */
  cityOf?: (iata: string) => string | null | undefined;
}

function times(t: TimeTriple): PublicTimes {
  const scheduled = scheduledTime(t);
  return {
    ...(scheduled != null ? { scheduled } : {}),
    ...(t.estimated != null ? { estimated: t.estimated } : {}),
    ...(t.actual != null ? { actual: t.actual } : {}),
  };
}

/** The public view of a flight: allowed fields only. */
export function publicFlight(
  view: FlightView,
  firstName: string,
  opts: PublicFlightOptions = {},
): PublicFlight {
  const s = view.state;
  const airport = (a: { iata: string; tz: string }): PublicAirport => {
    const city = opts.cityOf?.(a.iata);
    return { iata: a.iata, ...(city ? { city } : {}), tz: a.tz };
  };
  const set = <K extends string>(key: K, v: string | null | undefined) =>
    v ? ({ [key]: v } as Record<K, string>) : {};
  const airline = airlineName(view.carrier);
  return {
    firstName,
    flightNumber: view.label,
    ...(airline ? { airline } : {}),
    status: s.status,
    origin: airport(view.origin),
    dest: airport(view.dest),
    times: {
      gateDep: times(s.times.gateDep),
      gateArr: times(s.times.gateArr),
      rwyDep: times(s.times.rwyDep),
      rwyArr: times(s.times.rwyArr),
    },
    ...set("depTerminal", s.depTerminal),
    ...set("depGate", s.depGate),
    ...set("arrTerminal", s.arrTerminal),
    ...set("arrGate", s.arrGate),
    ...set("arrBelt", s.arrBelt),
    ...set("aircraftType", s.aircraftType),
    ...set("divertedTo", view.divertedTo),
    ...(view.landingEstimated ? { landingEstimated: true as const } : {}),
  };
}

/* ---- What the other person sees, worked out from the public fields ---------------------------- */

export interface PublicStatus {
  phase: Phase;
  /** Phase word: "On time", "Delayed", "In the air", "Landed", "Cancelled", "Diverted to BCN"... */
  word: string;
  tone: "ok" | "warn" | "bad" | "neutral";
  /** "25 min late" at 5 min or more, else null. */
  delayText: string | null;
  /** Seconds late (positive) or early (negative), against the schedule; null when unknown. */
  delaySec: number | null;
  /** Share flown, 0–1: under way or landed. Null before take-off and when cancelled. */
  progress: number | null;
  /** To departure, or (airborne) to landing. Null more than 24 h out, once due, or when over. */
  countdown: { to: "departure" | "landing"; seconds: number } | null;
  /** When it landed (epoch s), for "Landed 14:41". */
  landedAt: number | null;
  /** Nothing more will change worth polling for: stop refreshing. */
  final: boolean;
}

const LATE_S = CONFIG.alerts.timeChange;
const DAY = 86_400;

const asTimes = (p: PublicFlight): FlightTimes => p.times;

export function publicPhase(p: PublicFlight, now: number) {
  return flightPhase(
    {
      status: p.status,
      times: asTimes(p),
      originTz: p.origin.tz,
      ...(p.landingEstimated ? { landingEstimated: true } : {}),
    },
    now,
  );
}

export function publicStatus(p: PublicFlight, now: number): PublicStatus {
  const ph = publicPhase(p, now);
  const t = asTimes(p);
  const phase = ph.phase;
  const over = phase === "cancelled" || phase === "diverted";
  const underway = t.gateDep.actual != null || t.rwyDep.actual != null || isAirborne(phase);
  // Against the arrival once the flight is under way or over, else against departure.
  const delaySec =
    underway || isFinished(phase) ? (arrivalDelay(t) ?? departureDelay(t)) : departureDelay(t);
  const late = delaySec != null && delaySec >= LATE_S;
  const delayText = late && !over ? `${formatDuration(delaySec)} late` : null;
  const heard = [t.gateDep, t.rwyDep, t.rwyArr, t.gateArr].some(
    (x) => x.estimated != null || x.actual != null,
  );

  let word: string;
  let tone: PublicStatus["tone"];
  if (phase === "cancelled") [word, tone] = ["Cancelled", "bad"];
  else if (phase === "diverted") {
    [word, tone] = [p.divertedTo ? `Diverted to ${p.divertedTo}` : "Diverted", "bad"];
  } else if (isFinished(phase)) [word, tone] = ["Landed", "ok"];
  else if (isAirborne(phase)) [word, tone] = ["In the air", "ok"];
  else if (phase === "departure_due" && ph.target != null && now - ph.target > 3 * 60 && !late) {
    [word, tone] = ["Departure due", "warn"];
  } else if (late) [word, tone] = ["Delayed", "warn"];
  else if (heard) [word, tone] = ["On time", "ok"];
  else [word, tone] = ["No status yet", "neutral"];

  const land = t.rwyArr.actual ?? t.gateArr.actual ?? bestLanding(t);
  const landedAt = isFinished(phase) && !over ? land : null;

  let progress: number | null = null;
  if (!over) {
    if (isAirborne(phase)) progress = flightProgress(t, now);
    else if (isFinished(phase)) progress = 1;
  }

  let cd: PublicStatus["countdown"] = null;
  if (phase === "future" || phase === "soon") {
    const dep = bestTime(t.gateDep);
    if (dep != null && dep > now && dep - now <= DAY) {
      const c = countdown(dep, now);
      if (c.kind === "in") cd = { to: "departure", seconds: c.seconds };
    }
  } else if (isAirborne(phase)) {
    const lnd = bestLanding(t);
    if (lnd != null && lnd > now) cd = { to: "landing", seconds: lnd - now };
  }

  const final = over || (phase === "arrived" && ph.longAgo === true);
  return { phase, word, tone, delayText, delaySec, progress, countdown: cd, landedAt, final };
}

/**
 * When a share link ends (epoch s): 24 h after landing, or after the last status change for a
 * cancelled or diverted flight. Null while the flight is still to land. `changedAt` is
 * when the flight row last changed (its `updated_at`).
 */
export function shareLinkEnd(p: PublicFlight, now: number, changedAt: number): number | null {
  return endPlus(p, now, changedAt, DAY);
}

/** How long a friend's flight stays in your list after it ends. */
export const FRIEND_LIST_HOLD = 6 * 3600;
/** How long you can still open it from a push or the alert log. */
export const FRIEND_OPEN_HOLD = 7 * DAY;

/**
 * When a friend's flight stops being visible (epoch s): `hold` after landing (cancelled or
 * diverted: after the last status change). `FRIEND_LIST_HOLD` for the list, `FRIEND_OPEN_HOLD`
 * when opened by id. Null while the flight is still to land.
 */
export function friendFlightEnd(
  p: PublicFlight,
  now: number,
  changedAt: number,
  hold: number = FRIEND_LIST_HOLD,
): number | null {
  return endPlus(p, now, changedAt, hold);
}

/**
 * One friend's flight as `GET /api/friend-flights` sends it. `flight` is the only
 * place flight data goes through `publicFlight`; the rest is who it belongs to and the receiver's
 * own alert setting. `changedAt` (the flight row's last change, epoch s) lets the device end a
 * cancelled or diverted flight's "6 h" window on its own clock. Phase is derived on the device
 * (`publicStatus`), never stored.
 */
export interface FriendFlight {
  friendId: string;
  /** First name. */
  friendName: string;
  /** The shared flight row id (the route is `/f/<flightId>`). */
  flightId: string;
  flight: PublicFlight;
  changedAt: number;
  /** When the flight data was last fetched from the provider (epoch s), if ever. */
  checkedAt: number | null;
  /** My level for this flight, or null for the friend's default. */
  myLevel: FriendAlertLevel | null;
  /** The level I set for this friend (what null means). */
  friendDefaultLevel: FriendAlertLevel;
}

/** Epoch s when a flight's "after it's over" window ends; null while it is still to land. */
function endPlus(p: PublicFlight, now: number, changedAt: number, after: number): number | null {
  const ph = publicPhase(p, now);
  if (ph.phase === "cancelled" || ph.phase === "diverted") return changedAt + after;
  if (!isFinished(ph.phase)) return null;
  const landed = p.times.rwyArr.actual ?? ph.since ?? changedAt;
  return landed + after;
}
