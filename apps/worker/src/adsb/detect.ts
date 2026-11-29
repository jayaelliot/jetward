import { bearingDeg, distanceKm, type LatLon } from "@jetward/core";
import type { AdsbMemory } from "../flights/service.ts";
import type { AdsbAircraft } from "./adsblol.ts";

/**
 * Took off / landed from ADS-B. Pure. The aircraft is looked up by registration, so it
 * may be flying another leg (the inbound one before ours, the next one after): every rule below
 * checks position relative to OUR origin and destination.
 */
export const DETECT = {
  /** A takeoff is recognised up to this far from the origin. */
  depRadiusKm: 250,
  /** "Landed" when on the ground this close to the destination... */
  arrGroundKm: 30,
  /** ...or slow and low this close. */
  arrLowKm: 20,
  arrLowFt: 2000,
  arrLowKt: 80,
  /** A plane last seen low near the destination and gone from the feed this long has landed. */
  vanishAfter: 4 * 60,
  vanishKm: 25,
  vanishFt: 4000,
  /**
   * High airports: barometric altitude never drops under the limits above
   * at a field 5,000 ft up, so very close to the destination speed alone decides.
   */
  arrNearKm: 10,
  vanishNearKm: 12,
  vanishNearKt: 200,
  /**
   * A takeoff nobody saw near the origin is accepted en route: past the origin
   * radius, flying towards the destination, on the leg's corridor, at cruise speed.
   */
  enRouteDeg: 60,
  enRouteDetour: 1.3,
  enRouteSlackKm: 100,
  enRouteMinKt: 120,
  /**
   * The aircraft's next leg: last seen this close to the destination, then nothing
   * for this long, then farther away again: it landed in between.
   */
  lostKm: 80,
  lostAfter: 15 * 60,
  lostAwayKm: 20,
  /** A diverted flight has landed, wherever it is, under this speed... */
  anywhereKt: 60,
  /** ...and a ground fix counts only this long after takeoff (not the takeoff roll). */
  anywhereAfter: 5 * 60,
} as const;

const KT_TO_KMS = 1.852 / 3600;

