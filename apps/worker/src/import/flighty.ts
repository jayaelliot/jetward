import { type FlightStatus, flightKey, type MappedFlight, type PlanEntry } from "@jetward/core";
import { stateOf } from "../flights/service.ts";
import { initialSchedule } from "../poll/schedule.ts";

export type {
  AirportRef,
  ExistingFlights,
  MapDeps,
  MappedFlight,
  Plan,
  PlanEntry,
  RowError,
  RowWarning,
  SkipReason,
} from "@jetward/core";
export {
  flightKey,
  ImportFormatError,
  mapFlightyCsv,
  planImport,
} from "@jetward/core";

// ---- Rows to write ----

type Cell = string | number | null;
type Row = Record<string, Cell>;

/** An existing shared flight row for an upcoming flight's canonical key. */
export interface SharedRow {
  id: string;
  canonical_key: string;
  status: FlightStatus;
  origin_iata: string;
  dest_iata: string;
  origin_tz: string;
  dest_tz: string;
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
  tail: string | null;
  aircraft_type: string | null;
  next_poll_at: number | null;
  next_adsb_at: number | null;
  last_polled_at: number | null;
  inbound_checked_at: number | null;
  notified_json: string | null;
}

function scheduleColumns(
  state: ReturnType<typeof stateOf>,
  origin: { iata: string; tz: string },
  dest: { iata: string; tz: string },
  now: number,
  opts: {
    lastPolledAt: number | null;
    inboundCheckedAt: number | null;
    notifiedJson: string | null;
  },
): { notified_json: string; next_poll_at: number | null; next_adsb_at: number | null } {
  const initial = initialSchedule({
    state,
    origin,
    dest,
    now,
    lastPolledAt: opts.lastPolledAt,
    inboundCheckedAt: opts.inboundCheckedAt,
    previous: opts.notifiedJson ? JSON.parse(opts.notifiedJson) : null,
    ctx: { mode: "normal", adsbFallback: false },
    adsbNotBefore: null,
  });
  return {
    notified_json: JSON.stringify(initial.notified),
    next_poll_at: initial.nextPollAt,
    next_adsb_at: initial.nextAdsbAt,
  };
}

const callsignOf = (f: MappedFlight) => (f.carrierIcao ? `${f.carrierIcao}${f.number}` : null);

/** Fields shared by both kinds of `flight` row. */
function flightColumns(f: MappedFlight, status: FlightStatus): Row {
  return {
    operating_carrier: f.carrier,
    flight_number: f.number,
    dep_date: f.depDate,
    origin_iata: f.origin.iata,
    dest_iata: f.dest.iata,
    origin_tz: f.origin.tz,
    dest_tz: f.dest.tz,
    status,
    dep_gate_first: f.depSched,
    dep_gate_sched: f.depSched,
    dep_gate_act: f.depAct,
    arr_gate_first: f.arrSched,
    arr_gate_sched: f.arrSched,
    arr_gate_act: f.arrAct,
    dep_rwy_sched: f.rwyDepSched,
    dep_rwy_act: f.rwyDepAct,
    arr_rwy_sched: f.rwyArrSched,
    arr_rwy_act: f.rwyArrAct,
    dep_terminal: f.depTerminal,
    dep_gate: f.depGate,
    arr_terminal: f.arrTerminal,
    arr_gate: f.arrGate,
    aircraft_type: f.aircraftType,
    tail: f.tail,
    airline_icao: f.carrierIcao,
    callsign: callsignOf(f),
    origin_lat: f.origin.lat,
    origin_lon: f.origin.lon,
    dest_lat: f.dest.lat,
    dest_lon: f.dest.lon,
    distance_km: f.distanceKm,
    diverted_to: f.divertedTo,
  };
}

function pastStatus(f: MappedFlight): FlightStatus {
  if (f.cancelled) return "cancelled";
  if (f.divertedTo) return "diverted";
  return "arrived";
}

export interface WriteSet {
  /** Rows for `flight`, `user_flight`, in insert order. */
  flights: Row[];
  links: Row[];
  /** Existing shared rows to schedule: `UPDATE flight SET … WHERE id = ?`. */
  reschedules: { id: string; set: Row }[];
  stats: { past: number; upcoming: number; linkedToShared: number };
}

export interface BuildOpts {
  batchId: string;
  userId: string;
  now: number;
  newId: () => string;
  /** Shared flight rows that already exist for the upcoming flights' canonical keys. */
  shared: Map<string, SharedRow>;
}

