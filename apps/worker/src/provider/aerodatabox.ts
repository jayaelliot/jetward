import type { FlightStatus, TimeTriple } from "@jetward/core";
import type {
  FlightProvider,
  ProviderAirport,
  ProviderError,
  ProviderFlight,
  ProviderResult,
} from "./types.ts";

/**
 * AeroDataBox adapter, RapidAPI gateway.
 *
 * Sources (read 2026-11-07):
 * - OpenAPI spec for RapidAPI, v1.15.4.0: https://doc.aerodatabox.com/docs/openapi-rapidapi-v1.json
 *   (server https://aerodatabox.p.rapidapi.com/, headers X-RapidAPI-Key + X-RapidAPI-Host)
 * - Docs landing: https://doc.aerodatabox.com/
 * - Pricing / tiers: https://aerodatabox.com/pricing/
 * - Coverage notes: https://aerodatabox.com/data-coverage/
 *
 * ENDPOINTS
 * - lookup:         GET /flights/number/{KL1001}/{YYYY-MM-DD}?dateLocalRole=Departure
 *                   "Flight Status (single day)", TIER 2.
 * - byRegistration: the SAME single-day endpoint with searchBy=reg:
 *                   GET /flights/reg/{PH-EXA}/{YYYY-MM-DD}  (role left at the default `Both`).
 *                   The spec has no registration + time-window endpoint. The date-range variant
 *                   (/flights/{searchBy}/{searchParam}/{from}/{to}) is TIER 3 and takes dates
 *                   only, so we call the Tier 2 single-day endpoint once per UTC date the window
 *                   touches and filter by overlap with [fromUtc, toUtc]. Known edge: a flight
 *                   whose local departure AND arrival dates both differ from the UTC dates of
 *                   the window (e.g. 23:00Z departure from UTC+10) can be missed.
 * - We never send withAircraftImage / withLocation / withFlightPlan (flight plan may bill x2).
 *
 * UNITS (https://aerodatabox.com/pricing/, "Tier 1 = 1, Tier 2 = 2, Tier 3 = 6 units per
 * request"; RapidAPI Basic = 400 units/month free, 1 req/s). A response carries no unit count
 * that I could find in the spec (UNVERIFIED for RapidAPI response headers), so `units` is the
 * static tier cost. Whether 204/errors are billed is UNVERIFIED (neither the pricing page nor
 * the FAQ says); we charge the tier cost on 200/204 (conservative for the budget) and 0 on
 * auth / rate-limit / quota / 5xx / network failures.
 *
 * STATUS MAPPING (FlightStatus enum from the spec: Unknown, Expected, EnRoute, CheckIn,
 * Boarding, GateClosed, Departed, Delayed, Approaching, Arrived, Canceled, Diverted,
 * CanceledUncertain)
 * - Unknown / Expected / CheckIn / Boarding / GateClosed / Delayed -> scheduled
 * - Departed / EnRoute / Approaching                               -> departed
 * - Arrived -> arrived if a GATE arrival actual exists, else landed (runway only)
 * - Canceled / CanceledUncertain -> cancelled   (CanceledUncertain: "may be cancelled"; we
 *   follow the brief and treat it as cancelled, the poller can re-check)
 * - Diverted -> diverted. The schema has no field for the diversion airport, so
 *   `divertedTo` is always null (UNVERIFIED whether arrival.airport is rewritten by the API).
 *
 * TIME MAPPING. Per movement (departure / arrival) the contract has:
 *   scheduledTime  planned time. We treat it as the GATE time (off-block / on-block).
 *   revisedTime    "Actual / estimated time ... If runwayTime is specified and not equal to this
 *                  field, this field stands for the time of departure/arrival to the gate.
 *                  Otherwise, it may either be time at the gate or on the runway."
 *   runwayTime     "Actual / estimated time on the runway" (take-off / landing).
 *   quality[]      Basic | Live | Approximate. Per the coverage page, airports with only
 *                  schedule data keep revised == planned and status Unknown; the live feed
 *                  adds revised times "always" and runway times only "rarely/sometimes".
 * Rules:
 *   1. runwayTime present and != revisedTime -> revisedTime is gate, runwayTime is runway.
 *   2. runwayTime present and == revisedTime -> only a runway time is known: runway only, no
 *      gate time (so an Arrived flight becomes `landed`, not `arrived`).
 *   3. runwayTime absent -> revisedTime is treated as the gate time (the ambiguous case; for a
 *      departed flight it may really be wheels-up, which the poller can overwrite later with
 *      ADS-B runway actuals).
 *   4. A revised time is an ACTUAL when the event has happened according to status:
 *        departure: status in Departed, EnRoute, Approaching, Arrived, Diverted
 *        arrival:   status Arrived
 *      otherwise it is an ESTIMATE. Cancelled flights get neither (only `scheduled`).
 *      A diverted flight's planned arrival never happens, so it gets no arrival estimate/actual.
 *   5. If the movement has no "Live" quality and revised == scheduled for a future event, the
 *      revised time is a copy of the plan, not a prediction: no estimate is emitted. A
 *      different revised time is trusted whatever the flags say.
 *   `predictedTime` (experimental, historical model) is ignored on purpose.
 *
 * CODESHARES. The response for a marketing number has codeshareStatus IsCodeshared and
 * `number` = the marketing number; there is NO field naming the operating flight. We set
 * `marketedAs` from the entry, keep carrier/number of the entry as operatingCarrier/
 * flightNumber (best effort: they are the MARKETING values then) and put the callsign's 3-letter
 * ICAO prefix (the real operator) into `airlineIcao`. Callers must treat marketedAs != null as
 * "operator unresolved". In byRegistration results, codeshare entries that duplicate an
 * operating leg are dropped.
 *
 * ERRORS: 404/204/451/empty list -> not_found, 400 -> bad_request, 401/403 -> auth,
 * 429 -> rate_limited (quota if the body mentions an exceeded monthly quota; the exact RapidAPI
 * wording is UNVERIFIED), 5xx -> server, fetch throw -> network. No retries here.
 * The API key only ever appears in the request headers, never in `endpoint` or `raw`.
 */

