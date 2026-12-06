import {
  canonicalKey,
  type FlightState,
  type FlightStatus,
  formatFlightNumber,
  type TimeTriple,
} from "@jetward/core";
import type { Db } from "../lib/db.ts";
import { newId, parseJson } from "../lib/util.ts";
import type { ProviderFlight } from "../provider/types.ts";

/** One `flight` row as stored (only the columns we use in code). */
export interface FlightRow {
  id: string;
  canonical_key: string;
  operating_carrier: string;
  flight_number: string;
  dep_date: string;
  origin_iata: string;
  dest_iata: string;
  origin_tz: string;
  dest_tz: string;
  status: FlightStatus;
  dep_gate_first: number | null;
  dep_gate_sched: number | null;
  dep_gate_est: number | null;
  dep_gate_act: number | null;
  arr_gate_first: number | null;
  arr_gate_sched: number | null;
  arr_gate_est: number | null;
  arr_gate_act: number | null;
  dep_rwy_sched: number | null;
  dep_rwy_est: number | null;
  dep_rwy_act: number | null;
  arr_rwy_sched: number | null;
  arr_rwy_est: number | null;
  arr_rwy_act: number | null;
  dep_terminal: string | null;
  dep_gate: string | null;
  arr_terminal: string | null;
  arr_gate: string | null;
  arr_belt: string | null;
  aircraft_type: string | null;
  tail: string | null;
  icao24: string | null;
  manual_owner_id: string | null;
  next_poll_at: number | null;
  last_polled_at: number | null;
  rev: number;
  airline_icao: string | null;
  callsign: string | null;
  origin_lat: number | null;
  origin_lon: number | null;
  dest_lat: number | null;
  dest_lon: number | null;
  distance_km: number | null;
  diverted_to: string | null;
  notified_json: string | null;
  adsb_json: string | null;
  next_adsb_at: number | null;
  inbound_json: string | null;
  inbound_checked_at: number | null;
  poll_fail_count: number;
  last_error: string | null;
  check_now_at: number | null;
  /** The after-landing OpenSky path fetch (migration 0004). */
  next_track_at: number | null;
  created_at: number;
  updated_at: number;
}

/** What ADS-B has established for a flight. ADS-B wins for runway times. */
export interface AdsbMemory {
  takeoffAt?: number;
  /** The takeoff was not seen near the origin: `takeoffAt` is worked back from an en-route fix. */
  takeoffLate?: boolean;
  landedAt?: number;
  /**
   * `landedAt` is our own estimate: the flight went quiet before anyone saw it land. A real
   * landing (the trace on the ground at the destination, a provider runway actual) replaces it
   * and removes this flag.
   */
  landedEstimated?: boolean;
  lastFix?: {
    lat: number;
    lon: number;
    at: number;
    gsKt: number | null;
    trackDeg: number | null;
    altFt: number | null;
    onGround: boolean;
    /** Vertical rate, ft/min. Missing in fixes stored before it was kept. */
    rateFpm?: number | null;
  };
  lastCheckAt?: number;
  /** The after-landing adsb.lol trace fetch: tries so far, the last one, how it ended. */
  traceTries?: number;
  traceAt?: number;
  /** 'merged', 'empty' (404 or no points in the window) or 'failed:<reason>'. */
  traceStatus?: string;
  /** When the next try is due, set after a try that ended without a path (a 429 may delay it). */
  traceNextAt?: number;
}

export interface InboundInfo {
  flight: string;
  origin: string;
  status: FlightStatus;
  /** Best arrival time at our origin. */
  arr: number | null;
  checkedAt: number;
}

const triple = (
  first: number | null,
  sched: number | null,
  est: number | null,
  act: number | null,
): TimeTriple => ({ firstSeen: first, scheduled: sched, estimated: est, actual: act });

type StateRow = Pick<
  FlightRow,
  | "status"
  | "dep_gate_first"
  | "dep_gate_sched"
  | "dep_gate_est"
  | "dep_gate_act"
  | "arr_gate_first"
  | "arr_gate_sched"
  | "arr_gate_est"
  | "arr_gate_act"
  | "dep_rwy_sched"
  | "dep_rwy_est"
  | "dep_rwy_act"
  | "arr_rwy_sched"
  | "arr_rwy_est"
  | "arr_rwy_act"
  | "dep_terminal"
  | "dep_gate"
  | "arr_terminal"
  | "arr_gate"
  | "arr_belt"
  | "aircraft_type"
  | "tail"
>;

