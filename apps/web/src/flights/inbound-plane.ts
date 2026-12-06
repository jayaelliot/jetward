import {
  adsbArrivalEstimate,
  bearingDeg,
  distanceKm,
  type FlightView,
  isAirborne,
  isFinished,
} from "@jetward/core";
import { phaseOf } from "../lib/describe.ts";

/*
 * "Where is my plane". Before take-off the server looks up the flight's
 * aircraft by tail on adsb.lol (from 3 h out, every 10 min) and keeps its last fix: this says
 * what that fix means for us. Pure.
 */

/** A fix older than this says nothing about now (the server checks every 10 min). */
const FRESH_S = 25 * 60;
/** Parked: on the ground this close to our origin, seen within this long. */
const PARKED_KM = 5;
const PARKED_FRESH_S = 3 * 3600;
/** Heading our way: track within this of the bearing to our origin. */
const TOWARDS_DEG = 60;

export type InboundPlane =
  | { kind: "parked"; tail: string | null }
  | { kind: "inbound"; tail: string | null; km: number; eta: number | null }
  | { kind: "away"; tail: string | null; km: number; onGround: boolean };

export function inboundPlane(f: FlightView, now: number): InboundPlane | null {
  const fix = f.adsb?.lastFix;
  if (!fix || f.adsb?.takeoffAt != null || f.state.times.rwyDep.actual != null) return null;
  if (f.state.status === "cancelled" || f.state.status === "diverted") return null;
  const phase = phaseOf(f, now).phase;
  if (isAirborne(phase) || isFinished(phase)) return null;
  if (f.origin.lat == null || f.origin.lon == null) return null;
  const origin = { lat: f.origin.lat, lon: f.origin.lon };
  const age = now - fix.at;
  const km = distanceKm(fix, origin);
  const tail = f.state.tail;
  if (fix.onGround && km <= PARKED_KM && age <= PARKED_FRESH_S) return { kind: "parked", tail };
  if (age > FRESH_S || age < -60) return null;
  if (!fix.onGround && fix.trackDeg != null) {
    const off = Math.abs(((fix.trackDeg - bearingDeg(fix, origin) + 540) % 360) - 180);
    if (off <= TOWARDS_DEG) {
      return { kind: "inbound", tail, km, eta: adsbArrivalEstimate(fix, origin, now) };
    }
  }
  return { kind: "away", tail, km, onGround: fix.onGround === true };
}

/**
 * The inbound view: our aircraft is in the air, before our own take-off, so the Live
 * card, the knock-on line and the map focus apply to it. The same test the live loop uses. Pure.
 */
export function inboundInAir(f: FlightView, now: number): boolean {
  if (f.manual) return false;
  const ip = inboundPlane(f, now);
  return ip != null && (ip.kind === "inbound" || (ip.kind === "away" && !ip.onGround));
}
