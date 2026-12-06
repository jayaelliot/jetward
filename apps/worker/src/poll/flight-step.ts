import {
  type AlertContext,
  bestTime,
  detectChanges,
  distanceKm,
  type FlightState,
  type NotifiedState,
  scheduledTime,
} from "@jetward/core";
import { type AdsbResult, fetchAdsb } from "../adsb/adsblol.ts";
import { type AdsbHealth, mayRequest, nextRequestAt, record } from "../adsb/health.ts";
import { dispatchChanges } from "../alerts/dispatch.ts";
import type { Env } from "../env.ts";
import {
  type AdsbMemory,
  adsbOf,
  type FlightRow,
  inboundOf,
  providerUpdate,
  stateOf,
} from "../flights/service.ts";
import type { Db } from "../lib/db.ts";
import { parseJson } from "../lib/util.ts";
import { userAgent } from "../provider/user-agent.ts";
import { fetchOpenSkyTrack, type OpenSkyResult, openskyCreds } from "../track/opensky.ts";
import { fetchTrace, mergeTraceTrack, parseTrace, type TraceResult } from "../track/trace.ts";
import {
  mergeTrack,
  type TrackCols,
  type TrackState,
  trackStateOf,
  trackUpsert,
} from "../track/track.ts";
import { adsbUpdate, landingEstimate, PARKED_KM } from "./adsb-update.ts";
import { type Budget, type CallPurpose, mayCall } from "./budget.ts";
import { POLL_RETRY, TICK, type TickDeps, type TickReport } from "./config.ts";
import { type OpenSkyHealth, openskyAfter, openskyPaused } from "./opensky-health.ts";
import { quietLanding } from "./quiet-landing.ts";
import { pickInbound, pickLeg, type RowUpdate, recordWith } from "./record.ts";
import {
  ADSB,
  earliest,
  nextAdsbCheck,
  nextInboundLookup,
  nextStatusPoll,
  nextTimedAlert,
  nextTraceFetch,
  nextTrackFetch,
  type ScheduleCtx,
  traceDone,
  traceRetry,
} from "./schedule.ts";

export interface Run {
  budget: Budget;
  ctx: ScheduleCtx;
  killed: boolean;
  report: TickReport;
  health: AdsbHealth;
  opensky: OpenSkyHealth;
  /** No flight was processed before this one in this tick (its alerts are never deferred). */
  first: boolean;
  /** `TICK.flightHold` is still held for this flight. */
  holding: boolean;
  /** A step of this flight was due but didn't fit the meter. */
  squeezed: boolean;
}

