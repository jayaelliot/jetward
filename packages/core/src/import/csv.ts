import { CsvRowLimitError, parseCsv } from "../csv.ts";
import { canonicalKey, isIsoDate } from "../flightNumber.ts";
import { distanceKm } from "../geo.ts";
import { zonedToUtcStrict } from "../time.ts";
import type { AirportRef } from "../view.ts";

export interface MapDeps {
  iataFromIcao(icao: string): string | null;
  icaoFromIata(iata: string): string | null;
  airport(iata: string): AirportRef | null;
}

export interface MappedFlight {
  /** CSV line number of the row (the header is line 1). */
  line: number;
  /** "KLM 1521 AMS-BCN 2026-11-04": the only identifying text printed by the script. */
  label: string;
  sourceId: string | null;
  carrier: string;
  /** The operator's ICAO code, or null when the file only gave an IATA code we cannot map. */
  carrierIcao: string | null;
  number: string;
  depDate: string;
  origin: AirportRef;
  dest: AirportRef;
  distanceKm: number | null;
  depSched: number;
  depAct: number | null;
  arrSched: number;
  arrAct: number | null;
  rwyDepSched: number | null;
  rwyDepAct: number | null;
  rwyArrSched: number | null;
  rwyArrAct: number | null;
  depTerminal: string | null;
  depGate: string | null;
  arrTerminal: string | null;
  arrGate: string | null;
  aircraftType: string | null;
  tail: string | null;
  seat: string | null;
  cabin: string | null;
  reason: string | null;
  notes: string | null;
  pnr: string | null;
  cancelled: boolean;
  divertedTo: string | null;
  /** The export had no arrival time; it was estimated from the distance. */
  arrivalEstimated: boolean;
  raw: Record<string, string>;
}

export type ImportSource = "csv" | "flighty";

export interface CsvMapping {
  source: ImportSource;
  flights: MappedFlight[];
  errors: RowError[];
  warnings: RowWarning[];
  /** Logical data records in the file, including invalid rows and repeated rows. */
  rowCount: number;
}

export interface RowError {
  line: number;
  label: string;
  message: string;
}

/** A row that was imported but looks odd; shown to the owner, changes nothing. */
export interface RowWarning {
  line: number;
  label: string;
  message: string;
}

/** Thrown for a file that is not a supported export (nothing is imported). */
export class ImportFormatError extends Error {
  constructor(
    message: string,
    /** Logical data records parsed before the format error, when the CSV parser succeeded. */
    readonly rowCount?: number,
  ) {
    super(message);
  }
}

export const JETWARD_CSV_VERSION_COLUMN = "Jetward CSV Version";
/** Legacy: the marker column of exports written before the rename. Still accepted on import, never written. */
export const LEGACY_CSV_VERSION_COLUMN = "LightFlogger CSV Version";
export const JETWARD_CSV_VERSION = "1";
/** The stable columns written by Jetward's own export (the importer reads them by name). */
export const JETWARD_CSV_COLUMNS = [
  JETWARD_CSV_VERSION_COLUMN,
  "Date",
  "Airline",
  "Flight",
  "From",
  "To",
  "Dep Terminal",
  "Dep Gate",
  "Arr Terminal",
  "Arr Gate",
  "Canceled",
  "Diverted To",
  "Gate Departure (Scheduled)",
  "Gate Departure (Actual)",
  "Take off (Scheduled)",
  "Take off (Actual)",
  "Landing (Scheduled)",
  "Landing (Actual)",
  "Gate Arrival (Scheduled)",
  "Gate Arrival (Actual)",
  "Aircraft Type Name",
  "Tail Number",
  "PNR",
  "Seat",
  "Cabin Class",
  "Flight Reason",
  "Notes",
] as const;

