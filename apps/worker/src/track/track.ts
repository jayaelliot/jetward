import {
  CONFIG,
  encodeTrack,
  type FlightTrack,
  type TrackFix,
  type TrackSource,
  trackFixes,
} from "@jetward/core";
import type { AdsbMemory } from "../flights/service.ts";
import type { Db } from "../lib/db.ts";
import { parseJson } from "../lib/util.ts";

/**
 * The recorded flown path. Pure helpers over the `flight_track` row (migration 0004):
 * append an ADS-B sample, thin a long-haul to the point cap, merge OpenSky's path into the gaps.
 * The row is kept apart from `flight` so the poller's `RETURNING *` stays small; it goes with the
 * flight (ON DELETE CASCADE) and is read with the due flights in the tick's first batch.
 */
const T = CONFIG.track;

/** What the poller knows about a flight's track, read with the flight (tick DUE_SQL). */
export interface TrackState {
  fixes: TrackFix[];
  source: TrackSource;
  openskyTries: number;
  openskyStatus: string | null;
  openskyAt: number | null;
  /** A row exists in `flight_track`. */
  stored: boolean;
}

const emptyTrack = (): TrackState => ({
  fixes: [],
  source: "adsb",
  openskyTries: 0,
  openskyStatus: null,
  openskyAt: null,
  stored: false,
});

/** The track columns the due-flights query adds to each flight (`track_*` aliases). */
export interface TrackCols {
  track_t0?: number | null;
  track_points?: string | null;
  track_source?: TrackSource | null;
  track_opensky_tries?: number | null;
  track_opensky_status?: string | null;
  track_opensky_at?: number | null;
}

export function trackStateOf(r: TrackCols): TrackState {
  if (r.track_points == null) return emptyTrack();
  const pts = parseJson<FlightTrack["pts"]>(r.track_points, []);
  return {
    fixes: trackFixes({ t0: r.track_t0 ?? 0, pts, src: r.track_source ?? "adsb" }),
    source: r.track_source ?? "adsb",
    openskyTries: r.track_opensky_tries ?? 0,
    openskyStatus: r.track_opensky_status ?? null,
    openskyAt: r.track_opensky_at ?? null,
    stored: true,
  };
}

/** The view's track: null without points. */
export function viewTrack(r: TrackCols): FlightTrack | null {
  if (r.track_points == null) return null;
  const pts = parseJson<FlightTrack["pts"]>(r.track_points, []);
  if (pts.length === 0) return null;
  return { t0: r.track_t0 ?? 0, pts, src: r.track_source ?? "adsb" };
}

/**
 * Does this ADS-B fix belong on our leg's path? Only between our takeoff and our landing: the
 * aircraft is looked up by registration, so before takeoff it may be flying the inbound leg and
 * after landing the next one. Ground fixes only as the landing fix itself.
 */
export function fixBelongs(
  fix: NonNullable<AdsbMemory["lastFix"]>,
  mem: AdsbMemory,
  takeoffAt: number | null,
  landedBefore: number | null,
): boolean {
  const takeoff = mem.takeoffAt ?? takeoffAt;
  if (takeoff == null || landedBefore != null) return false;
  if (fix.at < takeoff - 60) return false;
  if (mem.landedAt != null && fix.at > mem.landedAt) return false;
  if (fix.onGround && mem.landedAt !== fix.at) return false;
  return true;
}

/** Append one fix (deduped by time: never at or before the last point). Returns null if unchanged. */
export function appendFix(fixes: readonly TrackFix[], fix: TrackFix): TrackFix[] | null {
  const last = fixes[fixes.length - 1];
  if (last && fix.at <= last.at) return null;
  const next = [...fixes, fix];
  return next.length > T.maxPoints ? thin(next, T.thinTo) : next;
}

/** Degrees of ground that 1 ft of altitude counts as when thinning: 1,000 ft ≈ 3.3 km. */
const DEG_PER_FT = 0.03 / 1000;

/**
 * Twice the area of the triangle a-b-c in a local degree frame (Visvalingam's measure), plus the
 * same for the altitude profile: on a straight track the climb and descent
 * points change the ground shape by nothing, and were the first to go; the profile needs them.
 */
