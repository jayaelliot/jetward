import { CONFIG } from "./config.ts";
import { bearingDeg, distanceKm, KT_TO_KMS } from "./geo.ts";
import type { PositionFix } from "./position.ts";
import type { LatLon } from "./types.ts";

/**
 * The flown path of one flight: ADS-B fixes the server sampled while the plane was
 * airborne, gaps filled from OpenSky after landing. Stored and synced compactly: times are
 * seconds after `t0`, coordinates rounded to 5 decimals (~1 m), altitude in whole feet.
 */
export type TrackPoint = [dt: number, lat: number, lon: number, altFt: number | null];

/** Where the points came from: our adsb.lol samples, OpenSky's path, or both merged. */
export type TrackSource = "adsb" | "adsb+opensky" | "opensky";

export interface FlightTrack {
  /** Epoch seconds the point times count from (the first point's time). */
  t0: number;
  pts: TrackPoint[];
  src: TrackSource;
}

/** One point of a track with its absolute time. */
export interface TrackFix extends LatLon {
  at: number;
  altFt: number | null;
}

export function trackFixes(t: FlightTrack | null | undefined): TrackFix[] {
  if (!t) return [];
  return t.pts.map(([dt, lat, lon, altFt]) => ({ at: t.t0 + dt, lat, lon, altFt }));
}

const round5 = (n: number) => Math.round(n * 1e5) / 1e5;

/** Encode absolute fixes (sorted by time) into the compact form. */
export function encodeTrack(fixes: readonly TrackFix[], src: TrackSource): FlightTrack {
  const t0 = fixes[0]?.at ?? 0;
  return {
    t0,
    pts: fixes.map((f) => [
      f.at - t0,
      round5(f.lat),
      round5(f.lon),
      f.altFt == null ? null : Math.round(f.altFt),
    ]),
    src,
  };
}

const T = CONFIG.track;

/**
 * Landing time from one airborne fix, evaluated at the fix's own time: remaining
 * great-circle distance ÷ ground speed, plus an allowance for the descent and approach that
 * shrinks to nothing as the plane nears the airport. Null on the ground or too slow to say.
 * No age check: the caller decides how old a fix may be. Pure.
 */
export function landingFromFix(fix: PositionFix, dest: LatLon): number | null {
  if (fix.onGround) return null;
  if (fix.gsKt == null || fix.gsKt < T.estimateMinGsKt) return null;
  const km = distanceKm(fix, dest);
  const flying = km / (fix.gsKt * KT_TO_KMS);
  const allowance = T.approachAllowance * Math.min(1, km / T.approachKm);
  return Math.round(fix.at + flying + allowance);
}

/**
 * Landing time estimated from an airborne ADS-B fix: `landingFromFix`, but only for a fix
 * at most 10 min old. (A flight that landed 37 min before its schedule is what the
 * "lands in about 1 h" alert needed.) Pure.
 */
export function adsbArrivalEstimate(
  fix: PositionFix | null | undefined,
  dest: LatLon,
  now: number,
): number | null {
  if (!fix || fix.onGround || fix.at > now + 60 || now - fix.at > T.estimateFixMaxAge) return null;
  return landingFromFix(fix, dest);
}

// ---- Profile and replay ------------------------------------------

/** ours: a hop longer than this in time means the path is incomplete for "real kilometres". */
const COMPLETE_MAX_GAP_SEC = 15 * 60;
/** ours: the path must start and end this close to its airports to count as complete. */
const COMPLETE_END_KM = 40;
/** ours: ground speed is measured over hops at least this long (short hops are noise)... */
const SPEED_MIN_HOP_SEC = 90;
/** ...and anything faster than this is a bad report, not a jet stream. */
const SPEED_MAX_KMH = 1400;

export interface TrackStats {
  /** Summed along the path, origin and destination included; null when the path has holes. */
  flownKm: number | null;
  directKm: number;
  /** Percent longer than the great circle, rounded; null without `flownKm`. */
  detourPct: number | null;
  /** Highest altitude seen, feet. */
  topFt: number | null;
  /** Fastest ground speed between two fixes, km/h. */
  fastestKmh: number | null;
  /** First fix to last fix. */
  seenSec: number;
}

/** Stats for a recorded path between two airports. Pure. */
export function trackStats(fixes: readonly TrackFix[], origin: LatLon, dest: LatLon): TrackStats {
  const directKm = distanceKm(origin, dest);
  let flown = 0;
  let complete = fixes.length >= 2;
  let topFt: number | null = null;
  let fastest: number | null = null;
  for (let i = 0; i < fixes.length; i++) {
    const p = fixes[i] as TrackFix;
    if (p.altFt != null && (topFt == null || p.altFt > topFt)) topFt = p.altFt;
    const q = fixes[i - 1];
    if (!q) continue;
    const km = distanceKm(q, p);
    const dt = p.at - q.at;
    flown += km;
    if (dt > COMPLETE_MAX_GAP_SEC) complete = false;
    if (dt >= SPEED_MIN_HOP_SEC) {
      const kmh = (km / dt) * 3600;
      if (kmh <= SPEED_MAX_KMH && (fastest == null || kmh > fastest)) fastest = kmh;
    }
  }
  const first = fixes[0];
  const last = fixes[fixes.length - 1];
  if (!first || !last) complete = false;
  else {
    const a = distanceKm(origin, first);
    const b = distanceKm(last, dest);
    if (a > COMPLETE_END_KM || b > COMPLETE_END_KM) complete = false;
    flown += a + b;
  }
  const flownKm = complete ? Math.round(flown) : null;
  return {
    flownKm,
    directKm: Math.round(directKm),
    detourPct:
      flownKm != null && directKm > 0
        ? Math.max(0, Math.round((flownKm / directKm - 1) * 100))
        : null,
    topFt: topFt == null ? null : Math.round(topFt),
    fastestKmh: fastest == null ? null : Math.round(fastest),
    seenSec: first && last ? last.at - first.at : 0,
  };
}

/** Where the recorded path puts the plane at `at`: between the two fixes around it. Pure. */
export function fixAt(
  fixes: readonly TrackFix[],
  at: number,
): (TrackFix & { headingDeg: number; index: number }) | null {
  if (fixes.length === 0) return null;
  let i = fixes.findIndex((p) => p.at >= at);
  if (i < 0) i = fixes.length - 1;
  const b = fixes[i] as TrackFix;
  const a = fixes[Math.max(0, i - 1)] as TrackFix;
  const span = b.at - a.at;
  const f = span > 0 ? Math.max(0, Math.min(1, (at - a.at) / span)) : 1;
  const lon = a.lon + (unwrap(b.lon, a.lon) - a.lon) * f;
  const altFt =
    a.altFt != null && b.altFt != null ? a.altFt + (b.altFt - a.altFt) * f : (b.altFt ?? a.altFt);
  const next = fixes[i + 1];
  const [h0, h1] = a === b ? [b, next ?? b] : [a, b];
  return {
    at: Math.min(Math.max(at, (fixes[0] as TrackFix).at), b.at),
    lat: a.lat + (b.lat - a.lat) * f,
    lon: lon > 180 ? lon - 360 : lon < -180 ? lon + 360 : lon,
    altFt,
    headingDeg: h0 === h1 ? 0 : bearingDeg(h0, h1),
    index: i,
  };
}

const unwrap = (lon: number, near: number) => lon + Math.round((near - lon) / 360) * 360;
