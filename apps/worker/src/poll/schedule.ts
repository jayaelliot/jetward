import {
  beforeArrivalDueAt,
  bestLanding,
  bestTakeoff,
  bestTime,
  CONFIG,
  detectChanges,
  type FlightState,
  type NotifiedState,
} from "@jetward/core";

/**
 * Polling schedule and the lean steps. Pure functions of the flight's
 * current best times, so a delay moves the remaining polls with it.
 *
 * Normal, per flight: add lookup (outside this), T-24h, T-6h, T-3h, every 20 min in the last 2 h,
 * and 2 polls around arrival (A+5, A+30) = 11 scheduled calls ≈ 22 units, plus the 2 inbound
 * lookups (T-24h, T-6h) and the add lookup ≈ 28 units per flight.
 * There are no airborne status polls: ADS-B covers the flight (that's first drop step).
 */
export type BudgetMode = "normal" | "lean" | "emergency";

const MIN = 60;
const H = 3600;
/** A poll counts for a stage if it happened at most this long before the stage time. */
const STAGE_SLACK = 5 * MIN;

export interface ScheduleCtx {
  mode: BudgetMode;
  /** ADS-B fallback active: "landed" comes from the arrival poll, so keep both arrival polls. */
  adsbFallback: boolean;
}

/** Values written when a flight is first added or scheduled by the importer. */
export function initialSchedule(input: {
  state: FlightState;
  origin: { iata: string; tz: string };
  dest: { iata: string; tz: string };
  now: number;
  lastPolledAt: number | null;
  inboundCheckedAt: number | null;
  previous: NotifiedState | null;
  ctx: ScheduleCtx;
  adsbNotBefore: number | null;
}): { notified: NotifiedState; nextPollAt: number | null; nextAdsbAt: number | null } {
  const { state, origin, dest, now, lastPolledAt, inboundCheckedAt, previous, ctx, adsbNotBefore } =
    input;
  const notified =
    previous ??
    detectChanges(null, state, {
      now,
      originIata: origin.iata,
      destIata: dest.iata,
      originTz: origin.tz,
      destTz: dest.tz,
    }).next;
  return {
    notified,
    nextPollAt: earliest(
      nextStatusPoll(state, lastPolledAt, now + 1, ctx),
      nextInboundLookup(state, inboundCheckedAt, now + 1),
      nextTimedAlert(state, notified.beforeArrivalSent, now + 1),
    ),
    nextAdsbAt: nextAdsbCheck(state, null, now, adsbNotBefore),
  };
}

/** Runway to gate, assumed when the arrival polls are timed from a landing instead of a gate time. */
const TAXI_IN = 5 * MIN;

/**
 * Stage times (epoch s) for the provider status poll, ascending.
 *
 * The two arrival polls follow what ADS-B knows: once a landing is
 * recorded they count from it (an early flight gets its gate and belt early), and while the plane
 * is airborne with a live estimate (`adsbLanding`) they never run before it (a late flight doesn't
 * spend its arrival polls in the air).
 *
 * `takeoff + 45 min` with no takeoff seen: one poll to learn where the flight is, at
 * the moment the fast ADS-B window closes. It re-times everything after a delay that the T-20 poll
 * could not know about. Not in lean or emergency mode.
 */
