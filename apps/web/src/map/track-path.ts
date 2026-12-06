import {
  bearingDeg,
  bestLanding,
  CONFIG,
  distanceKm,
  type FlightView,
  fixAt,
  greatCirclePath,
  interpolate,
  isAirborne,
  isFinished,
  type LatLon,
  type PlanePosition,
  planePosition,
  trackFixes,
} from "@jetward/core";
import { phaseOf } from "../lib/describe.ts";
import { type Coord, unwrapLonNear } from "./geo-split.ts";
import { positionInput, type RouteEndpoints } from "./route-input.ts";

/*
 * The recorded flown path on the map. Pure.
 *
 * - Airborne, fix ≤ 10 min old: solid from the origin along the recorded fixes to the plane
 *   (planePosition: the fix, dead-reckoned up to 6 min, then along the great circle), dotted
 *   great circle from the plane to the destination. The plane is filled.
 * - Airborne, fix older (feed gap, or the phone offline): solid only as far as the last recorded
 *   fix; dotted great circle from there to the destination, and the plane hollow ON that dotted
 *   line at the time-proportional point between the last fix and the scheduled landing. Solid
 *   means seen, dotted means estimated, and the hollow plane says the same of itself.
 * - Landed (or any finished phase): solid origin → fixes → destination; no plane, no dots.
 * - Replay of a landed flight: drawn as if live at the replay time, the plane
 *   filled on the recorded path, the rest of the recorded path dotted.
 * - Segments longer than one route step (100 km, e.g. an ocean gap) are drawn as great circles.
 * - Stretches that were not seen are drawn as a dashed "gap", not solid: a hop
 *   between fixes more than 20 min apart, and the hop from the origin to the first fix (or from
 *   the last fix to the destination once landed) when that fix is more than 80 km away.
 * - Longitudes are unwrapped along the line, so it stays continuous across the antimeridian.
 */

export interface TrackDrawing {
  /** What was flown, as one continuous line (seen and gaps together). */
  done: Coord[];
  /** `done` cut into what was seen (solid) and what was not (dashed gap), in order. */
  flown: { kind: "seen" | "gap"; coords: Coord[] }[];
  /** Dotted: what is still to fly (estimate). Empty once landed. */
  todo: Coord[];
  plane: { at: Coord; heading: number; hollow: boolean } | null;
  /** Origin and destination as drawn (unwrapped to match the line). */
  origin: Coord;
  dest: Coord;
  /** Changes when the drawing changes. */
  key: string;
}

const STEP_KM = CONFIG.map.routeStepKm;

/** Append `to` to `out`, as a great circle when the hop is long; longitudes stay continuous. */
function pushLeg(out: Coord[], to: LatLon) {
  const last = out[out.length - 1];
  if (!last) {
    out.push([to.lon, to.lat]);
    return;
  }
  const from = { lat: last[1], lon: last[0] };
  if (distanceKm(from, to) <= STEP_KM) {
    const c: Coord = [unwrapLonNear(to.lon, last[0]), to.lat];
    if (c[0] !== last[0] || c[1] !== last[1]) out.push(c);
    return;
  }
  const gc = greatCirclePath(from, to);
  const shift = Math.round((last[0] - (gc[0]?.[0] ?? last[0])) / 360) * 360;
  for (const c of gc.slice(1)) out.push([c[0] + shift, c[1]]);
}

function chain(points: readonly LatLon[]): Coord[] {
  const out: Coord[] = [];
  for (const p of points) pushLeg(out, p);
  return out;
}

type Stop = LatLon & { at?: number };

/** Whether the hop a → b was not seen: too long in time, or an airport end too far from its fix. */
function isGap(a: Stop, b: Stop): boolean {
  const T = CONFIG.track;
  if (a.at != null && b.at != null) return b.at - a.at > T.drawGapSec;
  return distanceKm(a, b) > T.drawGapKm;
}

/**
 * Chain `stops` (an airport has no `at`; fixes do) into one continuous line, cut into seen and
 * gap stretches. Neighbouring stretches share their joining coordinate.
 */
function chainFlown(stops: readonly Stop[]): Pick<TrackDrawing, "done" | "flown"> {
  const done: Coord[] = [];
  const flown: TrackDrawing["flown"] = [];
  let prev: Stop | null = null;
  for (const p of stops) {
    const from = done.length - 1;
    pushLeg(done, p);
    if (prev && done.length - 1 > from) {
      const kind = isGap(prev, p) ? "gap" : "seen";
      const piece = done.slice(from);
      const tail = flown[flown.length - 1];
      if (tail?.kind === kind) tail.coords.push(...piece.slice(1));
      else flown.push({ kind, coords: piece });
    }
    prev = p;
  }
  return { done, flown };
}