const HOST = "aerodatabox.p.rapidapi.com";
const BASE = `https://${HOST}`;

/** Tier 2 = 2 units per call (pricing page above). byRegistration is 2 units per UTC date queried. */
const UNIT_COST = { lookup: 2, byRegistration: 2 } as const;

/** Most UTC dates one byRegistration window may touch (bounds the unit spend). */
const MAX_REG_DATES = 3;

/** The UTC dates (YYYY-MM-DD) a window touches, one byRegistration request each. */
function utcDates(fromUtc: number, toUtc: number): string[] {
  const dates: string[] = [];
  for (let d = Math.floor(fromUtc / 86400); d <= Math.floor(toUtc / 86400); d++) {
    dates.push(new Date(d * 86_400_000).toISOString().slice(0, 10));
  }
  return dates;
}

// ---- Response shapes (only what we read; everything optional/nullable) -------------------------

interface AdbDateTime {
  utc?: string | null;
  local?: string | null;
}
interface AdbAirport {
  icao?: string | null;
  iata?: string | null;
  shortName?: string | null;
  fullName?: string | null;
  location?: { lat?: number | null; lon?: number | null } | null;
  timeZone?: string | null;
}
interface AdbMovement {
  airport?: AdbAirport | null;
  scheduledTime?: AdbDateTime | null;
  revisedTime?: AdbDateTime | null;
  runwayTime?: AdbDateTime | null;
  terminal?: string | null;
  gate?: string | null;
  baggageBelt?: string | null;
  quality?: string[] | null;
}
interface AdbFlight {
  number?: string | null;
  callSign?: string | null;
  status?: string | null;
  codeshareStatus?: string | null;
  greatCircleDistance?: { km?: number | null } | null;
  departure?: AdbMovement | null;
  arrival?: AdbMovement | null;
  aircraft?: { reg?: string | null; model?: string | null } | null;
  airline?: { iata?: string | null; icao?: string | null } | null;
}

// ---- Small helpers -----------------------------------------------------------------------------

const clean = (s: string | null | undefined): string | null => {
  const v = s?.trim();
  return v ? v : null;
};

const UTC_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?$/;

/** "2026-12-01 07:30Z" (documented form) or ISO with offset -> UTC epoch seconds. */
export function parseAdbTime(v: string | null | undefined): number | null {
  const m = v ? UTC_RE.exec(v.trim()) : null;
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  let ms = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s ?? 0));
  if (z && z !== "Z") {
    const sign = z.startsWith("-") ? -1 : 1;
    const digits = z.slice(1).replace(":", "");
    const off = Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4));
    ms -= sign * off * 60_000;
  }
  return Math.floor(ms / 1000);
}

const instant = (dt: AdbDateTime | null | undefined): number | null => parseAdbTime(dt?.utc);

/** "KL 1521", "U2 0123", "KL1521" -> { carrier, number } with leading zeros removed. */
export function splitFlightNumber(
  raw: string | null | undefined,
): { carrier: string; number: string } | null {
  const s = raw?.trim().toUpperCase();
  if (!s) return null;
  const m =
    /^([A-Z0-9]{2,3})\s+0*(\d{1,4}[A-Z]?)$/.exec(s) ?? /^([A-Z0-9]{2})0*(\d{1,4}[A-Z]?)$/.exec(s);
  return m?.[1] && m[2] ? { carrier: m[1], number: m[2] } : null;
}

