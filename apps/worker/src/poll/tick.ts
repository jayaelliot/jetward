import { type AdsbHealth, initialHealth } from "../adsb/health.ts";
import { ownerNotice } from "../alerts/dispatch.ts";
import type { Env } from "../env.ts";
import type { FlightRow } from "../flights/service.ts";
import type { Db } from "../lib/db.ts";
import { logError } from "../lib/errors.ts";
import { setStateStmt } from "../lib/state.ts";
import { parseJson, periodOf } from "../lib/util.ts";
import type { TrackCols } from "../track/track.ts";
import { budgetOf, USAGE_SQL } from "./budget.ts";
import { TICK, type TickDeps, type TickReport } from "./config.ts";
import { processFlight, type Run } from "./flight-step.ts";
import { initialOpenSky, type OpenSkyHealth } from "./opensky-health.ts";
import type { ScheduleCtx } from "./schedule.ts";

export type { TickDeps, TickReport } from "./config.ts";
export { POLL_RETRY, TICK } from "./config.ts";
export { OPENSKY_HEALTH, type OpenSkyHealth } from "./opensky-health.ts";

/**
 * The 1-minute poller. An idle tick costs one subrequest (one D1 batch); ADS-B near
 * departure and arrival, and every 2–5 min while airborne for the recorded path.
 */

const DUE_SQL = `SELECT f.*, t.t0 AS track_t0, t.points AS track_points, t.source AS track_source,
    t.opensky_tries AS track_opensky_tries, t.opensky_status AS track_opensky_status,
    t.opensky_at AS track_opensky_at
  FROM flight f LEFT JOIN flight_track t ON t.flight_id = f.id
  WHERE f.manual_owner_id IS NULL AND (
    (f.next_poll_at IS NOT NULL AND f.next_poll_at <= ?1) OR (f.next_adsb_at IS NOT NULL AND f.next_adsb_at <= ?1)
    OR (f.next_track_at IS NOT NULL AND f.next_track_at <= ?1))
  ORDER BY MIN(COALESCE(f.next_poll_at, ?1), COALESCE(f.next_adsb_at, ?1), COALESCE(f.next_track_at, ?1))
  LIMIT ${TICK.maxFlights}`;

const TICK_STATE_SQL =
  "SELECT key, value FROM app_state WHERE key IN ('budget', 'adsb', 'polling_paused', 'budget_warned', 'opensky')";

export async function tick(env: Env, db: Db, deps: TickDeps): Promise<TickReport> {
  const { now } = deps;
  const meter = db.meter;
  const report: TickReport = {
    due: 0,
    providerCalls: 0,
    adsbCalls: 0,
    trackCalls: 0,
    traceCalls: 0,
    alerts: 0,
    deferredFlights: 0,
    deferredAlerts: 0,
    subrequests: 0,
  };
  // Everything the tick reads up front, in one subrequest (idle ticks stop here).
  const period = periodOf(now);
  const [dueRes, usageRes, stateRes] = await db.batch([
    db.stmt(DUE_SQL, now),
    db.stmt(USAGE_SQL, period),
    db.stmt(TICK_STATE_SQL),
  ]);
  const due = (dueRes?.results ?? []) as (FlightRow & TrackCols)[];
  report.due = due.length;
  if (due.length === 0) {
    report.subrequests = meter.used;
    return report; // the idle path: one batch
  }
  const st = new Map(
    ((stateRes?.results ?? []) as { key: string; value: string }[]).map((r) => [r.key, r.value]),
  );
  const used = (usageRes?.results[0] as { units: number } | undefined)?.units ?? 0;
  const budget = budgetOf(period, used, parseJson(st.get("budget"), {}));
  const health = parseJson<AdsbHealth>(st.get("adsb"), initialHealth());
  const killed = parseJson<boolean>(st.get("polling_paused"), false);
  const warned = parseJson<string | null>(st.get("budget_warned"), null);
  const opensky = parseJson<OpenSkyHealth>(st.get("opensky"), initialOpenSky());
  const ctx: ScheduleCtx = { mode: budget.mode, adsbFallback: health.fallback };
  meter.hold(TICK.tailHold);

  const run: Run = {
    budget,
    ctx,
    killed,
    report,
    health,
    opensky,
    first: true,
    holding: false,
    squeezed: false,
  };
  for (const [i, flight] of due.entries()) {
    // Room for the flight's closing write and at least one step; else it and the rest stay due.
    if (!meter.fits(TICK.flightHold + 2)) {
      report.deferredFlights = due.length - i;
      break;
    }
    meter.hold(TICK.flightHold);
    run.holding = true;
    run.squeezed = false;
    try {
      run.health = await processFlight(env, db, deps, flight, run);
    } catch (err) {
      if (run.holding) meter.release(TICK.flightHold);
      run.holding = false;
      await logError(db, "tick.flight", err, { flight: flight.id });
      // Don't spin on a broken flight: every wake-up it has waits at least 10 minutes (the ADS-B
      // and track ones too, or it would be first in line again next minute). If this write fails
      // as well, the other flights still get their turn.
      try {
        await db.run(
          `UPDATE flight SET next_poll_at = ?1,
             next_adsb_at = CASE WHEN next_adsb_at IS NULL THEN NULL ELSE MAX(next_adsb_at, ?1) END,
             next_track_at = CASE WHEN next_track_at IS NULL THEN NULL ELSE MAX(next_track_at, ?1) END,
             last_error = ?2 WHERE id = ?3`,
          now + 600,
          String(err).slice(0, 200),
          flight.id,
        );
      } catch (err2) {
        await logError(db, "tick.flight.retry", err2, { flight: flight.id });
      }
    }
    run.first = false;
  }

  // The tail: what was held at the start is released step by step, so an owner notice's push
  // can't eat the D1 calls still needed after it.
  const h = run.health;
  const writes: D1PreparedStatement[] = [];
  if (JSON.stringify(h) !== JSON.stringify(health)) writes.push(setStateStmt(db, "adsb", h, now));
  meter.release(2);
  if (h.fallback && !health.fallback) {
    await ownerNotice(
      env,
      db,
      "adsb.lol is failing: switched to the fallback (no took-off alerts)",
      now,
    );
  }
  // One warning per month when the budget crosses 80 %.
  meter.release(2);
  if (budget.used >= 0.8 * budget.limit && warned !== budget.period) {
    await ownerNotice(
      env,
      db,
      `AeroDataBox units at ${Math.round(budget.pct * 100)} % for ${budget.period}`,
      now,
    );
    writes.push(setStateStmt(db, "budget_warned", budget.period, now));
  }
  // OpenSky refused us three times in a row: one notice, when it fits (else next busy tick).
  const os = run.opensky;
  if (os.notify && meter.fits(4)) {
    await ownerNotice(
      env,
      db,
      "OpenSky refuses our requests (secrets or a block): path filling paused for a day",
      now,
    );
    os.notify = false;
  }
  if (JSON.stringify(os) !== JSON.stringify(opensky)) {
    writes.push(setStateStmt(db, "opensky", os, now));
  }
  meter.release(1);
  if (writes.length) await db.batch(writes);
  report.subrequests = meter.used;
  return report;
}
