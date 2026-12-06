import { bestTime } from "@jetward/core";
import { type AdsbHealth, initialHealth, nextRequestAt } from "../adsb/health.ts";
import { type FlightRow, type InboundInfo, stateOf } from "../flights/service.ts";
import type { Db } from "../lib/db.ts";
import { parseJson, periodOf } from "../lib/util.ts";
import type { ProviderFlight, ProviderResult } from "../provider/types.ts";
import { type Budget, budgetOf, USAGE_SQL, usageStmts } from "./budget.ts";
import { initialSchedule, type ScheduleCtx } from "./schedule.ts";

export interface RowUpdate {
  sql: string;
  args: (string | number | null)[];
}

/** One batch: the call's log rows and usage, and the flight row's UPDATE … RETURNING *. */
export async function recordWith(
  db: Db,
  budget: Budget,
  row: FlightRow,
  kind: "status" | "inbound",
  res: ProviderResult<unknown>,
  now: number,
  up: RowUpdate,
): Promise<FlightRow> {
  const stmts = [...recordCallStmts(db, budget, row, kind, res, now), db.stmt(up.sql, ...up.args)];
  const out = await db.batch(stmts);
  budget.used += res.units;
  const stored = out.at(-1)?.results[0] as FlightRow | undefined;
  if (!stored) throw new Error("flight vanished");
  return stored;
}

/**
 * Poll log, the 7-day raw copy and the usage counters of one provider call, as statements. The
 * user charged is `userId`, else the flight's first linked user (looked up inside the statement).
 */
function recordCallStmts(
  db: Db,
  budget: Budget,
  row: Pick<FlightRow, "id"> | null,
  kind: "status" | "inbound" | "add" | "check_now",
  res: ProviderResult<unknown>,
  now: number,
  userId?: string | null,
): D1PreparedStatement[] {
  const stmts = [
    db.stmt(
      "INSERT INTO poll_log (at, flight_id, kind, units, http_status, ms, note) VALUES (?, ?, ?, ?, ?, ?, ?)",
      now,
      row?.id ?? null,
      kind,
      res.units,
      res.status,
      res.ms,
      res.ok ? null : res.error,
    ),
    db.stmt(
      "INSERT INTO provider_raw (provider, flight_id, endpoint, status, body, fetched_at) VALUES ('aerodatabox', ?, ?, ?, ?, ?)",
      row?.id ?? null,
      res.endpoint,
      res.status,
      res.raw?.slice(0, 50_000) ?? null,
      now,
    ),
  ];
  const who = userId ? { userId } : row ? { flightId: row.id } : null;
  if (res.units > 0) stmts.push(...usageStmts(db, budget.period, res.units, who));
  return stmts;
}

/** Usage counter, poll log and the 7-day raw copy, in one batch (routes). */
export async function recordCall(
  db: Db,
  budget: Budget,
  row: Pick<FlightRow, "id"> | null,
  kind: "status" | "inbound" | "add" | "check_now",
  res: ProviderResult<unknown>,
  now: number,
  userId?: string | null,
) {
  await db.batch(recordCallStmts(db, budget, row, kind, res, now, userId));
  budget.used += res.units;
}

export function pickLeg(legs: ProviderFlight[], row: FlightRow): ProviderFlight | null {
  return (
    legs.find((l) => l.origin.iata === row.origin_iata) ??
    (legs.length === 1 ? (legs[0] ?? null) : null)
  );
}

/** The inbound leg: the latest flight of the same tail that arrives at our origin before we leave. */
export function pickInbound(
  legs: ProviderFlight[],
  row: Pick<FlightRow, "origin_iata">,
  ourDep: number,
  now: number,
): InboundInfo | null {
  let best: { leg: ProviderFlight; arr: number } | null = null;
  for (const l of legs) {
    if (l.dest.iata !== row.origin_iata) continue;
    const arr = bestTime(l.state.times.gateArr) ?? bestTime(l.state.times.rwyArr);
    if (arr == null || arr > ourDep + 3600) continue;
    if (!best || arr > best.arr) best = { leg: l, arr };
  }
  if (!best) return null;
  return {
    flight: `${best.leg.operatingCarrier} ${best.leg.flightNumber}`,
    origin: best.leg.origin.iata,
    status: best.leg.state.status,
    arr: best.arr,
    checkedAt: now,
  };
}

/** Sets the first wake-up of a newly tracked flight (after the add lookup). */
export async function scheduleFlight(db: Db, row: FlightRow, now: number) {
  const period = periodOf(now);
  const [usageRes, stateRes] = await db.batch([
    db.stmt(USAGE_SQL, period),
    db.stmt("SELECT key, value FROM app_state WHERE key IN ('budget', 'adsb')"),
  ]);
  const used = (usageRes?.results[0] as { units: number } | undefined)?.units ?? 0;
  const state = new Map(
    ((stateRes?.results ?? []) as { key: string; value: string }[]).map((r) => [r.key, r.value]),
  );
  const budget = budgetOf(period, used, parseJson(state.get("budget"), {}));
  const health = parseJson<AdsbHealth>(state.get("adsb"), initialHealth());
  const ctx: ScheduleCtx = { mode: budget.mode, adsbFallback: health.fallback };
  const initial = initialSchedule({
    state: stateOf(row),
    origin: { iata: row.origin_iata, tz: row.origin_tz },
    dest: { iata: row.dest_iata, tz: row.dest_tz },
    now,
    lastPolledAt: row.last_polled_at,
    inboundCheckedAt: row.inbound_checked_at,
    previous: parseJson(row.notified_json, null),
    ctx,
    adsbNotBefore: nextRequestAt(health),
  });
  await db.run(
    "UPDATE flight SET notified_json = ?, next_poll_at = ?, next_adsb_at = ? WHERE id = ?",
    JSON.stringify(initial.notified),
    initial.nextPollAt,
    initial.nextAdsbAt,
    row.id,
  );
}
