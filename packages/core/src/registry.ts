import { type AlertContext, detectChanges, formatAlert, type NotifiedState } from "./alerts.ts";
import { parseFlightNumber } from "./flightNumber.ts";
import { distanceKm } from "./geo.ts";
import {
  type AirportRow,
  airportLookupFromRows,
  computePassport,
  type PassportFlight,
} from "./passport.ts";
import {
  countdown,
  flightPhase,
  flightProgress,
  formatDuration,
  type PhaseInput,
} from "./phase.ts";
import { type PositionInput, planePosition } from "./position.ts";
import { bestTime, localDate, localTime, zonedToUtc } from "./time.ts";
import type { FlightState, FlightTimes, LatLon } from "./types.ts";

/**
 * Functions the fixture harness can call by name, each taking ONE JSON input.
 * Multi-argument functions are wrapped; `now` is always part of the input (no clock access).
 */
export const registry = {
  bestTime,
  flightPhase: (i: PhaseInput & { now: number }) => flightPhase(i, i.now),
  countdown: (i: { target: number; now: number; happened?: boolean }) =>
    countdown(i.target, i.now, i.happened ?? false),
  formatDuration: (i: { seconds: number }) => formatDuration(i.seconds),
  flightProgress: (i: { times: FlightTimes; now: number }) => flightProgress(i.times, i.now),
  planePosition: (i: PositionInput & { now: number }) => planePosition(i, i.now),
  distanceKm: (i: { a: LatLon; b: LatLon }) => Math.round(distanceKm(i.a, i.b)),
  parseFlightNumber: (i: { text: string }) => parseFlightNumber(i.text),
  localDateTime: (i: { at: number; tz: string }) =>
    `${localDate(i.at, i.tz)} ${localTime(i.at, i.tz)}`,
  zonedToUtc: (i: { date: string; time: string; tz: string }) => zonedToUtc(i.date, i.time, i.tz),
  computePassport: (i: { flights: PassportFlight[]; airports: AirportRow[]; now: number }) =>
    computePassport(i.flights, airportLookupFromRows(i.airports), i.now),
  detectChanges: (i: { prev: NotifiedState | null; state: FlightState; ctx: AlertContext }) =>
    detectChanges(i.prev, i.state, i.ctx),
  formatAlert: (i: {
    label: string;
    changes: Parameters<typeof formatAlert>[1];
    firstName?: string;
  }) => formatAlert(i.label, i.changes, i.firstName),
} as const satisfies Record<string, (input: never) => unknown>;