/** The supported fields accepted by the version 1 Jetward CSV export serializer. */
export interface JetwardCsvExportRow {
  date: string;
  airline: string;
  flight: string;
  from: string;
  to: string;
  depTerminal?: string | null;
  depGate?: string | null;
  arrTerminal?: string | null;
  arrGate?: string | null;
  cancelled: boolean;
  divertedTo?: string | null;
  gateDepartureScheduled?: number | null;
  gateDepartureActual?: number | null;
  takeOffScheduled?: number | null;
  takeOffActual?: number | null;
  landingScheduled?: number | null;
  landingActual?: number | null;
  gateArrivalScheduled?: number | null;
  gateArrivalActual?: number | null;
  aircraftType?: string | null;
  tail?: string | null;
  pnr?: string | null;
  seat?: string | null;
  cabin?: string | null;
  reason?: string | null;
  notes?: string | null;
}

const REQUIRED = ["Date", "Airline", "Flight", "From", "To"] as const;
/** Longest flight we accept; beyond this a time zone or typo is more likely than a real flight. */
const MAX_FLIGHT_SECONDS = 48 * 3600;

/** Block times outside this speed band get a warning: faster than 1,100 km/h or slower than 300 km/h + 2 h. */
const FASTEST_KMH = 1100;
const SLOWEST_KMH = 300;
const SLOW_ALLOWANCE_SECONDS = 2 * 3600;

const durationText = (seconds: number) => {
  const mins = Math.round(seconds / 60);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h === 0 ? `${m} min` : m === 0 ? `${h} h` : `${h} h ${m} min`;
};

const norm = (s: string) => s.trim().toLowerCase();
const text = (v: string | undefined) => {
  const t = (v ?? "").trim();
  return t === "" ? null : t;
};
const preservedText = (v: string | undefined) => (v == null || v.trim() === "" ? null : v);

const FORMULA_PREFIX = /^[\s]*[=+\-@]/u;

/**
 * Prefix spreadsheet formula-looking cells with an apostrophe. Existing leading apostrophes are
 * doubled so the import can reverse this without changing the original user text.
 */
function protectSpreadsheetValue(value: string): string {
  if (value.startsWith("'") || FORMULA_PREFIX.test(value)) return `'${value}`;
  return value;
}

function restoreSpreadsheetValue(value: string): string {
  if (value.startsWith("''")) return value.slice(1);
  if (value.startsWith("'") && FORMULA_PREFIX.test(value.slice(1))) return value.slice(1);
  return value;
}

/** RFC 4180-style output with stable CRLF rows and reversible spreadsheet-formula protection. */
export function stringifyCsv(
  headers: readonly string[],
  rows: readonly (readonly (string | null)[])[],
) {
  const encode = (value: string | null) => {
    if (value == null) return "";
    const safe = protectSpreadsheetValue(value);
    return /[",\r\n]|^\s|\s$/u.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
  };
  return [headers.map(encode).join(","), ...rows.map((row) => row.map(encode).join(","))].join(
    "\r\n",
  );
}

/** Formats epoch seconds as a UTC timestamp with second precision. */
export function formatUtcTimestamp(epochSeconds: number | null): string | null {
  if (epochSeconds == null) return null;
  if (!Number.isFinite(epochSeconds)) {
    throw new RangeError("Timestamp must be a finite epoch-second value.");
  }
  const date = new Date(Math.floor(epochSeconds) * 1000);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError("Timestamp is outside the supported epoch-second range.");
  }
  return `${date.toISOString().slice(0, 19)}Z`;
}

/** Serializes rows using the stable, versioned Jetward v1 CSV contract. */
export function serializeJetwardCsv(rows: readonly JetwardCsvExportRow[]): string {
  const cells = rows.map((row) => [
    JETWARD_CSV_VERSION,
    row.date,
    row.airline,
    row.flight,
    row.from,
    row.to,
    row.depTerminal ?? null,
    row.depGate ?? null,
    row.arrTerminal ?? null,
    row.arrGate ?? null,
    row.cancelled ? "true" : "false",
    row.divertedTo ?? null,
    formatUtcTimestamp(row.gateDepartureScheduled ?? null),
    formatUtcTimestamp(row.gateDepartureActual ?? null),
    formatUtcTimestamp(row.takeOffScheduled ?? null),
    formatUtcTimestamp(row.takeOffActual ?? null),
    formatUtcTimestamp(row.landingScheduled ?? null),
    formatUtcTimestamp(row.landingActual ?? null),
    formatUtcTimestamp(row.gateArrivalScheduled ?? null),
    formatUtcTimestamp(row.gateArrivalActual ?? null),
    row.aircraftType ?? null,
    row.tail ?? null,
    row.pnr ?? null,
    row.seat ?? null,
    row.cabin ?? null,
    row.reason ?? null,
    row.notes ?? null,
  ]);
  return stringifyCsv(JETWARD_CSV_COLUMNS, cells);
}

