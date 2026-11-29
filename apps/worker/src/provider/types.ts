import type { FlightState } from "@jetward/core";

/**
 * Provider contract. The rest of the Worker only sees these types, so a provider swap
 * touches only src/provider/. Everything here is DERIVED data in our own shape; the raw
 * response text is passed back only so the caller can store it in `provider_raw` (7-day purge).
 */
export interface ProviderAirport {
  iata: string;
  icao: string | null;
  name: string | null;
  /** IANA zone, e.g. "Europe/Amsterdam". */
  tz: string;
  lat: number | null;
  lon: number | null;
}

export interface ProviderFlight {
  /** Operating carrier, IATA (e.g. "KL"). For a codeshare query this is the operator, not the query. */
  operatingCarrier: string;
  /** Operating flight number without carrier and leading zeros (e.g. "1521"). */
  flightNumber: string;
  airlineIcao: string | null;
  /** ICAO callsign if the provider gives it (e.g. "KLM1521"); used for ADS-B matching. */
  callsign: string | null;
  /** Set when the queried number is a marketing (codeshare) number of this operating flight. */
  marketedAs: { carrier: string; number: string } | null;
  /** Local departure date at the origin, "YYYY-MM-DD" (a flight's date). */
  depDate: string;
  origin: ProviderAirport;
  dest: ProviderAirport;
  /** Status, times (UTC epoch seconds; `firstSeen` left unset: the DB owns it), gate, belt, aircraft. */
  state: FlightState;
  divertedTo: string | null;
  distanceKm: number | null;
}

export type ProviderError =
  | "not_found"
  | "bad_request"
  | "auth"
  | "quota"
  | "rate_limited"
  | "server"
  | "network";

export type ProviderResult<T> =
  | { ok: true; data: T; status: number; units: number; ms: number; endpoint: string; raw: string }
  | {
      ok: false;
      error: ProviderError;
      status: number | null;
      /** Units the call still cost (RapidAPI may bill some errors); 0 if none. */
      units: number;
      ms: number;
      endpoint: string;
      raw: string | null;
    };

export interface FlightProvider {
  readonly name: string;
  /** Units one call of each kind costs on the current plan (for the budget check before calling). */
  readonly unitCost: { lookup: number; byRegistration: number };
  /** Flight status by number and LOCAL departure date. May return several legs (multi-leg numbers). */
  lookup(
    carrier: string,
    number: string,
    depDate: string,
  ): Promise<ProviderResult<ProviderFlight[]>>;
  /**
   * External HTTP requests one byRegistration call over this window makes at most (the tick
   * counts them against the invocation's subrequest meter before calling).
   */
  byRegistrationRequests(fromUtc: number, toUtc: number): number;
  /** Flights of one aircraft (registration) in a UTC window, for the inbound leg. */
  byRegistration(
    registration: string,
    fromUtc: number,
    toUtc: number,
  ): Promise<ProviderResult<ProviderFlight[]>>;
}