function isoDateInZone(epochSec: number, tz: string): string | null {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(epochSec * 1000));
  } catch {
    return null;
  }
}

function mapAirport(a: AdbAirport | null | undefined): ProviderAirport | null {
  const iata = clean(a?.iata);
  const icao = clean(a?.icao);
  if (!a || (!iata && !icao)) return null;
  return {
    iata: (iata ?? icao) as string,
    icao,
    name: clean(a.fullName) ?? clean(a.shortName),
    // The schema marks timeZone optional; "UTC" is a last-resort placeholder, not a guess at the zone.
    tz: clean(a.timeZone) ?? "UTC",
    lat: a.location?.lat ?? null,
    lon: a.location?.lon ?? null,
  };
}

const SCHEDULED_STATUSES = new Set([
  "Unknown",
  "Expected",
  "CheckIn",
  "Boarding",
  "GateClosed",
  "Delayed",
]);
const AIRBORNE_STATUSES = new Set(["Departed", "EnRoute", "Approaching"]);

interface MovementTimes {
  gate: TimeTriple;
  rwy: TimeTriple;
}

/** See the TIME MAPPING comment block above (rules 1-5). */
function mapMovement(
  m: AdbMovement | null | undefined,
  adbStatus: string,
  kind: "dep" | "arr",
): MovementTimes {
  const scheduled = instant(m?.scheduledTime);
  const revised = instant(m?.revisedTime);
  const runway = instant(m?.runwayTime);
  const gate: TimeTriple = { scheduled };
  const rwy: TimeTriple = {};
  if (adbStatus === "Canceled" || adbStatus === "CanceledUncertain") return { gate, rwy };
  if (kind === "arr" && adbStatus === "Diverted") return { gate, rwy };

  const happened =
    kind === "dep"
      ? AIRBORNE_STATUSES.has(adbStatus) || adbStatus === "Arrived" || adbStatus === "Diverted"
      : adbStatus === "Arrived";
  const key = happened ? "actual" : "estimated";

  let gateTime: number | null = null;
  let rwyTime: number | null = null;
  if (runway != null) {
    rwyTime = runway;
    if (revised != null && revised !== runway) gateTime = revised;
  } else {
    gateTime = revised;
  }

  const live = m?.quality?.includes("Live") ?? false;
  const planCopy = !live && !happened && gateTime != null && gateTime === scheduled;
  if (gateTime != null && !planCopy) gate[key] = gateTime;
  if (rwyTime != null) rwy[key] = rwyTime;
  return { gate, rwy };
}

function mapStatus(adbStatus: string, gateArrActual: number | null | undefined): FlightStatus {
  if (SCHEDULED_STATUSES.has(adbStatus)) return "scheduled";
  if (AIRBORNE_STATUSES.has(adbStatus)) return "departed";
  if (adbStatus === "Arrived") return gateArrActual != null ? "arrived" : "landed";
  if (adbStatus === "Canceled" || adbStatus === "CanceledUncertain") return "cancelled";
  if (adbStatus === "Diverted") return "diverted";
  return "unknown";
}

