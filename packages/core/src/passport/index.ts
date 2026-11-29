/**
 * Passport stats plus the data the route map and the visa-stamp pages need.
 * Pure: no I/O, no clock (`now` is passed in), airports come from an injected
 * lookup. Thresholds: CONFIG.stats
 * and CONFIG.passport.
 *
 * Which flights count: traveller role, not cancelled, completed (status arrived/landed, or past
 * its arrival time). Manual and imported flights count like tracked ones. A diverted flight counts
 * to the airport it actually landed at (`divertedTo`; if that is unknown, the planned destination).
 *
 * Conventions (documented decisions, see):
 *  - Year of a flight = local date of its best gate (else runway) departure in the departure
 *    airport's time zone; `depDate` is only the fallback when a flight has no times at all.
 *  - Route = undirected pair: AMS-LHR and LHR-AMS are one route, keyed alphabetically.
 *  - Airport visit = one stay: a landing plus the next departure from that airport,
 *    however long in between. A departure that does not continue a recorded landing there (the
 *    very first flight, or after travelling on by other means) opens a stay of its own.
 *  - A stay shorter than `airportVisitGap` (8 h) is a connection: it still counts as a
 *    visit, but gives no stamp and doesn't count as a country. A last landing with no flight out
 *    yet becomes a stay once 8 h have passed. Countries = countries with a stay of 8 h or more,
 *    including the place a stay was opened by a departure (home).
 */

import { CONFIG } from "../config.ts";
import { distanceKm } from "../geo.ts";
import { regionOfCountry } from "../regions.ts";
import { localDate } from "../time.ts";
import { extrasOf } from "./extras.ts";
import {
  coordsOf,
  countedLegsWithTrackData,
  pendingDepartures,
  refsOf,
  up,
  yearOf,
} from "./legs.ts";
import { arcWidthPx, routePath } from "./routes.ts";
import { totalsOf } from "./totals.ts";
import type {
  AirportLookup,
  AirportRow,
  PassportAirport,
  PassportData,
  PassportFlight,
  PassportHolder,
  PassportLeg,
  PassportOptions,
  PassportRoute,
  PassportStamp,
  PassportYear,
} from "./types.ts";
import { visitsOf } from "./visits.ts";

/** Builds an AirportLookup from the rows of `apps/web/public/ref/airports.json`. */
export function airportLookupFromRows(rows: readonly AirportRow[]): AirportLookup {
  const map = new Map<string, PassportAirport>();
  for (const [iata, , , country, tz, lat, lon] of rows) {
    map.set(iata.toUpperCase(), { country, tz, lat, lon });
  }
  return (iata) => map.get(iata.trim().toUpperCase()) ?? null;
}
/**
 * All Passport data for one user's flights at `now` (epoch seconds). The list may contain any
 * flights (followed, cancelled, upcoming); the filter is applied here.
 */