export async function processFlight(
  env: Env,
  db: Db,
  deps: TickDeps,
  start: FlightRow & TrackCols,
  run: Run,
): Promise<AdsbHealth> {
  const { now } = deps;
  const meter = db.meter;
  let row: FlightRow = start;
  let track: TrackState = trackStateOf(start);
  let health = run.health;
  const s0 = stateOf(row);
  const dep = bestTime(s0.times.gateDep);
  const toDep = dep == null ? null : dep - now;
  let pollFailed = false;

  // (1) Provider status poll: 1 fetch + 1 batch (call log, usage, the flight row). The arrival
  //     polls wait for the ADS-B estimate while the plane is in the air (schedule.ts).
  const statusAt = nextStatusPoll(s0, row.last_polled_at, now, run.ctx, landingEstimate(row, now));
  if (
    statusAt != null &&
    statusAt <= now &&
    !run.killed &&
    deps.provider &&
    run.report.providerCalls < TICK.maxProviderCalls
  ) {
    const purpose: CallPurpose =
      toDep != null && toDep <= 3600
        ? "last_hour"
        : toDep != null && toDep > 20 * 3600
          ? "t24"
          : "status";
    if (mayCall(run.budget, deps.provider.unitCost.lookup, purpose, toDep)) {
      if (!meter.fits(2)) run.squeezed = true;
      else {
        meter.spend(1);
        run.report.providerCalls++;
        const res = await deps.provider.lookup(
          row.operating_carrier,
          row.flight_number,
          row.dep_date,
        );
        const leg = res.ok ? pickLeg(res.data, row) : null;
        const up = leg
          ? providerUpdate(leg, now, row)
          : markPolled(row, now, res.ok ? "no matching leg" : res.error, !res.ok);
        pollFailed = !res.ok;
        row = await recordWith(db, run.budget, row, "status", res, now, up);
      }
    }
  }

  // (2) Inbound aircraft: T-24h and T-6h, never skipped while units remain.
  //     1 fetch per UTC date of the window + 1 batch.
  const s1 = stateOf(row);
  const inboundAt = nextInboundLookup(s1, row.inbound_checked_at, now);
  if (
    inboundAt != null &&
    inboundAt <= now &&
    !run.killed &&
    deps.provider &&
    row.tail &&
    run.report.providerCalls < TICK.maxProviderCalls &&
    mayCall(run.budget, deps.provider.unitCost.byRegistration, "inbound", toDep)
  ) {
    const d = bestTime(s1.times.gateDep) ?? now;
    const from = d - 18 * 3600;
    const fetches = deps.provider.byRegistrationRequests(from, d);
    if (!meter.fits(fetches + 1)) run.squeezed = true;
    else {
      meter.spend(fetches);
      run.report.providerCalls++;
      const res = await deps.provider.byRegistration(row.tail, from, d);
      const info = res.ok ? pickInbound(res.data, row, d, now) : null;
      row = await recordWith(db, run.budget, row, "inbound", res, now, {
        sql: "UPDATE flight SET inbound_checked_at = ?, inbound_json = COALESCE(?, inbound_json), rev = rev + ?, updated_at = ? WHERE id = ? RETURNING *",
        args: [now, info ? JSON.stringify(info) : null, info ? 1 : 0, now, row.id],
      });
    }
  }

  // (3) ADS-B near departure, while airborne and near arrival: 1 fetch +
  //     1 batch (poll log, flight row, and the new track point when the fix is on our leg).
  if (
    row.next_adsb_at != null &&
    row.next_adsb_at <= now &&
    run.report.adsbCalls < TICK.maxAdsbCalls &&
    mayRequest(health, now) &&
    row.origin_lat != null &&
    row.dest_lat != null &&
    (row.tail || row.callsign)
  ) {
    if (!meter.fits(2)) run.squeezed = true;
    else {
      meter.spend(1);
      run.report.adsbCalls++;
      const res: AdsbResult = await (deps.adsb ?? fetchAdsb)(
        { registration: row.tail, callsign: row.tail ? null : row.callsign },
        { userAgent: userAgent(env), apiKey: env.ADSBLOL_API_KEY },
      );
      health = record(
        health,
        res.ok ? "ok" : res.error === "rate_limited" ? "rate_limited" : "failed",
        now,
      );
      const stmts = [
        db.stmt(
          "INSERT INTO poll_log (at, flight_id, kind, units, http_status, ms, note) VALUES (?, ?, 'adsb', 0, ?, ?, ?)",
          now,
          row.id,
          res.status,
          res.ms,
          res.ok ? `${res.aircraft.length} aircraft` : res.error,
        ),
      ];
      let grown: TrackState | null = null;
      if (res.ok) {
        const up = adsbUpdate(row, res, now, track);
        stmts.push(db.stmt(up.sql, ...up.args));
        if (up.track) {
          grown = up.track;
          stmts.push(trackUpsert(db, row.id, up.track.fixes, up.track.source, now));
        }
      }
      const out = await db.batch(stmts);
      if (res.ok) row = (out[1]?.results[0] as FlightRow | undefined) ?? row;
      if (grown) track = { ...grown, stored: true };
    }
  }

  // (3a) A flight that went quiet gets an estimated landing: took off, nobody saw it land,
  //      the ADS-B window and the last status poll are over. 1 write (UPDATE … RETURNING *); from
  //      then on the flight counts as landed (alerts below, the trace fetch, the stamp).
  let quietWake: number | null = null;
  {
    const sq = stateOf(row);
    const memQ = adsbOf(row);
    const landingQ = landingEstimate(row, now);
    const decision = quietLanding({
      state: sq,
      memory: memQ,
      dest:
        row.dest_lat != null && row.dest_lon != null
          ? { lat: row.dest_lat, lon: row.dest_lon }
          : null,
      now,
      // The window as the schedule sees it, without a 429 back-off pushing it out.
      adsbOver: nextAdsbOf(row, sq, null, landingQ, now) == null,
      statusDone: nextStatusPoll(sq, row.last_polled_at, now, run.ctx, landingQ) == null,
    });
    if (decision.kind === "wait") quietWake = decision.at;
    else if (decision.kind === "write") {
      if (!meter.fits(1)) run.squeezed = true;
      else {
        const next: AdsbMemory = { ...memQ, landedAt: decision.at, landedEstimated: true };
        const up = await db.first<FlightRow>(
          `UPDATE flight SET adsb_json = ?, arr_rwy_act = ?,
             status = CASE WHEN status IN ('scheduled','departed') THEN 'landed' ELSE status END,
             rev = rev + 1, updated_at = ? WHERE id = ? RETURNING *`,
          JSON.stringify(next),
          decision.at,
          now,
          row.id,
        );
        if (up) row = up;
      }
    }
  }

  // (3b) The flown path from adsb.lol's full trace, once after landing: 1 fetch + 1 batch.
  //      Any failure leaves our own samples as they are; the next try is scheduled (schedule.ts).
  if (
    row.next_track_at != null &&
    row.next_track_at <= now &&
    row.icao24 &&
    row.dest_lat != null &&
    row.dest_lon != null &&
    run.report.traceCalls < TICK.maxTraceCalls
  ) {
    const st = stateOf(row);
    const mem0 = adsbOf(row);
    const takeoff = st.times.rwyDep.actual ?? null;
    const landed = st.times.rwyArr.actual ?? st.times.gateArr.actual ?? null;
    const dueAt = nextTraceFetch(st, row.icao24, mem0, now);
    if (takeoff != null && landed != null && dueAt != null && dueAt <= now) {
      if (!meter.fits(2)) run.squeezed = true;
      else {
        run.report.traceCalls++;
        meter.spend(1);
        const res: TraceResult = await (deps.trace ?? fetchTrace)(row.icao24, {
          userAgent: userAgent(env),
          apiKey: env.ADSBLOL_API_KEY,
        });
        const estimated = mem0.landedEstimated === true;
        const sched = [scheduledTime(st.times.gateDep), scheduledTime(st.times.gateArr)];
        const parsed =
          res.ok && res.body != null
            ? parseTrace(res.body, {
                takeoff,
                // Our own estimate is no end for the path: the file shows where it really stopped.
                landing: estimated ? null : landed,
                blockSec: sched[0] != null && sched[1] != null ? sched[1] - sched[0] : null,
                dest: { lat: row.dest_lat, lon: row.dest_lon },
              })
            : null;
        const tries = (mem0.traceTries ?? 0) + 1;
        const merged =
          parsed && parsed.fixes.length > 0
            ? mergeTraceTrack(parsed.fixes, track.fixes, takeoff, parsed.landing?.at ?? landed)
            : null;
        const status = !res.ok ? `failed:${res.error}` : merged ? "merged" : "empty";
        const retryAt =
          merged != null
            ? null
            : traceRetry(
                landed,
                tries,
                now,
                res.ok ? "empty" : "failed",
                res.ok ? null : res.retryAfterSec,
              );
        // A seen landing replaces a missing or estimated one.
        const realLanding =
          parsed?.landing != null && (estimated || st.times.rwyArr.actual == null)
            ? parsed.landing.at
            : null;
        const { landedEstimated: _flag, traceNextAt: _next, ...kept } = mem0;
        const mem1: AdsbMemory = {
          ...kept,
          ...(realLanding != null ? { landedAt: realLanding } : {}),
          ...(realLanding == null && estimated ? { landedEstimated: true } : {}),
          traceTries: tries,
          traceAt: now,
          traceStatus: status,
          ...(retryAt != null ? { traceNextAt: retryAt } : {}),
        };
        const stmts = [
          db.stmt(
            "INSERT INTO poll_log (at, flight_id, kind, units, http_status, ms, note) VALUES (?, ?, 'trace', 0, ?, ?, ?)",
            now,
            row.id,
            res.status,
            res.ms,
            !res.ok
              ? res.error
              : parsed
                ? `trace ${parsed.seen} points, ${parsed.fixes.length} kept`
                : "trace 404",
          ),
        ];
        const fixes = merged ? merged.fixes : track.fixes;
        if (merged) stmts.push(trackUpsert(db, row.id, fixes, "adsb", now));
        // The longer path and a corrected landing reach the app through the sync feed (rev).
        const bump = merged != null || realLanding != null;
        stmts.push(
          db.stmt(
            `UPDATE flight SET adsb_json = ?, ${realLanding != null ? "arr_rwy_act = ?, " : ""}rev = rev + ?,
               updated_at = ? WHERE id = ? RETURNING *`,
            JSON.stringify(mem1),
            ...(realLanding != null ? [realLanding] : []),
            bump ? 1 : 0,
            now,
            row.id,
          ),
        );
        const out = await db.batch(stmts);
        row = (out[out.length - 1]?.results[0] as FlightRow | undefined) ?? row;
        if (merged) track = { ...track, fixes, source: "adsb", stored: true };
      }
    }
  }

  // (3c) The whole path from OpenSky, once after landing and after the trace: token +
  //      track (2 fetches) + 1 batch. Experimental endpoint: any failure leaves the path as is.
  const creds = openskyCreds(env);
  if (
    row.next_track_at != null &&
    row.next_track_at <= now &&
    creds &&
    row.icao24 &&
    traceDone(stateOf(row), row.icao24, adsbOf(row), now) &&
    !openskyPaused(run.opensky, now) &&
    run.report.trackCalls < TICK.maxTrackCalls
  ) {
    const st = stateOf(row);
    const takeoff = st.times.rwyDep.actual ?? null;
    const landed = st.times.rwyArr.actual ?? st.times.gateArr.actual ?? null;
    if (takeoff != null && landed != null && landed > takeoff) {
      if (!meter.fits(3)) run.squeezed = true;
      else {
        run.report.trackCalls++;
        const res: OpenSkyResult = await (deps.opensky ?? fetchOpenSkyTrack)(
          creds,
          row.icao24,
          Math.round((takeoff + landed) / 2),
          { userAgent: userAgent(env) },
        );
        meter.spend(res.requests);
        run.opensky = openskyAfter(run.opensky, res, now);
        const merged = res.ok ? mergeTrack(track.fixes, res.fixes, takeoff, landed) : null;
        const status = !res.ok
          ? `failed:${res.error}`
          : merged && merged.added > 0
            ? "merged"
            : "empty";
        const source =
          merged && merged.added > 0
            ? track.fixes.length > 0
              ? "adsb+opensky"
              : "opensky"
            : track.source;
        const fixes = merged && merged.added > 0 ? merged.fixes : track.fixes;
        const tries = track.openskyTries + 1;
        const stmts = [
          db.stmt(
            "INSERT INTO poll_log (at, flight_id, kind, units, http_status, ms, note) VALUES (?, ?, 'track', 0, ?, ?, ?)",
            now,
            row.id,
            res.status,
            res.ms,
            res.ok ? `opensky ${res.fixes.length} points, ${merged?.added ?? 0} added` : res.error,
          ),
          trackUpsert(db, row.id, fixes, source, now, { tries, status, at: now }),
        ];
        // The longer path reaches the app through the sync feed, which follows rev.
        if (merged && merged.added > 0) {
          stmts.push(
            db.stmt("UPDATE flight SET rev = rev + 1, updated_at = ? WHERE id = ?", now, row.id),
          );
        }
        await db.batch(stmts);
        track = {
          fixes,
          source,
          openskyTries: tries,
          openskyStatus: status,
          openskyAt: now,
          stored: true,
        };
      }
    }
  }

  // (4) Change detection against the last notified values, one push per recipient. Alerts that
  //     don't fit this tick keep the old notified state, so the next tick sends the same changes.
  //     While airborne with a fresh fix, "lands in about 1 h" follows the ADS-B estimate.
  const s2: FlightState = stateOf(row);
  const adsbLanding = landingEstimate(row, now);
  const prev = parseJson<NotifiedState | null>(row.notified_json, null);
  const inbound = inboundOf(row);
  const actx: AlertContext = {
    now,
    originIata: row.origin_iata,
    destIata: row.dest_iata,
    originTz: row.origin_tz,
    destTz: row.dest_tz,
    inboundArr: inbound?.arr ?? null,
    divertedTo: row.diverted_to,
    adsbArrival: adsbLanding,
    // A quiet flight's landing is our estimate: "landed about 22:40", and not for long.
    landingEstimated: adsbOf(row).landedEstimated === true,
  };
  const { changes, next } = detectChanges(prev, s2, actx);
  let deferred = false;
  if (changes.length) {
    const out = await dispatchChanges(env, db, row, changes, now, { mayDefer: !run.first });
    deferred = out === "deferred";
    if (deferred) run.report.deferredAlerts++;
    else run.report.alerts += changes.length;
  }

  // (5) Next wake-ups. Asked "from the next second": anything still due answers now + 1.
  const after = now + 1;
  const nextPoll = earliest(
    nextStatusPoll(s2, row.last_polled_at, after, run.ctx, adsbLanding),
    nextInboundLookup(s2, row.inbound_checked_at, after),
    nextTimedAlert(s2, next.beforeArrivalSent, after, adsbLanding),
  );
  const nextAdsb = nextAdsbOf(row, s2, nextRequestAt(health), adsbLanding, now);
  // The trace first; OpenSky only once the trace is merged or given up.
  const mem = adsbOf(row);
  const traceAt = nextTraceFetch(s2, row.icao24, mem, now);
  const trackDue =
    traceAt == null ? nextTrackFetch(s2, row.icao24, track, now, creds != null) : null;
  // While OpenSky is paused the fetch waits for the pause to end (and lapses a day after landing).
  const pausedUntil = openskyPaused(run.opensky, now) ? run.opensky.pausedUntil : null;
  const openskyAt =
    trackDue != null && pausedUntil != null ? Math.max(trackDue, pausedUntil) : trackDue;
  const trackAt = earliest(traceAt, openskyAt);
  // A fetch that only lost out to this tick's cap or the meter goes again next minute.
  const nextTrack = trackAt != null && trackAt <= now ? now + 60 : trackAt;
  // A due-but-blocked poll is retried in 5 minutes (kill switch, no provider key, budget), not
  // every tick; one that only lost out to this tick's caps goes again next minute; one whose
  // call failed gets its one retry in 3 minutes.
  let pollAt =
    nextPoll != null && nextPoll <= after
      ? now + (pollFailed ? POLL_RETRY.after : blockedRetry(deps, run))
      : nextPoll;
  if (deferred) pollAt = Math.min(pollAt ?? now + 60, now + 60);
  // A quiet flight whose estimated landing lies ahead wakes for it.
  if (quietWake != null) pollAt = earliest(pollAt, quietWake);
  meter.release(TICK.flightHold);
  run.holding = false;
  await db.run(
    "UPDATE flight SET notified_json = ?, next_poll_at = ?, next_adsb_at = ?, next_track_at = ? WHERE id = ?",
    deferred ? row.notified_json : JSON.stringify(next),
    pollAt,
    nextAdsb != null && nextAdsb <= now ? now + 120 : nextAdsb,
    nextTrack,
    row.id,
  );
  return health;
}