function angleDiff(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

export interface DetectInput {
  /** The matching aircraft, or null when the feed has none. */
  aircraft: AdsbAircraft | null;
  origin: LatLon;
  dest: LatLon;
  now: number;
  memory: AdsbMemory;
  /**
   * Earliest our takeoff can have been (the best gate departure, less a margin). Given, a plane
   * found en route after that time is taken as ours; without it only the near-origin rule runs.
   */
  takeoffNotBefore?: number | null;
  /** The flight is diverted: a landing counts anywhere, not only at the destination. */
  anywhere?: boolean;
}

export function detect(input: DetectInput): AdsbMemory {
  const { aircraft, origin, dest, now, memory } = input;
  const anywhere = input.anywhere === true;
  const mem: AdsbMemory = { ...memory, lastCheckAt: now };

  if (!aircraft || aircraft.lat == null || aircraft.lon == null) {
    // Vanished near the destination while low: it landed (coverage often ends on the ground).
    const f = memory.lastFix;
    if (
      memory.landedAt == null &&
      memory.takeoffAt != null &&
      f &&
      !f.onGround &&
      now - f.at >= DETECT.vanishAfter
    ) {
      const alt = f.altFt ?? Number.POSITIVE_INFINITY;
      const gs = f.gsKt ?? Number.POSITIVE_INFINITY;
      const km = distanceKm(f, dest);
      const lowNear = km <= DETECT.vanishKm && alt <= DETECT.vanishFt;
      const slowVeryNear = km <= DETECT.vanishNearKm && gs <= DETECT.vanishNearKt;
      const lowAnywhere = anywhere && alt <= DETECT.vanishFt && gs <= DETECT.vanishNearKt;
      if (lowNear || slowVeryNear || lowAnywhere) mem.landedAt = f.at + 60;
    }
    return mem;
  }

  const pos = { lat: aircraft.lat, lon: aircraft.lon };
  const at = now - Math.max(0, Math.round(aircraft.seenPos ?? 0));
  const fix = {
    ...pos,
    at,
    gsKt: aircraft.gsKt,
    trackDeg: aircraft.trackDeg,
    altFt: aircraft.altFt,
    onGround: aircraft.onGround,
    rateFpm: aircraft.rateFpm,
  };
  const fromOrigin = distanceKm(origin, pos);
  const toDest = distanceKm(pos, dest);
  const legKm = distanceKm(origin, dest);

  if (memory.takeoffAt == null && !aircraft.onGround) {
    // Ours if near the origin and moving away from it (not the inbound leg descending into it).
    const away =
      aircraft.trackDeg != null && fromOrigin > 2
        ? angleDiff(aircraft.trackDeg, bearingDeg(origin, pos)) < 90
        : (aircraft.rateFpm ?? 0) > 300;
    const prevOnGroundAtOrigin =
      memory.lastFix?.onGround === true && distanceKm(origin, memory.lastFix) < 10;
    if (fromOrigin <= DETECT.depRadiusKm && toDest < legKm + 50 && (away || prevOnGroundAtOrigin)) {
      // Back-date by distance flown at the current ground speed, never before the last ground fix.
      const speed = (aircraft.gsKt ?? 0) * KT_TO_KMS;
      let takeoffAt = speed > 0.03 ? Math.round(at - fromOrigin / speed) : at;
      takeoffAt = Math.max(takeoffAt, at - 30 * 60);
      if (prevOnGroundAtOrigin && memory.lastFix)
        takeoffAt = Math.max(takeoffAt, memory.lastFix.at);
      mem.takeoffAt = Math.min(takeoffAt, at);
    } else if (
      input.takeoffNotBefore != null &&
      at >= input.takeoffNotBefore &&
      fromOrigin > DETECT.depRadiusKm &&
      aircraft.trackDeg != null &&
      (aircraft.gsKt ?? 0) >= DETECT.enRouteMinKt &&
      angleDiff(aircraft.trackDeg, bearingDeg(pos, dest)) < DETECT.enRouteDeg &&
      fromOrigin + toDest <= legKm * DETECT.enRouteDetour + DETECT.enRouteSlackKm
    ) {
      // Found en route: the takeoff is the distance flown at this speed ago, never before the
      // flight could have left. Approximate, and flagged as such.
      const flown = fromOrigin / ((aircraft.gsKt ?? 0) * KT_TO_KMS);
      mem.takeoffAt = Math.min(at, Math.max(Math.round(at - flown), input.takeoffNotBefore));
      mem.takeoffLate = true;
    }
  }

  const tookOffAt = memory.takeoffAt ?? mem.takeoffAt ?? null;
  if (memory.landedAt == null && tookOffAt != null) {
    // The aircraft's next leg: it was close to the destination, went unseen, and is now farther
    // away. It landed in between; this fix isn't ours and stays out of the memory and the path.
    const prev = memory.lastFix;
    if (memory.takeoffAt != null && prev && !prev.onGround && !anywhere) {
      const prevToDest = distanceKm(prev, dest);
      if (
        at - prev.at >= DETECT.lostAfter &&
        prevToDest <= DETECT.lostKm &&
        toDest > prevToDest + DETECT.lostAwayKm
      ) {
        const speed = Math.max(prev.gsKt ?? 0, 140) * KT_TO_KMS;
        mem.landedAt = Math.min(at, Math.round(prev.at + prevToDest / speed + 120));
        return mem;
      }
    }
    const gs = aircraft.gsKt ?? Number.POSITIVE_INFINITY;
    const onGroundAtDest = aircraft.onGround && toDest <= DETECT.arrGroundKm;
    const slowLowAtDest =
      toDest <= DETECT.arrLowKm &&
      gs <= DETECT.arrLowKt &&
      ((aircraft.altFt ?? Number.POSITIVE_INFINITY) <= DETECT.arrLowFt ||
        toDest <= DETECT.arrNearKm);
    const downAnywhere =
      anywhere &&
      at - tookOffAt >= DETECT.anywhereAfter &&
      (aircraft.onGround || gs <= DETECT.anywhereKt);
    if (onGroundAtDest || slowLowAtDest || downAnywhere) mem.landedAt = at;
  }

  mem.lastFix = fix;
  return mem;
}

/** Pick our aircraft from a lookup result (a callsign lookup can return several). */
export function pickAircraft(
  list: AdsbAircraft[],
  want: { registration: string | null; callsign: string | null },
): AdsbAircraft | null {
  const reg = want.registration?.replaceAll("-", "").toUpperCase();
  const byReg = reg ? list.find((a) => a.registration?.replaceAll("-", "") === reg) : undefined;
  if (byReg) return byReg;
  const cs = want.callsign?.toUpperCase();
  const byCs = cs ? list.find((a) => a.callsign === cs) : undefined;
  return byCs ?? (list.length === 1 ? (list[0] ?? null) : null);
}