export function statusStages(
  s: FlightState,
  ctx: ScheduleCtx,
  adsbLanding: number | null = null,
): number[] {
  if (s.status === "cancelled" || s.status === "diverted" || s.status === "arrived") return [];
  const dep = bestTime(s.times.gateDep);
  if (dep == null) return [];
  const tookOff = s.times.rwyDep.actual != null || s.status === "departed";
  const landed = s.times.rwyArr.actual != null || s.status === "landed";
  let arr = bestTime(s.times.gateArr) ?? bestLanding(s.times);
  if (s.times.gateArr.actual == null) {
    const landedAt = s.times.rwyArr.actual ?? null;
    if (landedAt != null) arr = landedAt + TAXI_IN;
    else if (tookOff && adsbLanding != null && arr != null) {
      arr = Math.max(arr, adsbLanding + TAXI_IN);
    }
  }

  const before: number[] = [24 * H, 6 * H, 3 * H];
  // Last 2 h: every 20 min; lean stretches the 2nd hour to 40 min but never cuts the last hour.
  const lastTwo = ctx.mode === "normal" ? [120, 100, 80, 60, 40, 20] : [120, 80, 60, 40, 20];
  const depStages = [...before.map((b) => dep - b), ...lastTwo.map((m) => dep - m * MIN)];

  const arrStages: number[] = [];
  if (arr != null) {
    arrStages.push(arr + 5 * MIN);
    if (ctx.mode === "normal" || ctx.adsbFallback) arrStages.push(arr + 30 * MIN);
  }

  const takeoff = bestTakeoff(s.times);
  const lateStage =
    !tookOff && !landed && takeoff != null && (ctx.mode === "normal" || ctx.adsbFallback)
      ? [takeoff + ADSB.depUntil]
      : [];

  let stages = [...(tookOff ? [] : depStages), ...lateStage, ...arrStages];
  if (landed) stages = arrStages; // still fetch belt / gate arrival / final times
  if (ctx.mode === "emergency") {
    // 100%: only flights departing within 3 h are polled; no arrival polls (ADS-B covers landed).
    stages = tookOff ? [] : depStages.filter((t) => t >= dep - 3 * H);
  }
  return [...new Set(stages)].sort((a, b) => a - b);
}

/**
 * The one last status poll: the flight took off, nobody has seen it land
 * (no runway or gate actual, status not landed/arrived/diverted/cancelled), and the ADS-B window
 * is over, so without this the flight would drop out of the due set with its provider status
 * stale. Placed after every other stage and the end of the ADS-B window, so the arrival polls and
 * a live ADS-B estimate always come first. Like any stage it is spent once a poll happens after
 * it (`lastPolledAt` in `nextStatusPoll`), so it cannot repeat and needs no new column. Not in
 * emergency mode (100 % budget). Null with no landing time at all (nothing to anchor it to).
 */
export function lastStatusStage(
  s: FlightState,
  ctx: ScheduleCtx,
  adsbLanding: number | null = null,
): number | null {
  if (ctx.mode === "emergency") return null;
  const stages = statusStages(s, ctx, adsbLanding);
  if (stages.length === 0) return null; // cancelled, diverted, arrived, or no departure time
  const tookOff = s.times.rwyDep.actual != null || s.status === "departed";
  const landed =
    s.times.rwyArr.actual != null || s.times.gateArr.actual != null || s.status === "landed";
  if (!tookOff || landed) return null;
  const landing = bestLanding(s.times);
  const lands = adsbLanding ?? landing;
  if (lands == null) return null;
  const adsbEnd = Math.max(lands, landing ?? lands) + ADSB.arrUntil;
  return Math.max(adsbEnd, ...stages) + STAGE_SLACK + MIN;
}

/**
 * Next time the provider should be asked, or null when the flight needs no more status polls.
 * A missed stage (cron gap, budget block) is done at once.
 */
export function nextStatusPoll(
  s: FlightState,
  lastPolledAt: number | null,
  now: number,
  ctx: ScheduleCtx,
  adsbLanding: number | null = null,
): number | null {
  const last = lastStatusStage(s, ctx, adsbLanding);
  const stages = [...statusStages(s, ctx, adsbLanding), ...(last != null ? [last] : [])];
  const done = lastPolledAt ?? Number.NEGATIVE_INFINITY;
  // A stage is pending if no poll happened since (stage − slack).
  const pending = stages.filter((t) => t - STAGE_SLACK > done);
  // Stages long past (e.g. T-24h for a flight added at T-5h) were covered by later polls or the
  // add lookup; only the most recent missed one is worth doing.
  const past = pending.filter((t) => t <= now);
  const future = pending.filter((t) => t > now);
  if (past.length > 0) return now;
  return future[0] ?? null;
}

