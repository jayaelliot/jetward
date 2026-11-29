import {
  type AirportLookup,
  type AirportRow,
  airportLookupFromRows,
  computePassport,
  type PassportFlight,
} from "@jetward/core";
import type { Env } from "../env.ts";
import { adsbOf, type FlightRow, stateOf } from "../flights/service.ts";
import type { Db } from "../lib/db.ts";

/*
 * "New stamp" on the landed push. The worker runs the same Passport code as
 * the app over the traveller's flights, with this flight's fresh row in place of the stored one,
 * and asks whether this landing earned a stamp. Exact by construction: the push says "new
 * stamp" only when the booklet will show one.
 *
 * Costs: one D1 query per traveller on a landing, plus one fetch of the airport bundle from the
 * static assets per isolate (kept in memory after that).
 */

let lookup: AirportLookup | null = null;

export async function airports(env: Env, db: Db): Promise<AirportLookup | null> {
  if (lookup) return lookup;
  if (!db.meter.fits(1)) return null;
  db.meter.spend(1); // the assets fetch
  try {
    const res = await env.ASSETS.fetch("https://assets.local/ref/airports.json");
    if (!res.ok) return null;
    lookup = airportLookupFromRows((await res.json()) as AirportRow[]);
    return lookup;
  } catch {
    return null;
  }
}

export function passportFlightOf(r: FlightRow): PassportFlight {
  const a = adsbOf(r);
  return {
    id: r.id,
    carrier: r.operating_carrier,
    depDate: r.dep_date,
    origin: { iata: r.origin_iata, tz: r.origin_tz, lat: r.origin_lat, lon: r.origin_lon },
    dest: { iata: r.dest_iata, tz: r.dest_tz, lat: r.dest_lat, lon: r.dest_lon },
    state: stateOf(r),
    divertedTo: r.diverted_to,
    distanceKm: r.distance_km,
    adsb:
      a.takeoffAt || a.landedAt || a.lastFix
        ? {
            takeoffAt: a.takeoffAt ?? null,
            landedAt: a.landedAt ?? null,
            lastFix: a.lastFix ?? null,
          }
        : null,
    role: "traveller",
  };
}

const regionNames = (() => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" });
  } catch {
    return null;
  }
})();

export function countryName(code: string): string {
  try {
    return regionNames?.of(code) ?? code;
  } catch {
    return code;
  }
}

/** Pure: the stamp `flightId` earned, as a country code, or null. */
export function stampOf(
  flights: readonly PassportFlight[],
  flightId: string,
  air: AirportLookup,
  now: number,
  homeAirport: string | null,
): string | null {
  const p = computePassport(flights, air, now, { homeAirport });
  return p.stamps.find((s) => s.flightId === flightId)?.country ?? null;
}

/**
 * "New stamp: Japan" when this landing gave `userId` a stamp, else null. Best effort: no room
 * on the meter, or no airport bundle, and the push simply goes without it.
 */
export async function newStampLine(
  env: Env,
  db: Db,
  userId: string,
  flight: FlightRow,
  homeAirport: string | null,
  now: number,
): Promise<string | null> {
  if (!db.meter.fits(2)) return null;
  const air = await airports(env, db);
  if (!air) return null;
  const rows = await db.all<FlightRow>(
    `SELECT f.* FROM user_flight uf JOIN flight f ON f.id = uf.flight_id
     WHERE uf.user_id = ? AND uf.role = 'traveller' AND f.id != ?`,
    userId,
    flight.id,
  );
  const flights = [...rows, flight].map(passportFlightOf);
  const code = stampOf(flights, flight.id, air, now, homeAirport);
  return code ? `New stamp: ${countryName(code)}` : null;
}