function mapFlight(f: AdbFlight): ProviderFlight | null {
  const origin = mapAirport(f.departure?.airport);
  const dest = mapAirport(f.arrival?.airport);
  if (!origin || !dest) return null; // partial data: the API may omit one side

  const adbStatus = f.status ?? "Unknown";
  const dep = mapMovement(f.departure, adbStatus, "dep");
  const arr = mapMovement(f.arrival, adbStatus, "arr");

  const num = splitFlightNumber(f.number);
  const airlineIata = clean(f.airline?.iata);
  const carrier = num?.carrier ?? airlineIata;
  const number = num?.number ?? clean(f.number)?.replace(/\D+/g, "").replace(/^0+/, "");
  if (!carrier || !number) return null;

  const callsign = clean(f.callSign);
  const codeshared = f.codeshareStatus === "IsCodeshared";
  const callsignPrefix =
    callsign && /^[A-Z]{3}\d/.test(callsign.toUpperCase())
      ? callsign.slice(0, 3).toUpperCase()
      : null;
  const airlineIcao = codeshared
    ? (callsignPrefix ?? clean(f.airline?.icao))
    : (clean(f.airline?.icao) ?? callsignPrefix);

  const depLocal = f.departure?.scheduledTime?.local ?? f.departure?.revisedTime?.local ?? null;
  const depUtc = dep.gate.scheduled ?? instant(f.departure?.revisedTime);
  const depDate =
    (depLocal && /^\d{4}-\d{2}-\d{2}/.test(depLocal) ? depLocal.slice(0, 10) : null) ??
    (depUtc != null ? isoDateInZone(depUtc, origin.tz) : null);
  if (!depDate) return null;

  return {
    operatingCarrier: carrier,
    flightNumber: number,
    airlineIcao,
    callsign,
    marketedAs: codeshared ? { carrier, number } : null,
    depDate,
    origin,
    dest,
    state: {
      status: mapStatus(adbStatus, arr.gate.actual),
      times: { gateDep: dep.gate, gateArr: arr.gate, rwyDep: dep.rwy, rwyArr: arr.rwy },
      depTerminal: clean(f.departure?.terminal),
      depGate: clean(f.departure?.gate),
      arrTerminal: clean(f.arrival?.terminal),
      arrGate: clean(f.arrival?.gate),
      arrBelt: clean(f.arrival?.baggageBelt),
      aircraftType: clean(f.aircraft?.model),
      tail: clean(f.aircraft?.reg)?.toUpperCase() ?? null,
    },
    divertedTo: null,
    distanceKm: f.greatCircleDistance?.km ?? null,
  };
}

// ---- HTTP --------------------------------------------------------------------------------------

type Raw =
  | {
      ok: true;
      flights: AdbFlight[];
      status: number;
      units: number;
      ms: number;
      endpoint: string;
      raw: string;
    }
  | {
      ok: false;
      error: ProviderError;
      status: number | null;
      units: number;
      ms: number;
      endpoint: string;
      raw: string | null;
    };

const QUOTA_RE =
  /monthly\s+quota|quota\s+(?:has\s+been\s+)?exceeded|exceeded\s+the\s+(?:monthly\s+)?quota/i;

function classify(status: number, body: string): ProviderError {
  if (status === 429) return QUOTA_RE.test(body) ? "quota" : "rate_limited";
  if (status === 401 || status === 403) return "auth";
  if (status === 404 || status === 451) return "not_found";
  if (status >= 500) return "server";
  return "bad_request";
}