/** Inbound-aircraft lookup stages: T-24h and T-6h, never skipped. */
export function nextInboundLookup(
  s: FlightState,
  lastCheckedAt: number | null,
  now: number,
): number | null {
  if (s.status === "cancelled" || s.status === "diverted") return null;
  if (s.times.gateDep.actual != null || s.times.rwyDep.actual != null) return null;
  const dep = bestTime(s.times.gateDep);
  if (dep == null || !s.tail) return null;
  const done = lastCheckedAt ?? Number.NEGATIVE_INFINITY;
  const stages = [dep - 24 * H, dep - 6 * H].filter((t) => t - STAGE_SLACK > done && dep > now);
  const next = stages[0];
  return next == null ? null : Math.max(next, now);
}

/**
 * ADS-B checks. Before takeoff is seen: every 2 min around the takeoff time and
 * around the scheduled landing, and every 5 min in between (a plane that
 * left late is still found, by detect's en-route rule if it is already far from the origin).
 * Once takeoff is seen and until landing: a sample every 5 min while cruising and every 2 min
 * near landing; these samples are the recorded path. "Near landing" is judged by the ADS-B
 * arrival estimate (`adsbLanding`, core adsbArrivalEstimate) when there is a fresh fix; without
 * one, by the schedule, and only from 30 min before it to 10 min after (an overdue
 * plane nobody can see is asked about every 5 min, not every 2). The airborne checks stop 40 min
 * after the later of the estimate and the schedule if no landing is seen.
 * A diverted flight that took off is followed until it is seen landing anywhere, for
 * at most 3 h past its scheduled landing.
 * `notBefore` is the health rules' next allowed request (adsb/health.ts nextRequestAt): a 429
 * back-off delays the next check, and in the ADS-B fallback that is the next probe, so a flight in
 * its window still wakes for it and the first answered probe ends the fallback.
 * Thresholds: here for the takeoff/landing windows, core CONFIG.track for the airborne cadence.
 */
export const ADSB = {
  every: 2 * MIN,
  depFrom: 5 * MIN,
  depUntil: 45 * MIN,
  arrFrom: 25 * MIN,
  arrUntil: 40 * MIN,
  /** Without a fresh fix, the 2-min rhythm ends this long after the scheduled landing. */
  overdueFast: 10 * MIN,
  /** A diverted flight is followed this long past its scheduled landing. */
  divertedUntil: 3 * H,
  cruiseEvery: CONFIG.track.cruiseEvery,
  approachEvery: CONFIG.track.approachEvery,
  approachWithin: CONFIG.track.approachWithin,
  /**
   * "Where is my plane": with a tail known, the aircraft is looked up from this
   * long before take-off at a slow rhythm, until it is parked at our origin or the take-off window
   * starts. About 17 requests per flight at most; no AeroDataBox units.
   */
  inboundFrom: 3 * H,
  inboundEvery: 10 * MIN,
} as const;

