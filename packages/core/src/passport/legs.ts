import { CONFIG } from "../config.ts";
import { distanceKm } from "../geo.ts";
import { bestTime, localDate, zonedToUtc } from "../time.ts";
import { type TrackFix, trackFixes, trackStats } from "../track.ts";
import type { AirportLookup, PassportFlight, PassportLeg, PendingDeparture } from "./types.ts";

const KM_PER_MILE = 1.609344;

export const up = (s: string) => s.trim().toUpperCase();
export const yearOf = (date: string) => Number(date.slice(0, 4));

export function refsOf(flights: readonly Pick<PassportFlight, "origin" | "dest">[]) {
  const refs = new Map<string, { lat: number; lon: number }>();
  for (const f of flights) {
    for (const r of [f.origin, f.dest]) {
      if (r.lat != null && r.lon != null) refs.set(up(r.iata), { lat: r.lat, lon: r.lon });
    }
  }
  return refs;
}

export function coordsOf(
  iata: string,
  refs: Map<string, { lat: number; lon: number }>,
  lookup: AirportLookup,
): { lat: number; lon: number } | null {
  const fromRef = refs.get(iata);
  if (fromRef) return fromRef;
  const a = lookup(iata);
  return a && a.lat != null && a.lon != null ? { lat: a.lat, lon: a.lon } : null;
}

/** Builds the counted legs, sorted by departure. Exported for tests and for callers that need ids. */
export function countedLegs(
  flights: readonly PassportFlight[],
  lookup: AirportLookup,
  now: number,
): PassportLeg[] {
  return countedLegsWithTrackData(flights, lookup, now).legs;
}

export function countedLegsWithTrackData(
  flights: readonly PassportFlight[],
  lookup: AirportLookup,
  now: number,
): {
  legs: PassportLeg[];
  trackData: Map<PassportLeg, { fixes: TrackFix[]; flownKm: number | null }>;
} {
  const max = CONFIG.passport.maxPlausibleBlockSeconds;
  const refs = refsOf(flights);

  const legs: PassportLeg[] = [];
  const trackData = new Map<PassportLeg, { fixes: TrackFix[]; flownKm: number | null }>();
  for (const f of flights) {
    if (f.role !== "traveller" || f.state.status === "cancelled") continue;
    const t = f.state.times;
    const diverted = f.state.status === "diverted";
    const origin = up(f.origin.iata);
    const landed = diverted && f.divertedTo ? up(f.divertedTo) : up(f.dest.iata);
    const landedTz = (diverted && f.divertedTo ? lookup(landed)?.tz : null) ?? f.dest.tz;

    // Distance: a diverted flight is measured to where it landed.
    const o = coordsOf(origin, refs, lookup);
    const d = coordsOf(landed, refs, lookup);
    const computed = o && d ? distanceKm(o, d) : null;
    const stored = f.distanceKm != null && f.distanceKm >= 0 ? f.distanceKm : null;
    // Where a complete path was recorded, the kilometres actually flown.
    const tracked = f.track && o && d ? trackFixes(f.track) : null;
    const flownKm = tracked && o && d ? trackStats(tracked, o, d).flownKm : null;
    const flown = flownKm;
    const dist = flown ?? (diverted ? (computed ?? stored) : (stored ?? computed)) ?? 0;

    // Instants. For a diverted flight only ACTUAL arrival times are trusted: estimates and the
    // schedule describe the planned destination.
    const gateDep = bestTime(t.gateDep);
    const rwyDep = bestTime(t.rwyDep) ?? f.adsb?.takeoffAt ?? null;
    const gateArr = diverted ? (t.gateArr.actual ?? null) : bestTime(t.gateArr);
    const rwyArr = diverted
      ? (t.rwyArr.actual ?? f.adsb?.landedAt ?? null)
      : (bestTime(t.rwyArr) ?? f.adsb?.landedAt ?? null);
    const depAt = gateDep ?? rwyDep ?? zonedToUtc(f.depDate, "12:00", f.origin.tz);

    const fallback = (dist / (CONFIG.stats.fallbackSpeedMph * KM_PER_MILE)) * 3600;
    // A span must be positive and under the cap; with a known distance it must also be flyable
    // Not faster than the speed cap, not absurdly longer than the distance estimate.
    const P = CONFIG.passport;
    const structural = (a: number | null, b: number | null) =>
      a != null && b != null && b > a && b - a <= max ? b - a : null;
    const plausible = (sec: number) =>
      dist <= 0 ||
      (dist / (sec / 3600) <= P.maxPlausibleSpeedKmh &&
        sec <= P.maxPlausibleSlowFactor * fallback + P.maxPlausibleSlowExtraSec);
    const gateSpan = structural(gateDep, gateArr);
    const rwySpan = structural(rwyDep, rwyArr);
    const gateOk = gateSpan != null && plausible(gateSpan) ? gateSpan : null;
    const rwyOk = rwySpan != null && plausible(rwySpan) ? rwySpan : null;
    const durSec = gateOk ?? rwyOk ?? fallback;
    let arrAt = gateArr ?? rwyArr ?? depAt + durSec;
    // An arrival whose span was rejected is not believed either: use the runway arrival of the
    // span that was kept, else depart + duration.
    if (gateOk == null && gateSpan != null) arrAt = rwyOk != null ? (rwyArr ?? 0) : depAt + durSec;
    else if (gateOk == null && rwyOk == null && rwySpan != null && gateArr == null) {
      arrAt = depAt + durSec;
    }

    const status = f.state.status;
    if (!(status === "arrived" || status === "landed" || arrAt <= now)) continue;

    const leg: PassportLeg = {
      f,
      origin,
      landed,
      landedTz,
      depAt,
      arrAt,
      dist,
      durSec,
      year: yearOf(localDate(depAt, f.origin.tz)),
      diverted,
    };
    legs.push(leg);
    if (tracked) trackData.set(leg, { fixes: tracked, flownKm });
  }
  legs.sort((x, y) => x.depAt - y.depAt || x.arrAt - y.arrAt || (x.f.id < y.f.id ? -1 : 1));
  return { legs: chainTies(legs), trackData };
}