/** Parses an airport-local "YYYY-MM-DDTHH:MM[:SS]" (or with an offset/Z, which is then absolute). */
function localToUtc(value: string, tz: string): number | { error: string } {
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)(Z|[+-]\d{2}:?\d{2})?$/.exec(value);
  if (!m) return { error: `"${value}" is not a date and time` };
  const [, date, time, zone] = m as unknown as [string, string, string, string | undefined];
  const [h, mi, seconds] = time.split(":").map(Number);
  if (!isIsoDate(date) || (h ?? 0) > 23 || (mi ?? 0) > 59 || (seconds ?? 0) > 59) {
    return { error: `"${value}" is not a valid date and time` };
  }
  if (zone) {
    const ms = Date.parse(`${date}T${time.length === 5 ? `${time}:00` : time}${zone}`);
    return Number.isNaN(ms) ? { error: `"${value}" is not a valid date and time` } : ms / 1000;
  }
  const t = zonedToUtcStrict(date, time, tz);
  return t ?? { error: `${value} never happened at the airport (clocks skipped forward)` };
}

/** Flight number without leading zeros: "0812" → "812", "12A" stays. */
const cleanNumber = (raw: string) =>
  raw
    .trim()
    .toUpperCase()
    .replace(/^0+(?=\d)/, "");