export function nextAdsbCheck(
  s: FlightState,
  lastCheckAt: number | null,
  now: number,
  notBefore: number | null,
  adsbLanding: number | null = null,
  /** The aircraft was last seen on the ground at our origin: no need to watch it come in. */
  parkedAtOrigin = false,
): number | null {
  if (s.status === "cancelled" || s.status === "arrived") return null;
  if (!s.tail && !s.aircraftType && s.status === "unknown") return null;
  const takeoff = bestTakeoff(s.times);
  const landing = bestLanding(s.times);
  const tookOff = s.times.rwyDep.actual != null;
  const landed = s.times.rwyArr.actual != null || s.times.gateArr.actual != null;
  if (landed) return null;
  const diverted = s.status === "diverted";
  if (diverted && !tookOff) return null;
  const last = lastCheckAt ?? 0;
  const floor = Math.max(now, notBefore ?? 0);

  if (tookOff) {
    // Airborne: sample the path until landing is seen.
    const lands = diverted ? landing : (adsbLanding ?? landing);
    if (lands == null) return null;
    const until =
      Math.max(lands, landing ?? lands) + (diverted ? ADSB.divertedUntil : ADSB.arrUntil);
    const near =
      !diverted && adsbLanding != null
        ? adsbLanding - now <= ADSB.approachWithin
        : now >= lands - ADSB.approachWithin && now <= lands + ADSB.overdueFast;
    const at = Math.max(floor, last + (near ? ADSB.approachEvery : ADSB.cruiseEvery));
    return at <= until ? at : null;
  }

  const earliest = Math.max(floor, last + ADSB.every);
  // Before the take-off window: watch the aircraft that will fly us (idea A), tail only (the
  // callsign is ours, and nobody flies it before we do).
  if (takeoff != null && s.tail && !parkedAtOrigin && s.status !== "diverted") {
    const from = takeoff - ADSB.inboundFrom;
    const until = takeoff - ADSB.depFrom;
    const at = Math.max(floor, last + ADSB.inboundEvery, from);
    if (at < until) return at;
  }
  const windows: [number, number][] = [];
  if (takeoff != null) windows.push([takeoff - ADSB.depFrom, takeoff + ADSB.depUntil]);
  if (landing != null) windows.push([landing - ADSB.arrFrom, landing + ADSB.arrUntil]);
  let best: number | null = null;
  for (const [from, until] of windows) {
    if (until < earliest) continue;
    const t = Math.max(from, earliest);
    if (best == null || t < best) best = t;
  }
  // Between the two windows: the slow rhythm, so a late takeoff is still seen.
  if (takeoff != null && landing != null) {
    const midFrom = takeoff + ADSB.depUntil;
    const midUntil = landing - ADSB.arrFrom;
    const slow = Math.max(floor, last + ADSB.cruiseEvery, midFrom);
    if (earliest > midFrom && slow < midUntil && (best == null || slow < best)) return slow;
  }
  return best;
}

/**
 * "1 h before arrival" is computed, no provider call: wake the flight for it, under the
 * same conditions detectChanges sends it (core beforeArrivalDueAt: flights of 90 min or more,
 * after takeoff), so a short flight isn't woken every tick until it lands. `adsbLanding` is the
 * ADS-B arrival estimate when there is a fresh fix; it replaces the schedule.
 */
export function nextTimedAlert(
  s: FlightState,
  alreadySent: boolean,
  now: number,
  adsbLanding: number | null = null,
): number | null {
  if (alreadySent) return null;
  const due = beforeArrivalDueAt(s, adsbLanding);
  const arr = adsbLanding ?? bestTime(s.times.gateArr) ?? bestLanding(s.times);
  if (due == null || arr == null || arr <= now) return null;
  return Math.max(due, now);
}

/**
 * The after-landing OpenSky fetch: once, 15 min after landing (OpenSky closes the flight
 * first), one retry 30 min after a failure or 3 h after an empty answer
 * (the track may simply not be published yet), then never again. Not at all without the OpenSky
 * secrets, an ICAO hex (from adsb.lol) or an actual takeoff and landing, nor a day after landing.
 */
export const TRACK_FETCH = {
  after: 15 * MIN,
  retryAfter: 30 * MIN,
  /** After an empty answer the second try waits this long from the landing. */
  emptyRetryAfter: 3 * H,
  maxTries: 2,
  giveUpAfter: 24 * H,
} as const;

export interface TrackFetchState {
  openskyTries: number;
  openskyStatus: string | null;
  openskyAt: number | null;
}

