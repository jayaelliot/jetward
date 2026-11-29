import { CONFIG } from "./config.ts";
import { bearingDeg, destinationPoint, distanceKm, interpolate, KT_TO_KMS } from "./geo.ts";
import { flightPhase, isFinished } from "./phase.ts";
import { bestLanding, bestTakeoff } from "./time.ts";
import type { FlightStatus, FlightTimes, LatLon } from "./types.ts";

/** One ADS-B position report. `at` is epoch seconds. */
export interface PositionFix {
  lat: number;
  lon: number;
  at: number;
  /** Ground speed, knots. */
  gsKt?: number | null;
  /** Track over ground, degrees. */
  trackDeg?: number | null;
  altFt?: number | null;
  onGround?: boolean;
  /** Vertical rate, ft/min. Absent on fixes stored before it was kept. */
  rateFpm?: number | null;
}

export type PositionSource = "fix" | "dead_reckoning" | "great_circle" | "schedule" | "arrived";

export interface PlanePosition extends LatLon {
  headingDeg: number;
  source: PositionSource;
}

export interface PositionInput {
  status: FlightStatus;
  times: FlightTimes;
  origin: LatLon;
  dest: LatLon;
  fix?: PositionFix | null;
}

const M = CONFIG.map;

/**
 * Where to draw the plane at `now`: dead reckoning from a fix up to 6 min old, then the
 * great circle towards the destination, then the timetable. No plane before departure or for a
 * cancelled flight; at the destination once landed. Pure.
 */
export function planePosition(input: PositionInput, now: number): PlanePosition | null {
  const { times, origin, dest, fix } = input;
  const phase = flightPhase({ status: input.status, times }, now).phase;
  if (phase === "cancelled" || phase === "diverted" || phase === "unknown") return null;
  if (isFinished(phase)) {
    return { ...dest, headingDeg: bearingDeg(origin, dest), source: "arrived" };
  }
  const landing = bestLanding(times);

  if (fix && fix.at <= now) {
    const age = now - fix.at;
    const usable = !(fix.onGround && age > M.groundFixMaxAge);
    if (usable && age <= M.drawAsIsMaxAge) {
      return {
        lat: fix.lat,
        lon: fix.lon,
        headingDeg: fix.trackDeg ?? bearingDeg(fix, dest),
        source: "fix",
      };
    }
    if (
      usable &&
      age <= M.deadReckonMaxAge &&
      fix.gsKt != null &&
      fix.trackDeg != null &&
      !fix.onGround
    ) {
      const p = destinationPoint(fix, fix.trackDeg, fix.gsKt * KT_TO_KMS * age);
      return { ...p, headingDeg: fix.trackDeg, source: "dead_reckoning" };
    }
    if (
      usable &&
      !fix.onGround &&
      age <= M.greatCircleMaxAge &&
      landing != null &&
      landing > fix.at
    ) {
      const f = Math.min(1, age / (landing - fix.at));
      const p = interpolate(fix, dest, f);
      return { ...p, headingDeg: headingAlong(p, dest, fix), source: "great_circle" };
    }
  }

  const takeoff = bestTakeoff(times);
  if (takeoff == null || landing == null || landing <= takeoff || now < takeoff) return null;
  const f = Math.min(1, (now - takeoff) / (landing - takeoff));
  const p = interpolate(origin, dest, f);
  return { ...p, headingDeg: headingAlong(p, dest, origin), source: "schedule" };
}

function headingAlong(p: LatLon, dest: LatLon, from: LatLon): number {
  // At the destination itself the bearing is undefined; use the bearing of the whole leg.
  return distanceKm(p, dest) < 1 ? bearingDeg(from, dest) : bearingDeg(p, dest);
}