export function mapImportCsv(
  csv: string,
  deps: MapDeps,
  options: { maxRows?: number } = {},
): CsvMapping {
  const warnings: RowWarning[] = [];
  let table: string[][];
  try {
    table = parseCsv(csv, options.maxRows == null ? undefined : options.maxRows + 1);
  } catch (e) {
    if (e instanceof CsvRowLimitError) {
      throw new ImportFormatError(
        "The file contains too many logical records.",
        Math.max(0, e.rowCount - 1),
      );
    }
    throw new ImportFormatError(e instanceof Error ? e.message : "The file could not be read.");
  }
  const header = table[0];
  if (!header) throw new ImportFormatError("The file is empty.");
  const names = header.map((h) => h.trim());
  const index = new Map(names.map((n, i) => [norm(n), i]));
  const versionColumn =
    index.get(norm(JETWARD_CSV_VERSION_COLUMN)) ?? index.get(norm(LEGACY_CSV_VERSION_COLUMN));
  const source: ImportSource =
    versionColumn != null ? "csv" : index.has(norm("Flight Flighty ID")) ? "flighty" : "csv";
  const missing = REQUIRED.filter((c) => !index.has(norm(c)));
  if (missing.length > 0) {
    throw new ImportFormatError(
      `This does not look like a supported flight CSV (missing columns: ${missing.join(", ")}).`,
      Math.max(0, table.length - 1),
    );
  }

  const mapRow = (
    cells: string[],
    line: number,
  ): { flight: MappedFlight } | { error: RowError } => {
    const raw: Record<string, string> = {};
    names.forEach((n, c) => {
      const value = cells[c] ?? "";
      raw[n] = versionColumn == null ? value : restoreSpreadsheetValue(value);
    });
    const get = (col: string) => text(raw[names[index.get(norm(col)) ?? -1] ?? ""]);
    const icao = (get("Airline") ?? "").toUpperCase();
    const number = cleanNumber(get("Flight") ?? "");
    const label = `${icao || "?"} ${number || "?"} ${get("From") ?? "?"}-${get("To") ?? "?"} ${get("Date") ?? "?"}`;
    const fail = (message: string) => ({ error: { line, label, message } });

    if (versionColumn != null) {
      const version = (cells[versionColumn] ?? "").trim();
      if (version !== JETWARD_CSV_VERSION) {
        throw new ImportFormatError(
          `Unsupported Jetward CSV version "${version || "(blank)"}" on row ${line}.`,
          Math.max(0, table.length - 1),
        );
      }
    }
    if (!icao) return fail("no airline code");
    if (!number || !/^\d{1,4}[A-Z]?$/.test(number)) return fail("no usable flight number");
    const carrier = deps.iataFromIcao(icao) ?? (/^[A-Z0-9]{2}$/.test(icao) ? icao : null);
    if (!carrier) return fail(`airline code ${icao} is not in our airline list`);
    // The column holds an ICAO or an IATA code; never store an IATA code as an ICAO one.
    const carrierIcao = /^[A-Z0-9]{3}$/.test(icao) ? icao : deps.icaoFromIata(icao);
    const depDate = get("Date") ?? "";
    if (!isIsoDate(depDate)) return fail("the date is missing or not YYYY-MM-DD");
    const fromCode = (get("From") ?? "").toUpperCase();
    const toCode = (get("To") ?? "").toUpperCase();
    const origin = deps.airport(fromCode);
    const dest = deps.airport(toCode);
    if (!origin) return fail(`airport ${fromCode || "(blank)"} is not in our airport list`);
    if (!dest) return fail(`airport ${toCode || "(blank)"} is not in our airport list`);

    const when = (col: string, tz: string, which: string): number | null | { error: string } => {
      const v = get(col);
      if (v == null) return null;
      const t = localToUtc(v, tz);
      return typeof t === "number" ? t : { error: `${which}: ${t.error}` };
    };
    const slots = {
      depSched: when("Gate Departure (Scheduled)", origin.tz, "scheduled departure"),
      depAct: when("Gate Departure (Actual)", origin.tz, "actual departure"),
      arrSched: when("Gate Arrival (Scheduled)", dest.tz, "scheduled arrival"),
      arrAct: when("Gate Arrival (Actual)", dest.tz, "actual arrival"),
      rwyDepSched: when("Take off (Scheduled)", origin.tz, "scheduled take-off"),
      rwyDepAct: when("Take off (Actual)", origin.tz, "actual take-off"),
      rwyArrSched: when("Landing (Scheduled)", dest.tz, "scheduled landing"),
      rwyArrAct: when("Landing (Actual)", dest.tz, "actual landing"),
    };
    for (const v of Object.values(slots)) {
      if (v != null && typeof v === "object") return fail(v.error);
    }
    const t = slots as Record<keyof typeof slots, number | null>;

    const dep = t.depSched ?? t.depAct ?? t.rwyDepSched ?? t.rwyDepAct;
    if (dep == null) return fail("no departure time");
    const km =
      origin.lat != null && origin.lon != null && dest.lat != null && dest.lon != null
        ? Math.round(
            distanceKm({ lat: origin.lat, lon: origin.lon }, { lat: dest.lat, lon: dest.lon }),
          )
        : null;
    let arr = t.arrSched ?? t.arrAct ?? t.rwyArrSched ?? t.rwyArrAct;
    let arrivalEstimated = false;
    if (arr == null) {
      // A flight without an arrival time (rare): 30 min on the ground plus the distance at 800 km/h.
      arr = dep + 1800 + Math.round(((km ?? 0) / 800) * 3600);
      arrivalEstimated = true;
    }
    if (arr <= dep) return fail("the arrival is not after the departure");
    if (arr - dep > MAX_FLIGHT_SECONDS) return fail("the flight would last more than 48 hours");

    // A block time no aircraft could fly (or one that a typo or time zone slip likely made).
    if (km != null && !arrivalEstimated) {
      const block = arr - dep;
      if (block < (km / FASTEST_KMH) * 3600) {
        warnings.push({
          line,
          label,
          message: `block time ${durationText(block)} is too short for ${km} km`,
        });
      } else if (block > (km / SLOWEST_KMH) * 3600 + SLOW_ALLOWANCE_SECONDS) {
        warnings.push({
          line,
          label,
          message: `block time ${durationText(block)} is very long for ${km} km`,
        });
      }
    }

    const canceled = (get("Canceled") ?? "").toLowerCase() === "true";
    return {
      flight: {
        line,
        label,
        sourceId: get("Flight Flighty ID"),
        carrier,
        carrierIcao,
        number,
        depDate,
        origin,
        dest,
        distanceKm: km,
        depSched: dep,
        depAct: t.depAct,
        arrSched: arr,
        arrAct: t.arrAct,
        rwyDepSched: t.rwyDepSched,
        rwyDepAct: t.rwyDepAct,
        rwyArrSched: t.rwyArrSched,
        rwyArrAct: t.rwyArrAct,
        depTerminal: get("Dep Terminal"),
        depGate: get("Dep Gate"),
        arrTerminal: get("Arr Terminal"),
        arrGate: get("Arr Gate"),
        aircraftType: get("Aircraft Type Name"),
        tail: get("Tail Number"),
        seat: get("Seat"),
        cabin: get("Cabin Class"),
        reason: preservedText(raw[names[index.get(norm("Flight Reason")) ?? -1] ?? ""]),
        notes: preservedText(raw[names[index.get(norm("Notes")) ?? -1] ?? ""]),
        pnr: get("PNR"),
        cancelled: canceled,
        divertedTo: get("Diverted To")?.toUpperCase() ?? null,
        arrivalEstimated,
        raw,
      },
    };
  };
  const flights: MappedFlight[] = [];
  const errors: RowError[] = [];
  table.slice(1).forEach((cells, i) => {
    const r = mapRow(cells, i + 2);
    if ("flight" in r) flights.push(r.flight);
    else errors.push(r.error);
  });
  return { source, flights, errors, warnings, rowCount: Math.max(0, table.length - 1) };
}