export function createAeroDataBox(opts: {
  apiKey: string;
  fetchFn?: typeof fetch;
  userAgent?: string;
}): FlightProvider {
  const doFetch = opts.fetchFn ?? ((input, init) => fetch(input, init));

  async function call(path: string, query: string, cost: number): Promise<Raw> {
    // Only path + query: no host, no key.
    const endpoint = query ? `${path}?${query}` : path;
    const headers: Record<string, string> = {
      "X-RapidAPI-Key": opts.apiKey,
      "X-RapidAPI-Host": HOST,
      Accept: "application/json",
    };
    if (opts.userAgent) headers["User-Agent"] = opts.userAgent;

    const t0 = Date.now();
    let res: Response;
    let text: string;
    try {
      res = await doFetch(`${BASE}${endpoint}`, { method: "GET", headers });
      text = await res.text();
    } catch {
      return {
        ok: false,
        error: "network",
        status: null,
        units: 0,
        ms: Date.now() - t0,
        endpoint,
        raw: null,
      };
    }
    const ms = Date.now() - t0;
    const status = res.status;
    if (status === 204) {
      return {
        ok: false,
        error: "not_found",
        status,
        units: cost,
        ms,
        endpoint,
        raw: text || null,
      };
    }
    if (status < 200 || status >= 300) {
      const error = classify(status, text);
      // 404/451 are answered by the API itself, so assume they were metered; gateway-level errors are not.
      return {
        ok: false,
        error,
        status,
        units: error === "not_found" ? cost : 0,
        ms,
        endpoint,
        raw: text || null,
      };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, error: "server", status, units: cost, ms, endpoint, raw: text };
    }
    if (!Array.isArray(parsed)) {
      return { ok: false, error: "server", status, units: cost, ms, endpoint, raw: text };
    }
    return {
      ok: true,
      flights: parsed as AdbFlight[],
      status,
      units: cost,
      ms,
      endpoint,
      raw: text,
    };
  }

  const pickKey = (f: ProviderFlight) =>
    `${f.origin.iata}>${f.dest.iata}@${f.state.times.gateDep.scheduled ?? f.state.times.rwyDep.scheduled ?? f.depDate}`;

  const depSort = (f: ProviderFlight) =>
    f.state.times.gateDep.actual ??
    f.state.times.rwyDep.actual ??
    f.state.times.gateDep.estimated ??
    f.state.times.gateDep.scheduled ??
    0;

  return {
    name: "aerodatabox",
    unitCost: UNIT_COST,

    async lookup(carrier, number, depDate) {
      const q = `${carrier}${number}`.toUpperCase().replace(/[^A-Z0-9]/g, "");
      if (!q || q.length > 10 || !/^\d{4}-\d{2}-\d{2}$/.test(depDate)) {
        return {
          ok: false,
          error: "bad_request",
          status: null,
          units: 0,
          ms: 0,
          endpoint: "",
          raw: null,
        };
      }
      const r = await call(
        `/flights/number/${q}/${depDate}`,
        "dateLocalRole=Departure",
        UNIT_COST.lookup,
      );
      if (!r.ok) return r;
      const flights = r.flights.map(mapFlight).filter((f): f is ProviderFlight => f !== null);
      if (flights.length === 0) {
        return {
          ok: false,
          error: "not_found",
          status: r.status,
          units: r.units,
          ms: r.ms,
          endpoint: r.endpoint,
          raw: r.raw,
        };
      }
      flights.sort((a, b) => depSort(a) - depSort(b));
      return {
        ok: true,
        data: flights,
        status: r.status,
        units: r.units,
        ms: r.ms,
        endpoint: r.endpoint,
        raw: r.raw,
      };
    },

    byRegistrationRequests(fromUtc, toUtc) {
      // One single-day request per UTC date; a longer window is refused without a request.
      const n = utcDates(fromUtc, toUtc).length;
      return n > MAX_REG_DATES ? 0 : n;
    },

    async byRegistration(registration, fromUtc, toUtc) {
      const reg = registration.toUpperCase().replace(/[^A-Z0-9-]/g, "");
      const bad = (): ProviderResult<ProviderFlight[]> => ({
        ok: false,
        error: "bad_request",
        status: null,
        units: 0,
        ms: 0,
        endpoint: "",
        raw: null,
      });
      if (!reg || reg.length > 10 || !(toUtc >= fromUtc)) return bad();
      const dates = utcDates(fromUtc, toUtc);
      if (dates.length > MAX_REG_DATES) return bad();

      const all: ProviderFlight[] = [];
      const raws: string[] = [];
      const endpoints: string[] = [];
      let units = 0;
      let ms = 0;
      let lastStatus = 200;
      for (const date of dates) {
        const r = await call(`/flights/reg/${reg}/${date}`, "", UNIT_COST.byRegistration);
        ms += r.ms;
        units += r.units;
        endpoints.push(r.endpoint);
        lastStatus = r.status ?? lastStatus;
        if (!r.ok) {
          // An empty day is normal for an aircraft; any other failure aborts the whole lookup.
          if (r.error === "not_found") {
            if (r.raw) raws.push(r.raw);
            continue;
          }
          return { ...r, units, ms, endpoint: endpoints.join(", "), raw: r.raw };
        }
        raws.push(r.raw);
        for (const f of r.flights) {
          const mapped = mapFlight(f);
          if (mapped) all.push(mapped);
        }
      }

      // Same leg may come back twice (operator + codeshares, or from two date queries): keep the operator's.
      const byLeg = new Map<string, ProviderFlight>();
      for (const f of all) {
        const k = pickKey(f);
        const cur = byLeg.get(k);
        if (!cur || (cur.marketedAs && !f.marketedAs)) byLeg.set(k, f);
      }
      // Keep legs overlapping the window: departs before `toUtc` and arrives after `fromUtc`.
      const inWindow = [...byLeg.values()].filter((f) => {
        const t = f.state.times;
        const dep =
          t.gateDep.actual ??
          t.rwyDep.actual ??
          t.gateDep.estimated ??
          t.rwyDep.estimated ??
          t.gateDep.scheduled ??
          null;
        const arr =
          t.gateArr.actual ??
          t.rwyArr.actual ??
          t.gateArr.estimated ??
          t.rwyArr.estimated ??
          t.gateArr.scheduled ??
          null;
        if (dep == null && arr == null) return false;
        return (dep ?? arr ?? 0) <= toUtc && (arr ?? dep ?? 0) >= fromUtc;
      });
      inWindow.sort((a, b) => depSort(a) - depSort(b));
      const endpoint = endpoints.join(", ");
      if (inWindow.length === 0) {
        return {
          ok: false,
          error: "not_found",
          status: lastStatus,
          units,
          ms,
          endpoint,
          raw: raws.join("\n") || null,
        };
      }
      return {
        ok: true,
        data: inWindow,
        status: lastStatus,
        units,
        ms,
        endpoint,
        raw: raws.join("\n"),
      };
    },
  };
}
