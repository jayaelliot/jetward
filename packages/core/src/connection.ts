import { CONFIG } from "./config.ts";
import type { PublicFlight } from "./public-flight.ts";
import { bestTime } from "./time.ts";
import type { FlightStatus } from "./types.ts";
import type { FlightView } from "./view.ts";

/*
 * Connections between one person's consecutive legs. Pure: the strip, the list and the detail row all read this one function. It takes a small
 * structural leg, so a `FlightView` (yours) and a `PublicFlight` (a friend's) share the logic; the
 * two adapters below are the only places that know either shape.
 *
 * Buckets (CONFIG.connection, tunable): missed (gap < 0), risky (< 45 min), tight (< 75 min),
 * normal (75 min up to 8 h; "normal" and "relaxed" are one bucket here, nothing tells
 * them apart on screen) and long (8 h or more). `airportChange` is a flag on top: any length,
 * shown as its own pill unless missed/risky/tight already speak.
 */

/** What the pairing needs to know about one leg. */
export interface ConnectionLeg {
  /** Whose leg: "me" or a friend's id. Legs of different people never pair. */
  who: string;
  originIata: string;
  destIata: string;
  /** Where a diverted flight went, when known. */
  divertedTo?: string | null;
  status: FlightStatus;
  /** Best gate (else runway) arrival instant, epoch s. */
  arr: number | null;
  /** Best gate departure instant, epoch s. */
  dep: number | null;
}

export type ConnectionBucket = "missed" | "risky" | "tight" | "normal" | "long";

export interface Connection {
  /** Seconds on the ground; negative when the next flight leaves before this one lands (missed). */
  gapSec: number;
  /** "LHR" at one airport, "LHR to LGW" when the traveller changes airport. */
  at: string;
  bucket: ConnectionBucket;
  airportChange: boolean;
}

/** A `FlightView` as a leg; `who` is "me" for your own, the friend's id for a friend's. */
export function connectionLegOfView(f: FlightView, who: string): ConnectionLeg {
  return {
    who,
    originIata: f.origin.iata,
    destIata: f.dest.iata,
    divertedTo: f.divertedTo,
    status: f.state.status,
    arr: bestTime(f.state.times.gateArr) ?? bestTime(f.state.times.rwyArr),
    dep: bestTime(f.state.times.gateDep),
  };
}

/** A friend's public flight as a leg. */
export function connectionLegOfPublic(p: PublicFlight, who: string): ConnectionLeg {
  return {
    who,
    originIata: p.origin.iata,
    destIata: p.dest.iata,
    divertedTo: p.divertedTo ?? null,
    status: p.status,
    arr: bestTime(p.times.gateArr) ?? bestTime(p.times.rwyArr),
    dep: bestTime(p.times.gateDep),
  };
}

/** The bucket for a gap in seconds. */
export function connectionBucket(gapSec: number): ConnectionBucket {
  const c = CONFIG.connection;
  if (gapSec < 0) return "missed";
  if (gapSec < c.risky) return "risky";
  if (gapSec < c.tight) return "tight";
  if (gapSec < c.long) return "normal";
  return "long";
}

/**
 * The connection from `first` to `second`, or null when they aren't one: different people, either
 * cancelled, a time missing, or too far apart (12 h at one airport, 24 h when the airport changes).
 * Callers pass the legs in departure order. A negative gap at the same airport is a missed
 * connection; at another airport it is no connection at all.
 */
export function connectionBetween(first: ConnectionLeg, second: ConnectionLeg): Connection | null {
  if (first.who !== second.who) return null;
  if (first.status === "cancelled" || second.status === "cancelled") return null;
  if (first.arr == null || second.dep == null) return null;
  const lands = first.status === "diverted" && first.divertedTo ? first.divertedTo : first.destIata;
  const airportChange = lands !== second.originIata;
  const gapSec = second.dep - first.arr;
  const c = CONFIG.connection;
  if (airportChange ? gapSec < 0 || gapSec > c.changeAirportWindow : gapSec > c.sameAirportWindow) {
    return null;
  }
  return {
    gapSec,
    at: airportChange ? `${lands} to ${second.originIata}` : lands,
    bucket: connectionBucket(gapSec),
    airportChange,
  };
}