/** Turns the plan into rows. Upcoming flights share the add path's initial schedule calculation. */
export function buildRows(entries: PlanEntry[], o: BuildOpts): WriteSet {
  const out: WriteSet = {
    flights: [],
    links: [],
    reschedules: [],
    stats: { past: 0, upcoming: 0, linkedToShared: 0 },
  };
  const claimed = new Map<string, string>(); // canonical key → flight id created in this run
  for (const { kind, flight: f } of entries) {
    let flightId: string;
    if (kind === "past") {
      // A completed flight in the user's log: a private row that is never polled (like a manual flight).
      flightId = o.newId();
      out.flights.push({
        id: flightId,
        canonical_key: `manual:${flightId}`,
        ...flightColumns(f, pastStatus(f)),
        manual_owner_id: o.userId,
        created_at: o.now,
        updated_at: o.now,
      });
      out.stats.past++;
    } else {
      const key = flightKey(f);
      const existing = o.shared.get(key);
      const mine = claimed.get(key);
      if (existing || mine) {
        flightId = existing?.id ?? (mine as string);
        out.stats.linkedToShared++;
        if (existing && existing.next_poll_at == null && existing.next_adsb_at == null) {
          const sched = scheduleColumns(
            stateOf({
              ...existing,
              dep_terminal: null,
              dep_gate: null,
              arr_terminal: null,
              arr_gate: null,
              arr_belt: null,
            }),
            { iata: existing.origin_iata, tz: existing.origin_tz },
            { iata: existing.dest_iata, tz: existing.dest_tz },
            o.now,
            {
              lastPolledAt: existing.last_polled_at,
              inboundCheckedAt: existing.inbound_checked_at,
              notifiedJson: existing.notified_json,
            },
          );
          out.reschedules.push({ id: existing.id, set: sched });
        }
      } else {
        flightId = o.newId();
        const status: FlightStatus =
          f.depAct != null || f.rwyDepAct != null ? "departed" : "scheduled";
        const cols = flightColumns(f, status);
        const state = stateOf({
          status,
          dep_gate_first: f.depSched,
          dep_gate_sched: f.depSched,
          dep_gate_est: null,
          dep_gate_act: f.depAct,
          arr_gate_first: f.arrSched,
          arr_gate_sched: f.arrSched,
          arr_gate_est: null,
          arr_gate_act: f.arrAct,
          dep_rwy_sched: f.rwyDepSched,
          dep_rwy_est: null,
          dep_rwy_act: f.rwyDepAct,
          arr_rwy_sched: f.rwyArrSched,
          arr_rwy_est: null,
          arr_rwy_act: f.rwyArrAct,
          dep_terminal: f.depTerminal,
          dep_gate: f.depGate,
          arr_terminal: f.arrTerminal,
          arr_gate: f.arrGate,
          arr_belt: null,
          aircraft_type: f.aircraftType,
          tail: f.tail,
        });
        out.flights.push({
          id: flightId,
          canonical_key: key,
          ...cols,
          ...scheduleColumns(state, f.origin, f.dest, o.now, {
            lastPolledAt: null,
            inboundCheckedAt: null,
            notifiedJson: null,
          }),
          created_at: o.now,
          updated_at: o.now,
        });
        claimed.set(key, flightId);
        out.stats.upcoming++;
      }
    }
    out.links.push({
      id: o.newId(),
      user_id: o.userId,
      flight_id: flightId,
      role: "traveller",
      seat: f.seat,
      cabin: f.cabin,
      reason: f.reason,
      notes: f.notes,
      pnr: f.pnr,
      import_batch_id: o.batchId,
      import_source_id: f.sourceId,
      import_raw_json: JSON.stringify(f.raw),
      created_at: o.now,
      updated_at: o.now,
    });
  }
  return out;
}

const lit = (v: Cell): string => {
  if (v == null) return "NULL";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error("non-finite number in import row");
    return String(v);
  }
  return `'${v.replaceAll("'", "''")}'`;
};

const insertSql = (table: string, row: Row) => {
  const names = Object.keys(row);
  return `INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map((n) => lit(row[n] ?? null)).join(", ")});`;
};

/** Atomic statement set: batch, flights, links, schedules, then race-closing identity claims. */
export function buildStatements(
  set: WriteSet,
  o: Pick<BuildOpts, "batchId" | "userId" | "now"> & {
    source?: "csv" | "flighty";
    identities?: string[];
  },
): string[] {
  return [
    insertSql("import_batch", {
      id: o.batchId,
      user_id: o.userId,
      source: o.source ?? "flighty",
      row_count: set.links.length,
      created_at: o.now,
    }),
    ...set.flights.map((r) => insertSql("flight", r)),
    ...set.links.map((r) => insertSql("user_flight", r)),
    ...set.reschedules.map(
      (r) =>
        `UPDATE flight SET ${Object.entries(r.set)
          .map(([k, v]) => `${k} = ${lit(v)}`)
          .join(", ")} WHERE id = ${lit(r.id)} AND next_poll_at IS NULL AND next_adsb_at IS NULL;`,
    ),
    ...(o.identities ?? []).map((identity) =>
      insertSql("user_import_identity", {
        user_id: o.userId,
        identity,
        batch_id: o.batchId,
        created_at: o.now,
      }),
    ),
  ];
}

export const buildSql = (set: WriteSet, o: Pick<BuildOpts, "batchId" | "userId" | "now">) =>
  `${buildStatements(set, o).join("\n")}\n`;

/** The SQL that removes one import again (the private past flights go with their links). */
export const undoSql = (batchId: string) =>
  `DELETE FROM flight WHERE manual_owner_id IS NOT NULL AND id IN (SELECT flight_id FROM user_flight WHERE import_batch_id = ${lit(batchId)}); DELETE FROM user_flight WHERE import_batch_id = ${lit(batchId)}; UPDATE import_batch SET undone_at = unixepoch() WHERE id = ${lit(batchId)};`;

/** Random URL-safe id with the same shape as the worker's newId() (12 random bytes). */
export function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