export function computePassport(
  flights: readonly PassportFlight[],
  lookup: AirportLookup,
  now: number,
  opts: PassportOptions = {},
): PassportData {
  const { legs, trackData } = countedLegsWithTrackData(flights, lookup, now);
  const visits = visitsOf(legs, pendingDepartures(flights, legs), lookup);
  const totals = totalsOf(legs, visits, lookup);

  // Home airport: the one the holder pinned (a home that moves restamps past
  // years), else most departures, tie to the earliest-used (legs are in departure order).
  const pinned = opts.homeAirport ? up(opts.homeAirport) : null;
  const departures = new Map<string, number>();
  for (const l of legs) departures.set(l.origin, (departures.get(l.origin) ?? 0) + 1);
  let home: string | null = pinned && lookup(pinned) ? pinned : null;
  let best = home ? Number.POSITIVE_INFINITY : 0;
  for (const l of legs) {
    const n = departures.get(l.origin) ?? 0;
    if (n > best) {
      best = n;
      home = l.origin;
    }
  }

  const homeCountry = home ? (lookup(home)?.country?.toUpperCase() ?? null) : null;
  const extras = extrasOf(legs, lookup, home);

  // Stamps: the first stay of 8 h or more per country that began with a landing. Never the
  // home country: a passport isn't stamped at home. It still counts in "Countries".
  const byLanding = visits
    .filter((v) => v.landing != null && !v.connection)
    .sort((x, y) => x.at - y.at || (x.landing?.depAt ?? 0) - (y.landing?.depAt ?? 0));
  const seen = new Set<string>();
  const stamps: PassportStamp[] = [];
  for (const v of byLanding) {
    const l = v.landing as PassportLeg;
    const country = lookup(l.landed)?.country;
    if (!country) continue;
    const code = up(country);
    if (code === homeCountry || seen.has(code)) continue;
    seen.add(code);
    const date = localDate(l.arrAt, lookup(l.landed)?.tz ?? l.landedTz);
    stamps.push({
      country: code,
      region: regionOfCountry(code),
      date,
      at: l.arrAt,
      flightId: l.f.id,
      airport: l.landed,
      year: yearOf(date),
    });
  }

  // Years: every year with a counted flight (by departure) or a stamp (by landing date).
  const yearNums = [...new Set([...legs.map((l) => l.year), ...stamps.map((s) => s.year)])].sort(
    (a, b) => a - b,
  );
  const years: PassportYear[] = yearNums.map((year) => {
    const yLegs = legs.filter((l) => l.year === year);
    const yStamps = stamps.filter((s) => s.year === year);
    return {
      ...totalsOf(
        yLegs,
        visits.filter((v) => v.year === year),
        lookup,
      ),
      year,
      stamps: yStamps,
      newCountries: yStamps.length,
    };
  });

  const first = legs[0];
  const holder: PassportHolder = {
    flyingSince: first
      ? {
          flightId: first.f.id,
          date: localDate(first.depAt, first.f.origin.tz),
          at: first.depAt,
        }
      : null,
    homeAirport: home,
    homeCountry,
    timesAroundEarth: totals.distanceKm / CONFIG.passport.earthCircumferenceKm,
    timesToMoon: totals.distanceKm / CONFIG.passport.moonDistanceKm,
  };

  // Routes (undirected).
  const refs = refsOf(flights);
  const pairs = new Map<
    string,
    {
      a: string;
      b: string;
      forward: number;
      backward: number;
      first: number;
      paths: [number, number][][];
    }
  >();
  legs.forEach((l, i) => {
    if (l.origin === l.landed) return;
    const [a, b] = l.origin < l.landed ? [l.origin, l.landed] : [l.landed, l.origin];
    const key = `${a}-${b}`;
    const p = pairs.get(key) ?? { a, b, forward: 0, backward: 0, first: i, paths: [] };
    if (l.origin === a) p.forward++;
    else p.backward++;
    const path = routePath(l, refs, lookup, trackData.get(l) ?? null);
    if (path) p.paths.push(path);
    pairs.set(key, p);
  });
  const maxCount = Math.max(1, ...[...pairs.values()].map((p) => p.forward + p.backward));
  const routes: PassportRoute[] = [...pairs.values()]
    .sort(
      (x, y) =>
        y.forward + y.backward - (x.forward + x.backward) ||
        x.first - y.first ||
        (x.a + x.b < y.a + y.b ? -1 : 1),
    )
    .map((p) => {
      const aLatLon = coordsOf(p.a, refs, lookup);
      const bLatLon = coordsOf(p.b, refs, lookup);
      const count = p.forward + p.backward;
      return {
        a: p.a,
        b: p.b,
        count,
        forward: p.forward,
        backward: p.backward,
        distanceKm: aLatLon && bLatLon ? Math.round(distanceKm(aLatLon, bLatLon)) : null,
        widthPx: arcWidthPx(count, maxCount),
        touchesHome: home != null && (p.a === home || p.b === home),
        aLatLon,
        bLatLon,
        paths: p.paths,
      };
    });

  // Airports by visits; tie to the airport first visited (first appearance in `visits`).
  const visitCount = new Map<string, { visits: number; connections: number }>();
  for (const v of visits) {
    const c = visitCount.get(v.iata) ?? { visits: 0, connections: 0 };
    c.visits++;
    if (v.connection) c.connections++;
    visitCount.set(v.iata, c);
  }
  const order = [...visitCount.keys()]; // Map keeps first-insertion order = first visited
  const airportVisits = order
    .map((iata, i) => ({ iata, ...(visitCount.get(iata) ?? { visits: 0, connections: 0 }), i }))
    .sort((x, y) => y.visits - x.visits || x.i - y.i)
    .map(({ iata, visits: n, connections }) => ({ iata, visits: n, connections }));

  return {
    totals,
    years,
    holder,
    stamps,
    routes,
    topRoutes: routes.slice(0, CONFIG.passport.topRoutes),
    airportVisits,
    topAirports: airportVisits.slice(0, CONFIG.passport.topAirports),
    extras,
  };
}
