import { adsbArrivalEstimate, bestTime } from "@jetward/core";
import type { AdsbResult } from "../adsb/adsblol.ts";
import { detect, pickAircraft } from "../adsb/detect.ts";
import { adsbOf, type FlightRow, stateOf } from "../flights/service.ts";
import { appendFix, fixBelongs, type TrackState } from "../track/track.ts";
import type { RowUpdate } from "./record.ts";

const TAKEOFF_MARGIN = 15 * 60;
export const PARKED_KM = 5;

/** The ADS-B landing estimate of an airborne flight with a fresh fix, else null. */
export function landingEstimate(row: FlightRow, now: number): number | null {
  if (row.dest_lat == null || row.dest_lon == null) return null;
  if (row.dep_rwy_act == null || row.arr_rwy_act != null || row.arr_gate_act != null) return null;
  if (row.status === "cancelled" || row.status === "diverted") return null;
  return adsbArrivalEstimate(adsbOf(row).lastFix, { lat: row.dest_lat, lon: row.dest_lon }, now);
}

/** The flight row's UPDATE … RETURNING * for what an ADS-B answer established. */
export function adsbUpdate(
  row: FlightRow,
  res: Extract<AdsbResult, { ok: true }>,
  now: number,
  track: TrackState,
): RowUpdate & { track: TrackState | null } {
  const mem0 = adsbOf(row);
  const ac = pickAircraft(res.aircraft, { registration: row.tail, callsign: row.callsign });
  // The caller only gets here with coordinates (tick step 3).
  const gateDep = bestTime(stateOf(row).times.gateDep);
  const mem = detect({
    aircraft: ac,
    origin: { lat: row.origin_lat as number, lon: row.origin_lon as number },
    dest: { lat: row.dest_lat as number, lon: row.dest_lon as number },
    now,
    memory: mem0,
    takeoffNotBefore: gateDep == null ? null : gateDep - TAKEOFF_MARGIN,
    anywhere: row.status === "diverted",
  });
  const tookOff = mem.takeoffAt != null && mem0.takeoffAt == null;
  const landed = mem.landedAt != null && mem0.landedAt == null;
  const sets = ["adsb_json = ?"];
  const args: (string | number | null)[] = [JSON.stringify(mem)];
  if (ac?.hex && !row.icao24) {
    sets.push("icao24 = ?");
    args.push(ac.hex);
  }
  const registration = ac?.registration;
  const tail =
    !row.tail && registration && mem.takeoffAt != null ? registration.toUpperCase() : null;
  const fillsTail = tail != null;
  if (tail != null) {
    sets.push("tail = ?");
    args.push(tail);
  }
  if (tookOff) {
    sets.push(
      "dep_rwy_act = ?",
      "status = CASE WHEN status = 'scheduled' THEN 'departed' ELSE status END",
    );
    args.push(mem.takeoffAt ?? null);
  }
  if (landed) {
    sets.push(
      "arr_rwy_act = ?",
      "status = CASE WHEN status IN ('scheduled','departed') THEN 'landed' ELSE status END",
    );
    args.push(mem.landedAt ?? null);
  }
  // The recorded path: a fix between our takeoff and landing is appended (deduped by time,
  // thinned past the cap). Each new point moves rev, so the sync feed carries the longer line and
  // the new last fix to the app.
  const fix = mem.lastFix;
  const grown =
    fix && fix !== mem0.lastFix && fixBelongs(fix, mem, row.dep_rwy_act, mem0.landedAt ?? null)
      ? appendFix(track.fixes, { at: fix.at, lat: fix.lat, lon: fix.lon, altFt: fix.altFt })
      : null;
  if (tookOff || landed || grown || fillsTail) {
    sets.push("rev = rev + 1", "updated_at = ?");
    args.push(now);
  }
  return {
    sql: `UPDATE flight SET ${sets.join(", ")} WHERE id = ? RETURNING *`,
    args: [...args, row.id],
    track: grown ? { ...track, fixes: grown } : null,
  };
}
