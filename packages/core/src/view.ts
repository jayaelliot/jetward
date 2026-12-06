import type { PositionFix } from "./position.ts";
import type { FlightTrack } from "./track.ts";
import type { FlightState, FlightStatus } from "./types.ts";

/** What the API sends a signed-in user about one of their flights (shared client/server type). */
export interface AirportRef {
  iata: string;
  tz: string;
  lat: number | null;
  lon: number | null;
}

export interface BookingFields {
  seat: string | null;
  cabin: string | null;
  reason: string | null;
  notes: string | null;
  pnr: string | null;
}

export const BOOKING_FIELDS = ["seat", "cabin", "reason", "notes", "pnr"] as const;
export type BookingField = (typeof BOOKING_FIELDS)[number];

export interface FlightView {
  /** Shared flight row id (also the route: /f/<id>). */
  id: string;
  /** Changes whenever the flight or the user's link changes. */
  etag: string;
  /** Operating designator, "KL 1521". */
  label: string;
  /** Codeshare number the user added it under, if different ("AF 8231"). */
  marketing: string | null;
  carrier: string;
  number: string;
  depDate: string;
  origin: AirportRef;
  dest: AirportRef;
  state: FlightState;
  divertedTo: string | null;
  distanceKm: number | null;
  inbound: { flight: string; origin: string; status: FlightStatus; arr: number | null } | null;
  /** Runway times and the last fix ADS-B established (server side, adsb.lol). */
  adsb: { takeoffAt: number | null; landedAt: number | null; lastFix: PositionFix | null } | null;
  /**
   * The landing time (`state.times.rwyArr.actual`) is our own estimate: the flight went
   * quiet and nobody saw it land. Absent once a real landing replaces it.
   */
  landingEstimated?: boolean;
  /**
   * The recorded flown path, when ADS-B sampled the flight. Grows while airborne:
   * each new point moves the flight's rev, so the sync feed carries the whole line again.
   */
  track?: FlightTrack | null;
  /** Last provider poll ("last checked HH:MM"). */
  lastCheckedAt: number | null;
  checkNowAt: number | null;
  manual: boolean;
  role: "traveller" | "follower";
  booking: BookingFields;
  /** Per-field edit times (epoch ms) for last-write-wins. */
  fieldTimes: Partial<Record<BookingField, number>>;
  createdAt: number;
}

/** One alert-log entry. */
export interface AlertEntry {
  id: number;
  flightId: string;
  label: string;
  kind: string;
  summary: string;
  pushStatus: string | null;
  at: number;
  /** Only on a friend's alert: who it is about (first name) and whether it can still be opened. */
  friendId?: string;
  friendName?: string;
  friendOpen?: boolean;
}

export interface SyncResponse {
  cursor: number;
  /** True when `flights` is the complete set (first sync, or the cursor was too old). */
  full: boolean;
  flights: FlightView[];
  /** Flight ids the user no longer has. */
  removed: string[];
  alerts: AlertEntry[];
}