/**
 * The next ADS-B check of a flight, or null (window over, or nothing to ask about). A flight the
 * ADS-B step can't ask about (no coordinates, neither tail nor callsign) isn't woken for it: it
 * used to wake every 2 minutes in its windows and do nothing.
 */
function nextAdsbOf(
  row: FlightRow,
  s: FlightState,
  notBefore: number | null,
  adsbLanding: number | null,
  now: number,
): number | null {
  const canAdsb = row.origin_lat != null && row.dest_lat != null && !!(row.tail || row.callsign);
  if (!canAdsb) return null;
  const mem = adsbOf(row);
  const parked =
    mem.lastFix?.onGround === true &&
    now - mem.lastFix.at < ADSB.inboundFrom &&
    row.origin_lat != null &&
    row.origin_lon != null &&
    distanceKm(mem.lastFix, { lat: row.origin_lat, lon: row.origin_lon }) <= PARKED_KM;
  return nextAdsbCheck(s, mem.lastCheckAt ?? null, now, notBefore, adsbLanding, parked);
}

/** Seconds until a due-but-blocked provider call is tried again. */
function blockedRetry(deps: TickDeps, run: Run): number {
  if (run.killed || !deps.provider) return 300;
  const capped = run.report.providerCalls >= TICK.maxProviderCalls || run.squeezed;
  return capped ? 60 : 300;
}

/**
 * After a failed or unmatched status poll: why, and one more failure if it failed. A failed call
 * does not count as the stage's poll until its retry has failed too (a 5xx
 * at T-20 used to end the pre-departure polls). `poll_fail_count` is zeroed by the next success,
 * so during a long outage only the first stage gets a retry (a 5xx may still be charged units).
 */
function markPolled(row: FlightRow, now: number, note: string, failed: boolean): RowUpdate {
  const retry = failed && row.poll_fail_count < POLL_RETRY.perStage;
  return {
    sql: `UPDATE flight SET last_polled_at = ${retry ? "last_polled_at" : "?"}, last_error = ?, poll_fail_count = poll_fail_count + ? WHERE id = ? RETURNING *`,
    args: [...(retry ? [] : [now]), note, failed ? 1 : 0, row.id],
  };
}
