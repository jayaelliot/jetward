import type { PassportRegion } from "../regions.ts";
import type { FlightView } from "../view.ts";

export type { PassportRegion } from "../regions.ts";

/** What the stats need from an airport. Coordinates and tz are optional (flights carry their own). */
export interface PassportAirport {
  /** ISO 3166-1 alpha-2. */
  country: string;
  tz?: string | null;
  lat?: number | null;
  lon?: number | null;
}

/** Injected airport lookup, IATA code in, data out (null when unknown). */
export type AirportLookup = (iata: string) => PassportAirport | null;

/** One row of the bundled airports.json: [iata, name, city, country, tz, lat, lon]. */
export type AirportRow = readonly [
  iata: string,
  name: string,
  city: string,
  country: string,
  tz: string,
  lat: number | null,
  lon: number | null,
];
/** The slice of FlightView the stats read (a full FlightView fits). */
export type PassportFlight = Pick<
  FlightView,
  | "id"
  | "carrier"
  | "depDate"
  | "origin"
  | "dest"
  | "state"
  | "divertedTo"
  | "distanceKm"
  | "adsb"
  | "role"
> &
  Partial<Pick<FlightView, "track">>;
// ---- Output ----------------------------------------------------------------------------------

export interface LongestFlight {
  flightId: string;
  distanceKm: number;
  durationSec: number;
  origin: string;
  dest: string;
}

export interface PassportTotals {
  flights: number;
  /** Rounded to whole km. */
  distanceKm: number;
  /** Block time summed, seconds. */
  flightTimeSec: number;
  /** Distinct airports (departed from or landed at). */
  airports: number;
  /** Visits = stays, connections included. */
  airportVisits: number;
  /** Distinct operating carriers. */
  airlines: number;
  /** Distinct countries with a stay of 8 h or more; connections don't count. */
  countries: number;
  /** Longest by block time (the app shows its duration); ties go to the longer distance, then the earlier flight. */
  longestFlight: LongestFlight | null;
  /** Flights longer than CONFIG.stats.longHaulKm. */
  longHaulFlights: number;
  /** The sets behind the counts, sorted. */
  airportCodes: string[];
  countryCodes: string[];
  airlineCodes: string[];
}

export interface PassportStamp {
  country: string;
  /** Stamp shape bucket; null only for a country with no mapping (Antarctica, unknown codes). */
  region: PassportRegion | null;
  /** Local date at the landing airport, "YYYY-MM-DD". */
  date: string;
  /** Landing instant, epoch seconds. */
  at: number;
  flightId: string;
  /** Airport it first landed at. */
  airport: string;
  year: number;
}

export interface PassportYear extends PassportTotals {
  year: number;
  /** Stamps first earned this year (chronological). */
  stamps: PassportStamp[];
  /** Same as stamps.length, the "5 countries" on a visa page. */
  newCountries: number;
}

export interface PassportRoute {
  /** Alphabetically first code of the undirected pair. */
  a: string;
  b: string;
  /** All flights between the two, either direction. */
  count: number;
  /** Flights a to b and b to a. */
  forward: number;
  backward: number;
  /** Great-circle km when both coordinates are known. */
  distanceKm: number | null;
  /** Arc width in px, CONFIG.passport.arcWidth*Px by frequency. */
  widthPx: number;
  /** True when one end is the home airport. */
  touchesHome: boolean;
  /**
   * The paths actually flown on this route, where recorded: [lon, lat] from
   * the departure airport through the fixes to where it landed, at most
   * CONFIG.passport.routePathPoints each. Empty when no flight on it has a path.
   */
  paths?: [number, number][][];
  aLatLon: { lat: number; lon: number } | null;
  bLatLon: { lat: number; lon: number } | null;
}

export interface PassportAirportVisits {
  iata: string;
  /** Stays at the airport, connections included. */
  visits: number;
  /** Of those, stays under 8 h ("Dubai · 3 connections"). */
  connections: number;
}

export interface PassportHolder {
  /** First counted flight. */
  flyingSince: { flightId: string; date: string; at: number } | null;
  /** Airport with the most departures; tie goes to the one used earliest. */
  homeAirport: string | null;
  homeCountry: string | null;
  /** Lifetime km ÷ CONFIG.passport.earthCircumferenceKm. */
  timesAroundEarth: number;
  /** Lifetime km ÷ CONFIG.passport.moonDistanceKm. */
  timesToMoon: number;
}

export interface PassportAirportExtreme {
  iata: string;
  lat: number;
  lon: number;
}

export interface PassportExtras {
  shortestFlight: LongestFlight | null;
  extremes: {
    northernmost: PassportAirportExtreme | null;
    southernmost: PassportAirportExtreme | null;
    easternmost: PassportAirportExtreme | null;
    westernmost: PassportAirportExtreme | null;
    furthestFromHome: { iata: string; distanceKm: number } | null;
  };
  topAirlines: { carrier: string; flights: number }[];
  topAircraft: { aircraftType: string; flights: number }[];
  tails: { tail: string; flights: number; aircraftType: string | null }[];
  punctuality: {
    tracked: number;
    avgDepDelaySec: number;
    onTimeShare: number;
    worst: {
      flightId: string;
      delaySec: number;
      origin: string;
      dest: string;
      date: string;
    };
  } | null;
  habits: {
    busiestMonth: { month: number; flights: number } | null;
    favouriteWeekday: { weekday: number; flights: number } | null;
    redEyes: number;
    dayFlights: number;
    nightFlights: number;
  };
  biggestYear: { year: number; distanceKm: number } | null;
}

export interface PassportData {
  /** Lifetime. */
  totals: PassportTotals;
  /** One entry per year with at least one counted flight, ascending. */
  years: PassportYear[];
  holder: PassportHolder;
  /** Every stamp, chronological (one per country, at its first landing). */
  stamps: PassportStamp[];
  /** All undirected routes, most flown first. */
  routes: PassportRoute[];
  /** First CONFIG.passport.topRoutes of `routes`. */
  topRoutes: PassportRoute[];
  /** All airports by visits, most visited first. */
  airportVisits: PassportAirportVisits[];
  /** First CONFIG.passport.topAirports of `airportVisits`. */
  topAirports: PassportAirportVisits[];
  /** Additional lifetime stats, all derived from counted legs. */
  extras: PassportExtras;
}
/** One counted flight with its derived instants, distance and block time. */
export interface PassportLeg {
  f: PassportFlight;
  origin: string;
  /** Airport actually landed at. */
  landed: string;
  landedTz: string;
  depAt: number;
  arrAt: number;
  dist: number;
  durSec: number;
  year: number;
  diverted: boolean;
}
/** A traveller flight that is not (yet) a counted leg: still to fly, or in the air. */
export interface PendingDeparture {
  origin: string;
  depAt: number;
}
export interface Visit {
  iata: string;
  year: number;
  /** Shorter than CONFIG.stats.airportVisitGap (or a last landing still under it). */
  connection: boolean;
  /** Set when the stay began with a landing (stamps come only from landings). */
  landing: PassportLeg | null;
  /** When the stay began (landing time, or the departure for a stay opened by a departure). */
  at: number;
}
export interface PassportOptions {
  /** IATA code the holder chose as home (Settings); unknown codes fall back to most departures. */
  homeAirport?: string | null;
}