export function stateOf(r: StateRow): FlightState {
  return {
    status: r.status,
    times: {
      gateDep: triple(r.dep_gate_first, r.dep_gate_sched, r.dep_gate_est, r.dep_gate_act),
      gateArr: triple(r.arr_gate_first, r.arr_gate_sched, r.arr_gate_est, r.arr_gate_act),
      rwyDep: triple(null, r.dep_rwy_sched, r.dep_rwy_est, r.dep_rwy_act),
      rwyArr: triple(null, r.arr_rwy_sched, r.arr_rwy_est, r.arr_rwy_act),
    },
    depTerminal: r.dep_terminal,
    depGate: r.dep_gate,
    arrTerminal: r.arr_terminal,
    arrGate: r.arr_gate,
    arrBelt: r.arr_belt,
    aircraftType: r.aircraft_type,
    tail: r.tail,
  };
}

export const adsbOf = (r: FlightRow) => parseJson<AdsbMemory>(r.adsb_json, {});
export const inboundOf = (r: FlightRow) => parseJson<InboundInfo | null>(r.inbound_json, null);

export const labelOf = (r: Pick<FlightRow, "operating_carrier" | "flight_number">) =>
  formatFlightNumber({ carrier: r.operating_carrier, number: r.flight_number });

/** "KL 1521 AMS–LHR 2026-11-05": the alert log's denormalised label. */
export const longLabelOf = (r: FlightRow) =>
  `${labelOf(r)} ${r.origin_iata}–${r.dest_iata} ${r.dep_date}`;

/** Columns written from a provider result. Keys are column names. */
function providerColumns(
  p: ProviderFlight,
  adsb: AdsbMemory,
): Record<string, string | number | null> {
  const t = p.state.times;
  return {
    status: p.state.status,
    dest_iata: p.dest.iata,
    dest_tz: p.dest.tz,
    dep_gate_sched: t.gateDep.scheduled ?? null,
    dep_gate_est: t.gateDep.estimated ?? null,
    dep_gate_act: t.gateDep.actual ?? null,
    arr_gate_sched: t.gateArr.scheduled ?? null,
    arr_gate_est: t.gateArr.estimated ?? null,
    arr_gate_act: t.gateArr.actual ?? null,
    dep_rwy_sched: t.rwyDep.scheduled ?? null,
    dep_rwy_est: t.rwyDep.estimated ?? null,
    // ADS-B wins for runway actuals.
    dep_rwy_act: adsb.takeoffAt ?? t.rwyDep.actual ?? null,
    arr_rwy_sched: t.rwyArr.scheduled ?? null,
    arr_rwy_est: t.rwyArr.estimated ?? null,
    arr_rwy_act: adsb.landedAt ?? t.rwyArr.actual ?? null,
    dep_terminal: p.state.depTerminal,
    dep_gate: p.state.depGate,
    arr_terminal: p.state.arrTerminal,
    arr_gate: p.state.arrGate,
    arr_belt: p.state.arrBelt,
    aircraft_type: p.state.aircraftType,
    tail: p.state.tail,
    airline_icao: p.airlineIcao,
    callsign: p.callsign,
    origin_lat: p.origin.lat,
    origin_lon: p.origin.lon,
    dest_lat: p.dest.lat,
    dest_lon: p.dest.lon,
    distance_km: p.distanceKm,
    diverted_to: p.divertedTo,
  };
}

/** Values the provider doesn't know yet must not wipe what we already have. */
const KEEP_IF_NULL = new Set([
  "dep_terminal",
  "dep_gate",
  "arr_terminal",
  "arr_gate",
  "arr_belt",
  "aircraft_type",
  "tail",
  "airline_icao",
  "callsign",
  "origin_lat",
  "origin_lon",
  "dest_lat",
  "dest_lon",
  "distance_km",
  "dep_gate_act",
  "arr_gate_act",
  "dep_rwy_act",
  "arr_rwy_act",
]);

/**
 * Finds the shared row for a provider flight. Canonical key = operating carrier +
 * number + local departure date + origin. AeroDataBox doesn't name the operator when asked for a
 * marketing number, so we also match the same physical flight by origin + destination + scheduled
 * departure, which catches a codeshare added under another number.
 */
async function findShared(db: Db, p: ProviderFlight): Promise<FlightRow | null> {
  const key = canonicalKey(p.operatingCarrier, p.flightNumber, p.depDate, p.origin.iata);
  const byKey = await db.first<FlightRow>(
    "SELECT * FROM flight WHERE canonical_key = ? AND manual_owner_id IS NULL",
    key,
  );
  if (byKey) return byKey;
  const sched = p.state.times.gateDep.scheduled;
  if (sched == null) return null;
  return db.first<FlightRow>(
    `SELECT * FROM flight WHERE manual_owner_id IS NULL AND origin_iata = ? AND dest_iata = ?
       AND dep_date = ? AND dep_gate_sched = ? ORDER BY created_at LIMIT 1`,
    p.origin.iata,
    p.dest.iata,
    p.depDate,
    sched,
  );
}