/** Backwards-compatible name used by the one-time Flighty import script. */
export const mapFlightyCsv = mapImportCsv;

// ---- Dedupe and classification ----

/** What the user already has, as read from the database. */
export interface ExistingFlights {
  /** `user_flight.import_source_id` values. */
  sourceIds: Set<string>;
  /** canonical-key form (carrier + number + date + origin) of every flight, incl. codeshare labels. */
  keys: Set<string>;
}

export const flightKey = (f: Pick<MappedFlight, "carrier" | "number" | "depDate" | "origin">) =>
  canonicalKey(f.carrier, f.number, f.depDate, f.origin.iata);

export type SkipReason = "already_imported" | "already_in_log" | "repeated_in_file";

export interface PlanEntry {
  kind: "past" | "upcoming";
  flight: MappedFlight;
}

export interface Plan {
  entries: PlanEntry[];
  skipped: { line: number; label: string; reason: SkipReason }[];
}

/**
 * Dedupes on the Flighty id, else (date, airline, number, origin), against the user's flights and
 * within the file, then sorts each row: past (a completed or cancelled flight, logged) or upcoming
 * (not yet arrived: tracked like an added flight).
 */
export function planImport(flights: MappedFlight[], existing: ExistingFlights, now: number): Plan {
  const seenIds = new Set<string>();
  const seenKeys = new Set<string>();
  const plan: Plan = { entries: [], skipped: [] };
  for (const f of flights) {
    const key = flightKey(f);
    const skip = (reason: SkipReason) =>
      plan.skipped.push({ line: f.line, label: f.label, reason });
    if (f.sourceId != null) {
      if (existing.sourceIds.has(f.sourceId)) {
        skip("already_imported");
        continue;
      }
      if (seenIds.has(f.sourceId)) {
        skip("repeated_in_file");
        continue;
      }
    } else if (seenKeys.has(key)) {
      skip("repeated_in_file");
      continue;
    }
    // The Flighty id identifies a row, but a flight added in the app by hand also counts.
    if (existing.keys.has(key)) {
      skip("already_in_log");
      continue;
    }
    if (f.sourceId != null) seenIds.add(f.sourceId);
    seenKeys.add(key);
    const over = f.cancelled || f.arrAct != null || f.rwyArrAct != null || f.arrSched <= now;
    plan.entries.push({ kind: over ? "past" : "upcoming", flight: f });
  }
  return plan;
}
