import {
  adsbArrivalEstimate,
  bestTime,
  CONFIG,
  type FlightView,
  type PositionFix,
} from "@jetward/core";

/*
 * The knock-on line of the inbound view: when the aircraft that will fly
 * us is still in the air, when does it land, and does that leave time to turn it round? The same
 * sum as the server's "inbound aircraft late" alert (core alerts.ts): arrival + the turnaround
 * minimum against our current best departure. Pure.
 */

export interface KnockOn {
  /** Where the arrival time came from: AeroDataBox's inbound leg, or the plane's own fix. */
  source: "aerodatabox" | "adsb";
  /** When the inbound aircraft is expected at our origin (epoch s). */
  lands: number;
  /** The turnaround minimum assumed (s), from CONFIG. */
  turnaround: number;
  /** The earliest we can leave: `lands + turnaround` (epoch s). */
  leaves: number;
  /** Our flight's current best gate departure (epoch s). */
  dep: number;
  /** `leaves - dep`, seconds (negative when there is time to spare). */
  lateBy: number;
  /** `lateBy` is at least `CONFIG.alerts.timeChange`: worth a warning. */
  late: boolean;
}

/**
 * The knock-on estimate, or null when there is nothing to say: no departure time, the flight is
 * already off the gate, or neither AeroDataBox nor the ADS-B fix gives an arrival. `fix` is the
 * inbound aircraft's newest position (the merged `adsb.lastFix`); `now` is epoch seconds.
 */
export function knockOn(
  f: FlightView,
  fix: PositionFix | null | undefined,
  now: number,
): KnockOn | null {
  const gate = f.state.times.gateDep;
  const dep = bestTime(gate);
  if (dep == null || gate.actual != null) return null;
  const i = f.inbound;
  let lands: number | null = null;
  let source: KnockOn["source"] = "aerodatabox";
  // A cancelled inbound leg says nothing about the aircraft in the air: use its own position.
  if (i && i.arr != null && i.status !== "cancelled") {
    lands = i.arr;
  } else if (f.origin.lat != null && f.origin.lon != null) {
    lands = adsbArrivalEstimate(fix, { lat: f.origin.lat, lon: f.origin.lon }, now);
    source = "adsb";
  }
  if (lands == null) return null;
  const turnaround = CONFIG.alerts.inboundTurnaround;
  const leaves = lands + turnaround;
  const lateBy = leaves - dep;
  return {
    source,
    lands,
    turnaround,
    leaves,
    dep,
    lateBy,
    late: lateBy >= CONFIG.alerts.timeChange,
  };
}