export interface UpsertResult {
  row: FlightRow;
  created: boolean;
  changed: boolean;
}

/**
 * Inserts or updates the shared row from a provider result. Sets the first-seen times only once
 * (never overwritten), bumps `rev` only when something visible changed (that drives the sync feed
 * and ETags).
 */
export async function upsertFromProvider(
  db: Db,
  p: ProviderFlight,
  now: number,
  existing?: FlightRow | null,
): Promise<UpsertResult> {
  const found = existing === undefined ? await findShared(db, p) : existing;
  if (!found) {
    const id = newId();
    const cols = providerColumns(p, {});
    const operating = p.marketedAs == null;
    const all: Record<string, string | number | null> = {
      id,
      canonical_key: canonicalKey(p.operatingCarrier, p.flightNumber, p.depDate, p.origin.iata),
      operating_carrier: p.operatingCarrier,
      flight_number: p.flightNumber,
      dep_date: p.depDate,
      origin_iata: p.origin.iata,
      origin_tz: p.origin.tz,
      ...cols,
      dep_gate_first: cols.dep_gate_sched ?? null,
      arr_gate_first: cols.arr_gate_sched ?? null,
      last_polled_at: now,
      created_at: now,
      updated_at: now,
      // An unresolved operator (codeshare query) still gets its own row; the route+time match in
      // findShared makes later adds of the same flight reuse it.
      last_error: operating ? null : "operator unresolved (codeshare query)",
    };
    const names = Object.keys(all);
    const row = await db.first<FlightRow>(
      `INSERT INTO flight (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")}) RETURNING *`,
      ...names.map((n) => all[n] ?? null),
    );
    if (!row) throw new Error("flight insert vanished");
    return { row, created: true, changed: true };
  }

  const up = providerUpdate(p, now, found);
  const row = await db.first<FlightRow>(up.sql, ...up.args);
  if (!row) throw new Error("flight vanished");
  return { row, created: false, changed: up.changed };
}

/**
 * The UPDATE … RETURNING * that applies a provider result to an existing row: run alone by
 * upsertFromProvider, or put into the poller's batch with the call's log rows (one subrequest).
 */
export function providerUpdate(
  p: ProviderFlight,
  now: number,
  found: FlightRow,
): { sql: string; args: (string | number | null)[]; changed: boolean } {
  // A runway landing from the provider replaces our estimate of one and clears its flag.
  // A gate actual alone does not: it says nothing about when the wheels touched down.
  const mem = adsbOf(found);
  const realLanding = mem.landedEstimated === true && p.state.times.rwyArr.actual != null;
  const { landedAt: _est, landedEstimated: _flag, ...rest } = mem;
  const adsb = realLanding ? rest : mem;
  const cols = providerColumns(p, adsb);
  if (realLanding) cols.adsb_json = JSON.stringify(adsb);
  const updates: Record<string, string | number | null> = {};
  const cur = found as unknown as Record<string, string | number | null>;
  for (const [k, v] of Object.entries(cols)) {
    if (v == null && KEEP_IF_NULL.has(k)) continue;
    if (cur[k] !== v) updates[k] = v;
  }
  if (found.dep_gate_first == null && cols.dep_gate_sched != null) {
    updates.dep_gate_first = cols.dep_gate_sched;
  }
  if (found.arr_gate_first == null && cols.arr_gate_sched != null) {
    updates.arr_gate_first = cols.arr_gate_sched;
  }
  const changed = Object.keys(updates).length > 0;
  const names = Object.keys(updates);
  // rev moves on every successful poll, not only on changes: "Last checked" is shown to the user
  // and only reaches the app through the sync feed, which follows rev. `changed` still
  // decides alerts. (Seen once: the app kept showing an old "Last checked" time after later polls.)
  const sets = [
    ...names.map((n) => `${n} = ?`),
    "last_polled_at = ?",
    "poll_fail_count = 0",
    "rev = rev + 1",
  ];
  const args: (string | number | null)[] = [...names.map((n) => updates[n] ?? null), now];
  if (changed) {
    sets.push("updated_at = ?");
    args.push(now);
  }
  // RETURNING: the caller gets the stored row without a second query (tick subrequests).
  return {
    sql: `UPDATE flight SET ${sets.join(", ")} WHERE id = ? RETURNING *`,
    args: [...args, found.id],
    changed,
  };
}