export function nextTrackFetch(
  s: FlightState,
  icao24: string | null,
  t: TrackFetchState,
  now: number,
  enabled: boolean,
): number | null {
  if (!enabled || !icao24) return null;
  const takeoff = s.times.rwyDep.actual ?? null;
  const landed = s.times.rwyArr.actual ?? s.times.gateArr.actual ?? null;
  if (takeoff == null || landed == null || landed <= takeoff) return null;
  if (now - landed > TRACK_FETCH.giveUpAfter) return null;
  if (t.openskyTries >= TRACK_FETCH.maxTries) return null;
  const st = t.openskyStatus;
  if (st != null && st !== "empty" && !st.startsWith("failed")) return null;
  const at =
    t.openskyTries === 0
      ? landed + TRACK_FETCH.after
      : st === "empty"
        ? landed + TRACK_FETCH.emptyRetryAfter
        : (t.openskyAt ?? now) + TRACK_FETCH.retryAfter;
  return Math.max(at, now);
}

/**
 * The after-landing adsb.lol trace fetch, before OpenSky: the first try 20 min after
 * landing; after a 404 or a file with no points in the flight's window, again 90 min after
 * landing; after a network, 5xx or 429 error, 60 min after the try (or after `Retry-After`, if
 * later). At most 3 tries, none later than 20 h after landing (the file holds about a day). The
 * state lives in `adsb_json` (AdsbMemory trace*). Without an ICAO hex, an actual takeoff and a
 * landing (a real one or our estimate) there is no trace fetch.
 */
export const TRACE_FETCH = {
  after: 20 * MIN,
  emptyRetryAfter: 90 * MIN,
  errorRetryAfter: 60 * MIN,
  maxTries: 3,
  giveUpAfter: 20 * H,
} as const;

export interface TraceFetchState {
  traceTries?: number | undefined;
  traceAt?: number | undefined;
  traceStatus?: string | undefined;
  traceNextAt?: number | undefined;
}

/**
 * When the try number `tries` (1-based count of tries made so far), made at `at`, ended without a
 * path: the time of the next try, or null when out of tries or past the 20 h cut-off.
 * `retryAfterSec` is a 429's `Retry-After`. Pure.
 */
export function traceRetry(
  landed: number,
  tries: number,
  at: number,
  outcome: "empty" | "failed",
  retryAfterSec: number | null = null,
): number | null {
  if (tries >= TRACE_FETCH.maxTries) return null;
  const next =
    outcome === "empty"
      ? tries === 1
        ? Math.max(landed + TRACE_FETCH.emptyRetryAfter, at + MIN)
        : at + TRACE_FETCH.errorRetryAfter
      : Math.max(at + TRACE_FETCH.errorRetryAfter, retryAfterSec != null ? at + retryAfterSec : 0);
  return next > landed + TRACE_FETCH.giveUpAfter ? null : next;
}

/** The moment the trace fetch is due, or null when it is finished, impossible or given up. */
export function nextTraceFetch(
  s: FlightState,
  icao24: string | null,
  t: TraceFetchState,
  now: number,
): number | null {
  if (!icao24) return null;
  const takeoff = s.times.rwyDep.actual ?? null;
  const landed = s.times.rwyArr.actual ?? s.times.gateArr.actual ?? null;
  if (takeoff == null || landed == null || landed <= takeoff) return null;
  const tries = t.traceTries ?? 0;
  if (tries >= TRACE_FETCH.maxTries || t.traceStatus === "merged") return null;
  const at =
    tries === 0
      ? landed + TRACE_FETCH.after
      : (t.traceNextAt ??
        traceRetry(
          landed,
          tries,
          t.traceAt ?? now,
          t.traceStatus === "empty" ? "empty" : "failed",
        ));
  if (at == null || at > landed + TRACE_FETCH.giveUpAfter) return null;
  return Math.max(at, now);
}

/**
 * The trace fetch is over (merged, or given up) or never will happen, so the OpenSky fetch may
 * go ahead and fill what gaps remain. False while a try is still to come.
 */
export function traceDone(
  s: FlightState,
  icao24: string | null,
  t: TraceFetchState,
  now: number,
): boolean {
  return nextTraceFetch(s, icao24, t, now) == null;
}

/** Earliest of the given wake-up times. */
export function earliest(...ts: (number | null)[]): number | null {
  let out: number | null = null;
  for (const t of ts) if (t != null && (out == null || t < out)) out = t;
  return out;
}
