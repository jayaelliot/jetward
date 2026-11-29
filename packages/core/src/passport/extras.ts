import { CONFIG } from "../config.ts";
import { distanceKm } from "../geo.ts";
import { bestTime, localDate, localTime } from "../time.ts";
import { coordsOf, refsOf } from "./legs.ts";
import type {
  AirportLookup,
  PassportAirportExtreme,
  PassportExtras,
  PassportLeg,
} from "./types.ts";

export function extrasOf(
  legs: PassportLeg[],
  lookup: AirportLookup,
  home: string | null,
): PassportExtras {
  let shortest: PassportLeg | null = null;
  const refs = refsOf(legs.map((leg) => leg.f));
  const visited: string[] = [];
  const seenAirports = new Set<string>();
  const airlineCounts = new Map<string, { flights: number; first: number }>();
  const aircraftCounts = new Map<string, { flights: number; first: number }>();
  const tailCounts = new Map<
    string,
    { flights: number; first: number; aircraftType: string | null }
  >();
  const monthCounts = new Map<number, number>();
  const weekdayCounts = new Map<number, number>();
  const yearDistances = new Map<number, number>();
  const delays: { leg: PassportLeg; delaySec: number; actual: number }[] = [];
  let delayTotal = 0;
  let onTime = 0;
  let redEyes = 0;
  let dayFlights = 0;
  let nightFlights = 0;

  const visit = (iata: string) => {
    if (!seenAirports.has(iata)) {
      seenAirports.add(iata);
      visited.push(iata);
    }
  };
  const addRanked = (
    map: Map<string, { flights: number; first: number }>,
    key: string,
    i: number,
  ) => {
    const item = map.get(key);
    if (item) item.flights++;
    else map.set(key, { flights: 1, first: i });
  };

  for (const [i, leg] of legs.entries()) {
    if (
      !shortest ||
      leg.durSec < shortest.durSec ||
      (leg.durSec === shortest.durSec && leg.dist < shortest.dist)
    )
      shortest = leg;
    visit(leg.origin);
    visit(leg.landed);
    const carrier = leg.f.carrier.trim().toUpperCase();
    if (carrier) addRanked(airlineCounts, carrier, i);
    const aircraftType = leg.f.state.aircraftType?.trim() ?? "";
    if (aircraftType) addRanked(aircraftCounts, aircraftType, i);
    const tail = leg.f.state.tail?.trim().toUpperCase() ?? "";
    if (tail) {
      const item = tailCounts.get(tail);
      if (item) {
        item.flights++;
        item.aircraftType = aircraftType || null;
      } else {
        tailCounts.set(tail, { flights: 1, first: i, aircraftType: aircraftType || null });
      }
    }

    yearDistances.set(leg.year, (yearDistances.get(leg.year) ?? 0) + leg.dist);

    const times = leg.f.state.times;
    const scheduled = times.gateDep.scheduled;
    const actual = times.gateDep.actual;
    if (scheduled != null && actual != null) {
      const delaySec = Math.max(0, actual - scheduled);
      delayTotal += delaySec;
      if (delaySec < CONFIG.passport.onTimeMaxDelaySec) onTime++;
      delays.push({ leg, delaySec, actual });
    }

    // `depAt` can be a synthetic noon fallback. Calendar habits only use a known departure.
    const departure =
      bestTime(times.gateDep) ?? bestTime(times.rwyDep) ?? leg.f.adsb?.takeoffAt ?? null;
    if (departure == null) continue;
    const date = localDate(departure, leg.f.origin.tz);
    const month = Number(date.slice(5, 7));
    monthCounts.set(month, (monthCounts.get(month) ?? 0) + 1);
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    const mondayFirst = (weekday + 6) % 7;
    weekdayCounts.set(mondayFirst, (weekdayCounts.get(mondayFirst) ?? 0) + 1);
    const hour = Number(localTime(departure, leg.f.origin.tz).slice(0, 2));
    if (hour >= 6 && hour < 18) dayFlights++;
    else nightFlights++;
    if (
      (hour >= CONFIG.passport.redEyeStartHour || hour < CONFIG.passport.redEyeEndHour) &&
      leg.durSec >= CONFIG.passport.redEyeMinBlockSec
    ) {
      redEyes++;
    }
  }

  const rank = <T extends string>(
    map: Map<T, { flights: number; first: number }>,
    keyName: string,
  ) =>
    [...map.entries()]
      .sort((a, b) => b[1].flights - a[1].flights || a[1].first - b[1].first)
      .slice(0, 5)
      .map(([key, item]) => ({ [keyName]: key, flights: item.flights }));

  let northernmost: PassportAirportExtreme | null = null;
  let southernmost: PassportAirportExtreme | null = null;
  let easternmost: PassportAirportExtreme | null = null;
  let westernmost: PassportAirportExtreme | null = null;
  let furthestFromHome: PassportExtras["extremes"]["furthestFromHome"] = null;
  let furthestKm = -1;
  const homeCoords = home ? coordsOf(home, refs, lookup) : null;
  for (const iata of visited) {
    const coords = coordsOf(iata, refs, lookup);
    if (!coords) continue;
    const point = { iata, ...coords };
    if (!northernmost || point.lat > northernmost.lat) northernmost = point;
    if (!southernmost || point.lat < southernmost.lat) southernmost = point;
    if (!easternmost || point.lon > easternmost.lon) easternmost = point;
    if (!westernmost || point.lon < westernmost.lon) westernmost = point;
    if (homeCoords) {
      const km = distanceKm(homeCoords, coords);
      if (km > furthestKm) {
        furthestKm = km;
        furthestFromHome = { iata, distanceKm: Math.round(km) };
      }
    }
  }

  const worstDelay = delays.reduce<(typeof delays)[number] | null>(
    (worst, current) => (!worst || current.delaySec > worst.delaySec ? current : worst),
    null,
  );
  const monthWinner = [...monthCounts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
  const weekdayWinner = [...weekdayCounts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
  const yearWinner = [...yearDistances.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
  const tailRank = [...tailCounts.entries()]
    .filter(([, item]) => item.flights >= 2)
    .sort((a, b) => b[1].flights - a[1].flights || a[1].first - b[1].first)
    .slice(0, 5)
    .map(([tail, item]) => ({ tail, flights: item.flights, aircraftType: item.aircraftType }));

  return {
    shortestFlight: shortest
      ? {
          flightId: shortest.f.id,
          distanceKm: Math.round(shortest.dist),
          durationSec: Math.round(shortest.durSec),
          origin: shortest.origin,
          dest: shortest.landed,
        }
      : null,
    extremes: { northernmost, southernmost, easternmost, westernmost, furthestFromHome },
    topAirlines: rank(airlineCounts, "carrier") as PassportExtras["topAirlines"],
    topAircraft: rank(aircraftCounts, "aircraftType") as PassportExtras["topAircraft"],
    tails: tailRank,
    punctuality: worstDelay
      ? {
          tracked: delays.length,
          avgDepDelaySec: delayTotal / delays.length,
          onTimeShare: onTime / delays.length,
          worst: {
            flightId: worstDelay.leg.f.id,
            delaySec: worstDelay.delaySec,
            origin: worstDelay.leg.origin,
            dest: worstDelay.leg.landed,
            date: localDate(worstDelay.actual, worstDelay.leg.f.origin.tz),
          },
        }
      : null,
    habits: {
      busiestMonth: monthWinner ? { month: monthWinner[0], flights: monthWinner[1] } : null,
      favouriteWeekday: weekdayWinner
        ? { weekday: weekdayWinner[0], flights: weekdayWinner[1] }
        : null,
      redEyes,
      dayFlights,
      nightFlights,
    },
    biggestYear: yearWinner ? { year: yearWinner[0], distanceKm: Math.round(yearWinner[1]) } : null,
  };
}