/** A great circle from `from` (an unwrapped coordinate) to `to`, continuing its longitude. */
function arcFrom(from: Coord, to: LatLon): Coord[] {
  const out: Coord[] = [from];
  pushLeg(out, to);
  // pushLeg keeps a short hop straight: fine, it's under one route step.
  return out;
}

/** Fresh means anchored to an ADS-B fix at most CONFIG.track.freshFix old. */
export function isFreshFix(f: FlightView, now: number): boolean {
  const fix = f.adsb?.lastFix;
  return (
    fix != null && !fix.onGround && fix.at <= now + 60 && now - fix.at <= CONFIG.track.freshFix
  );
}

/**
 * Where the hollow plane goes when the last fix is stale: along the great circle from the last
 * recorded fix towards the destination, by the time elapsed against the scheduled landing.
 */
function staleAlong(
  last: LatLon & { at: number },
  dest: LatLon,
  landing: number | null,
  now: number,
) {
  if (landing == null || landing <= last.at) return null;
  const f = Math.max(0, Math.min(1, (now - last.at) / (landing - last.at)));
  const p = interpolate(last, dest, f);
  const heading = distanceKm(p, dest) < 1 ? bearingDeg(last, dest) : bearingDeg(p, dest);
  return { ...p, heading };
}

/**
 * The drawing for a flight with a recorded path, or null to keep today's arc. `replayAt` (a
 * landed flight's replay time) draws the plane where the path had it then.
 */
export function trackDrawing(
  f: FlightView,
  ep: RouteEndpoints,
  now: number,
  replayAt: number | null = null,
): TrackDrawing | null {
  const fixes = trackFixes(f.track).filter((p) => p.at <= now + 60);
  if (fixes.length === 0) return null;
  const phase = phaseOf(f, now).phase;
  const last = fixes[fixes.length - 1] as (typeof fixes)[number];
  const tag = `${f.id}:trk${fixes.length}@${last.at}`;

  if (isFinished(phase) && replayAt != null) {
    const p = fixAt(fixes, replayAt);
    if (p) {
      const before = fixes.slice(0, p.index).filter((x) => x.at < p.at);
      const { done, flown } = chainFlown([ep.origin, ...before, p]);
      const at = done[done.length - 1] as Coord;
      const todo: Coord[] = [at];
      for (const x of [...fixes.slice(p.index).filter((y) => y.at > p.at), ep.dest]) {
        pushLeg(todo, x);
      }
      return {
        done: done.length >= 2 ? done : [],
        flown,
        todo,
        plane: { at, heading: p.headingDeg, hollow: false },
        origin: done[0] as Coord,
        dest: todo[todo.length - 1] as Coord,
        key: `${tag}:replay@${Math.round(p.at)}`,
      };
    }
  }

  if (isFinished(phase)) {
    const { done, flown } = chainFlown([ep.origin, ...fixes, ep.dest]);
    return {
      done,
      flown,
      todo: [],
      plane: null,
      origin: done[0] as Coord,
      dest: done[done.length - 1] as Coord,
      key: `${tag}:landed`,
    };
  }
  if (!isAirborne(phase)) return null;

  const fresh = isFreshFix(f, now);
  const pos: PlanePosition | null = fresh ? planePosition(positionInput(f, ep), now) : null;
  if (fresh && pos && pos.source !== "arrived") {
    // The plane is at (or dead-reckoned from) a fresh fix, so the hop to it counts as seen.
    const { done, flown } = chainFlown([ep.origin, ...fixes, { ...pos, at: last.at }]);
    const at = done[done.length - 1] as Coord;
    const todo = arcFrom(at, ep.dest);
    return {
      done,
      flown,
      todo,
      plane: { at, heading: pos.headingDeg, hollow: false },
      origin: done[0] as Coord,
      dest: todo[todo.length - 1] as Coord,
      key: `${tag}:live@${at.map((n) => n.toFixed(3)).join(",")}`,
    };
  }

  // Stale or offline: solid to the last fix, dotted from there, hollow plane on the dots.
  const { done, flown } = chainFlown([ep.origin, ...fixes]);
  const end = done[done.length - 1] as Coord;
  const todo = arcFrom(end, ep.dest);
  const est = staleAlong(last, ep.dest, bestLanding(f.state.times), now);
  let plane: TrackDrawing["plane"] = null;
  if (est) {
    const probe = chain([last, est]);
    const p = probe[probe.length - 1] as Coord;
    plane = { at: [unwrapLonNear(p[0], end[0]), p[1]], heading: est.heading, hollow: true };
  }
  return {
    done: done.length >= 2 ? done : [],
    flown,
    todo,
    plane,
    origin: done[0] as Coord,
    dest: todo[todo.length - 1] as Coord,
    key: `${tag}:stale@${plane ? plane.at.map((n) => n.toFixed(2)).join(",") : "-"}`,
  };
}