function area(a: TrackFix, b: TrackFix, c: TrackFix): number {
  const k = Math.cos((b.lat * Math.PI) / 180);
  const ax = a.lon * k;
  const bx = b.lon * k;
  const cx = c.lon * k;
  const ground = Math.abs((bx - ax) * (c.lat - a.lat) - (cx - ax) * (b.lat - a.lat));
  if (a.altFt == null || b.altFt == null || c.altFt == null || c.at <= a.at) return ground;
  const expect = a.altFt + ((c.altFt - a.altFt) * (b.at - a.at)) / (c.at - a.at);
  const base = Math.hypot(cx - ax, c.lat - a.lat);
  return ground + base * Math.abs(b.altFt - expect) * DEG_PER_FT;
}

/**
 * Thin to at most `target` points, first and last kept: repeatedly drop the interior points that
 * change the line least (smallest triangle with their neighbours, never two neighbours in one
 * pass). O(n log n) per pass, a pass or two per call: cheap under the Workers CPU limit.
 */
export function thin(fixes: readonly TrackFix[], target: number): TrackFix[] {
  let pts = [...fixes];
  const keep = Math.max(2, target);
  while (pts.length > keep) {
    const cand = [];
    for (let i = 1; i < pts.length - 1; i++) {
      cand.push({ i, a: area(pts[i - 1] as TrackFix, pts[i] as TrackFix, pts[i + 1] as TrackFix) });
    }
    cand.sort((x, y) => x.a - y.a);
    const drop = new Set<number>();
    const need = pts.length - keep;
    for (const c of cand) {
      if (drop.size >= need) break;
      if (drop.has(c.i - 1) || drop.has(c.i + 1)) continue;
      drop.add(c.i);
    }
    if (drop.size === 0) break;
    pts = pts.filter((_, i) => !drop.has(i));
  }
  return pts;
}

/**
 * Merge OpenSky's path into ours: an OpenSky point inside [takeoff, landing] goes in only
 * where our own samples leave a gap longer than CONFIG.track.gapFill (the gap measured on our
 * samples, with takeoff and landing as its ends). Our samples are never replaced. Pure.
 */
export function mergeTrack(
  ours: readonly TrackFix[],
  theirs: readonly TrackFix[],
  takeoff: number,
  landing: number,
): { fixes: TrackFix[]; added: number } {
  const own = [...ours].sort((a, b) => a.at - b.at);
  const bounds = [takeoff, ...own.map((f) => f.at), landing];
  const added: TrackFix[] = [];
  let j = 0;
  for (const p of [...theirs].sort((a, b) => a.at - b.at)) {
    if (p.at <= takeoff || p.at >= landing) continue;
    while (j < bounds.length - 2 && (bounds[j + 1] as number) <= p.at) j++;
    const from = bounds[j] as number;
    const to = bounds[j + 1] as number;
    // Keep a minute's distance from our own samples, so a merged line never zig-zags at them.
    if (to - from > T.gapFill && p.at - from >= 60 && to - p.at >= 60) added.push(p);
  }
  const fixes = [...own, ...added].sort((a, b) => a.at - b.at);
  return {
    fixes: fixes.length > T.maxPoints ? thin(fixes, T.maxPoints) : fixes,
    added: added.length,
  };
}

/** The upsert for a flight's track, for the caller's batch. */
export function trackUpsert(
  db: Db,
  flightId: string,
  fixes: readonly TrackFix[],
  source: TrackSource,
  now: number,
  opensky?: { tries: number; status: string | null; at: number },
): D1PreparedStatement {
  const enc = encodeTrack(fixes, source);
  const os = opensky ?? null;
  return db.stmt(
    `INSERT INTO flight_track (flight_id, t0, points, n, source, opensky_tries, opensky_status, opensky_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, COALESCE(?6, 0), ?7, ?9, ?8)
     ON CONFLICT (flight_id) DO UPDATE SET t0 = excluded.t0, points = excluded.points,
       n = excluded.n, source = excluded.source, updated_at = excluded.updated_at,
       opensky_tries = COALESCE(?6, opensky_tries), opensky_status = COALESCE(?7, opensky_status),
       opensky_at = COALESCE(?9, opensky_at)`,
    flightId,
    enc.t0,
    JSON.stringify(enc.pts),
    enc.pts.length,
    source,
    os ? os.tries : null,
    os ? os.status : null,
    now,
    os ? os.at : null,
  );
}
