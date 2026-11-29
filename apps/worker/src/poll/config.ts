import type { fetchAdsb } from "../adsb/adsblol.ts";
import type { FlightProvider } from "../provider/types.ts";
import type { fetchOpenSkyTrack } from "../track/opensky.ts";
import type { fetchTrace } from "../track/trace.ts";

export const TICK = {
  maxFlights: 6,
  maxProviderCalls: 3,
  maxAdsbCalls: 4,
  /** OpenSky path fetches: 2 subrequests each, at most one flight per tick. */
  maxTrackCalls: 1,
  /** adsb.lol full-trace fetches: 1 subrequest each, at most one flight per tick. */
  maxTraceCalls: 1,
  /** Kept for the tick's end: the app_state batch (1) and two owner notices' D1 calls (2 each). */
  tailHold: 5,
  /** Kept per flight: its closing UPDATE, or the error row + retry UPDATE if anything throws. */
  flightHold: 3,
} as const;

export interface TickDeps {
  now: number;
  provider: FlightProvider | null;
  adsb?: typeof fetchAdsb;
  opensky?: typeof fetchOpenSkyTrack;
  trace?: typeof fetchTrace;
}

export interface TickReport {
  due: number;
  providerCalls: number;
  adsbCalls: number;
  /** After-landing OpenSky path fetches. */
  trackCalls: number;
  /** After-landing adsb.lol trace fetches. */
  traceCalls: number;
  alerts: number;
  /** Due flights not started this tick for lack of subrequests (still due next minute). */
  deferredFlights: number;
  /** Flights whose alerts waited for the next tick for lack of subrequests. */
  deferredAlerts: number;
  /** D1 calls + fetches this invocation made (lib/meter.ts). */
  subrequests: number;
}

/** A failed status poll is tried again this long after, once per stage. */
export const POLL_RETRY = { after: 180, perStage: 1 } as const;
