import { CONFIG } from "../config.ts";
import { up } from "./legs.ts";
import type { AirportLookup, PassportLeg, PassportTotals, Visit } from "./types.ts";

export function totalsOf(
  legs: PassportLeg[],
  visits: Visit[],
  lookup: AirportLookup,
): PassportTotals {
  const airports = new Set<string>();
  const countries = new Set<string>();
  const airlines = new Set<string>();
  let km = 0;
  let sec = 0;
  let longHaul = 0;
  let longest: PassportLeg | null = null;
  for (const v of visits) {
    if (v.connection) continue;
    const c = lookup(v.iata)?.country;
    if (c) countries.add(up(c));
  }
  for (const l of legs) {
    airports.add(l.origin);
    airports.add(l.landed);
    if (l.f.carrier) airlines.add(up(l.f.carrier));
    km += l.dist;
    sec += l.durSec;
    if (l.dist > CONFIG.stats.longHaulKm) longHaul++;
    if (
      !longest ||
      l.durSec > longest.durSec ||
      (l.durSec === longest.durSec && l.dist > longest.dist)
    )
      longest = l;
  }
  return {
    flights: legs.length,
    distanceKm: Math.round(km),
    flightTimeSec: Math.round(sec),
    airports: airports.size,
    airportVisits: visits.length,
    airlines: airlines.size,
    countries: countries.size,
    longestFlight: longest
      ? {
          flightId: longest.f.id,
          distanceKm: Math.round(longest.dist),
          durationSec: Math.round(longest.durSec),
          origin: longest.origin,
          dest: longest.landed,
        }
      : null,
    longHaulFlights: longHaul,
    airportCodes: [...airports].sort(),
    countryCodes: [...countries].sort(),
    airlineCodes: [...airlines].sort(),
  };
}