/**
 * Legs that depart at the same instant (imports without times all leave at 12:00 local) are put
 * in the order that makes a journey: each one starting where the one before it landed, when that
 * is possible. A-B and B-A on one day then always come out as flown.
 */
function chainTies(legs: PassportLeg[]): PassportLeg[] {
  const out: PassportLeg[] = [];
  let i = 0;
  while (i < legs.length) {
    let j = i + 1;
    while (j < legs.length && legs[j]?.depAt === legs[i]?.depAt) j++;
    const group = legs.slice(i, j);
    while (group.length) {
      const prev = out[out.length - 1];
      // Start from where the last leg landed; else from a leg nobody else in the group lands at.
      let k = prev ? group.findIndex((l) => l.origin === prev.landed) : -1;
      if (k < 0) k = group.findIndex((l) => !group.some((o) => o !== l && o.landed === l.origin));
      out.push(...group.splice(Math.max(0, k), 1));
    }
    i = j;
  }
  return out;
}
export function pendingDepartures(
  flights: readonly PassportFlight[],
  legs: readonly PassportLeg[],
): PendingDeparture[] {
  const counted = new Set(legs.map((l) => l.f.id));
  const out: PendingDeparture[] = [];
  for (const f of flights) {
    if (f.role !== "traveller" || f.state.status === "cancelled" || counted.has(f.id)) continue;
    const t = f.state.times;
    const depAt =
      bestTime(t.gateDep) ?? bestTime(t.rwyDep) ?? zonedToUtc(f.depDate, "12:00", f.origin.tz);
    out.push({ origin: up(f.origin.iata), depAt });
  }
  return out.sort((a, b) => a.depAt - b.depAt);
}
