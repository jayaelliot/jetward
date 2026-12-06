/**
 * Times for one event (gate or runway). Instants are UTC epoch seconds.
 * - `firstSeen`: the scheduled time when we first saw the flight. Never overwritten; used as a
 *   fallback when no current schedule is known.
 * - `scheduled`: the current scheduled time (airlines re-time flights; this can move).
 * - `estimated`, `actual`: from the provider (or ADS-B for runway actuals).
 */
export interface TimeTriple {
  firstSeen?: number | null;
  scheduled?: number | null;
  estimated?: number | null;
  actual?: number | null;
}

/** Gate times for leaving/reaching the gate, runway times for takeoff/landing. */
export interface FlightTimes {
  gateDep: TimeTriple;
  gateArr: TimeTriple;
  rwyDep: TimeTriple;
  rwyArr: TimeTriple;
}

/** Our derived status. The provider's status only matters for cancelled and diverted. */
export type FlightStatus =
  | "scheduled"
  | "departed"
  | "landed"
  | "arrived"
  | "cancelled"
  | "diverted"
  | "unknown";

export interface LatLon {
  lat: number;
  lon: number;
}

/** The shared, derived state of one physical flight (no private fields, no raw provider data). */
export interface FlightState {
  status: FlightStatus;
  times: FlightTimes;
  depTerminal: string | null;
  depGate: string | null;
  arrTerminal: string | null;
  arrGate: string | null;
  arrBelt: string | null;
  aircraftType: string | null;
  tail: string | null;
}

export const emptyTimes = (): FlightTimes => ({ gateDep: {}, gateArr: {}, rwyDep: {}, rwyArr: {} });
