import type { FlightTimes, TimeTriple } from "./types.ts";

/**
 * Time precedence: actual beats estimated, which beats current-scheduled, which beats
 * first-seen. Returns null when no time is known. Pure: no clock access.
 */
export function bestTime(t: TimeTriple | undefined): number | null {
  if (!t) return null;
  return t.actual ?? t.estimated ?? t.scheduled ?? t.firstSeen ?? null;
}

/** The scheduled time to measure delays against: the current schedule, else the first-seen one. */
export function scheduledTime(t: TimeTriple | undefined): number | null {
  if (!t) return null;
  return t.scheduled ?? t.firstSeen ?? null;
}

/** Best takeoff instant: runway, else gate departure. */
export function bestTakeoff(times: FlightTimes): number | null {
  return bestTime(times.rwyDep) ?? bestTime(times.gateDep);
}

/** Best landing instant: runway, else gate arrival. */
export function bestLanding(times: FlightTimes): number | null {
  return bestTime(times.rwyArr) ?? bestTime(times.gateArr);
}

/** Departure delay in seconds (best gate departure − scheduled), or null. */
export function departureDelay(times: FlightTimes): number | null {
  const best = bestTime(times.gateDep);
  const sched = scheduledTime(times.gateDep);
  return best == null || sched == null ? null : best - sched;
}

/** Arrival delay in seconds (best gate arrival − scheduled, runway fallback), or null. */
export function arrivalDelay(times: FlightTimes): number | null {
  const gBest = bestTime(times.gateArr);
  const gSched = scheduledTime(times.gateArr);
  if (gBest != null && gSched != null) return gBest - gSched;
  const rBest = bestTime(times.rwyArr);
  const rSched = scheduledTime(times.rwyArr);
  return rBest == null || rSched == null ? null : rBest - rSched;
}

// ---- Time zones (Intl only; deterministic for a given tz database) ----

const partsCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string): Intl.DateTimeFormat {
  let f = partsCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    partsCache.set(tz, f);
  }
  return f;
}

interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function localParts(epochSec: number, tz: string): LocalParts {
  const out: Record<string, number> = {};
  for (const p of fmt(tz).formatToParts(new Date(epochSec * 1000))) {
    if (p.type !== "literal") out[p.type] = Number(p.value);
  }
  return {
    year: out.year ?? 1970,
    month: out.month ?? 1,
    day: out.day ?? 1,
    hour: (out.hour ?? 0) % 24,
    minute: out.minute ?? 0,
    second: out.second ?? 0,
  };
}

const pad = (n: number) => String(n).padStart(2, "0");

function parseWall(date: string, time: string): number {
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi, s] = time.split(":").map(Number);
  return Date.UTC(y ?? 1970, (mo ?? 1) - 1, d ?? 1, h ?? 0, mi ?? 0, s ?? 0) / 1000;
}

/** Offset of `tz` from UTC at that instant, in seconds (e.g. +3600 for CET). */
export function tzOffset(epochSec: number, tz: string): number {
  const p = localParts(epochSec, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) / 1000;
  return asUtc - Math.floor(epochSec);
}

/** Local calendar date at the airport, "YYYY-MM-DD". */
export function localDate(epochSec: number, tz: string): string {
  const p = localParts(epochSec, tz);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** Local 24 h clock time at the airport, "HH:MM". */
export function localTime(epochSec: number, tz: string): string {
  const p = localParts(epochSec, tz);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}

/** Whole calendar days from `now` to `target`, counted in `tz` (0 = same local day). */
export function calendarDaysBetween(now: number, target: number, tz: string): number {
  const d = (s: string) => {
    const [y, m, dd] = s.split("-").map(Number);
    return Date.UTC(y ?? 1970, (m ?? 1) - 1, dd ?? 1) / 86400000;
  };
  return Math.round(d(localDate(target, tz)) - d(localDate(now, tz)));
}

/**
 * Converts a local wall-clock time at an airport to a UTC instant (import, manual entry).
 * A repeated hour (DST end) resolves to the earlier instant. A skipped hour (DST start) moves
 * forward by the gap, like a wall clock does. `date` is "YYYY-MM-DD", `time` is "HH:MM[:SS]".
 */
export function zonedToUtc(date: string, time: string, tz: string): number {
  const strict = zonedToUtcStrict(date, time, tz);
  if (strict != null) return strict;
  const wall = parseWall(date, time);
  // Skipped hour: use the offset in force before the gap (wall clock jumps forward).
  return wall - tzOffset(wall - 86400, tz);
}

/**
 * Like zonedToUtc, but returns null when the wall time never happened at that airport (it falls
 * in the hour skipped when clocks go forward). A repeated hour still gives the earlier instant.
 */
export function zonedToUtcStrict(date: string, time: string, tz: string): number | null {
  const wall = parseWall(date, time);
  // Candidate instants from the offsets around that wall time; keep those that read back right.
  const offsets = new Set([
    tzOffset(wall - 86400, tz),
    tzOffset(wall, tz),
    tzOffset(wall + 86400, tz),
  ]);
  const hits: number[] = [];
  for (const off of offsets) {
    const t = wall - off;
    if (tzOffset(t, tz) === off) hits.push(t);
  }
  return hits.length > 0 ? Math.min(...hits) : null;
}
