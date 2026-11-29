import {
  type AirportLookup,
  computePassport,
  type PassportAirport,
  type PassportData,
  type PassportFlight,
  type PassportRoute,
} from "@jetward/core";
import { type PassportScene, passportSceneOf, routeKey } from "../../map/passport-layers.ts";
import { countryName } from "../../ref/country-names.ts";
import { type DistanceUnit, int, plural } from "./format.ts";
import { distance } from "./model.ts";
import { mapAirportsOf } from "./route-map.ts";
import { yearData } from "./year-card.ts";

/*
 * The full-screen route map's page model: which years there are, the
 * passport data of one year or of all, and every string the info card shows. Pure, so
 * test/passport-map-model.test.ts covers it; PassportMap.tsx only lays it out.
 */

/** "AMS – LHR" (en dash with spaces, as the booklet's lists write routes). */
export const routeLabel = (a: string, b: string) => `${a} – ${b}`;

/** Years that have flights, newest first. */
export function chipYears(data: PassportData): number[] {
  return [...new Set(data.years.map((y) => y.year))].sort((a, b) => b - a);
}

/** `?year=2026` → 2026, only if that year has flights; anything else is "All" (null). */
export function parseYear(search: string, years?: readonly number[]): number | null {
  const raw = new URLSearchParams(search).get("year");
  if (!raw || !/^\d{4}$/.test(raw)) return null;
  const n = Number(raw);
  return !years || years.includes(n) ? n : null;
}

export const mapHref = (year: number | null) =>
  year == null ? "/passport/map" : `/passport/map?year=${year}`;

/** The chips, in order: "All", then each year. */
export function chipList(years: readonly number[]): { year: number | null; label: string }[] {
  return [{ year: null, label: "All" }, ...years.map((y) => ({ year: y, label: String(y) }))];
}

export interface MapContent {
  data: PassportData;
  scene: PassportScene;
}

const contentOf = (data: PassportData, lookup: AirportLookup): MapContent => ({
  data,
  scene: passportSceneOf(
    data.routes,
    mapAirportsOf(data, (iata) => {
      const a = lookup(iata);
      return a && a.lat != null && a.lon != null ? { lat: a.lat, lon: a.lon } : null;
    }),
    data.holder.homeAirport,
  ),
});

/**
 * The routes, airports and totals of one year (by local departure date) or of all flights. A year
 * keeps the lifetime home airport, so the home dot does not wander between years.
 */
export function mapContent(
  flights: readonly PassportFlight[],
  year: number | null,
  lookup: AirportLookup,
  now: number,
  lifetime: PassportData,
): MapContent {
  if (year == null) return contentOf(lifetime, lookup);
  return contentOf(yearData(flights, year, lookup, now, lifetime.holder.homeAirport), lookup);
}

/** The lifetime passport the page starts from (same call the Passport tab makes). */
export function lifetimeData(
  flights: readonly PassportFlight[],
  lookup: AirportLookup,
  now: number,
  homeAirport: string | null,
): PassportData {
  return computePassport(flights, lookup, now, { homeAirport });
}

/* ---- The info card ------------------------------------------------------------------------ */

/** "12 routes · 9 airports". */
export function countLine(routes: number, airports: number): string {
  return `${plural(routes, "route", "routes")} · ${plural(airports, "airport", "airports")}`;
}

/** "75,314 km · 102 h in the air" (under an hour: minutes). */
export function totalsLine(km: number, seconds: number, unit: DistanceUnit): string {
  const d = distance(km, unit);
  const hours = seconds / 3600;
  const time = hours >= 1 ? `${int(hours)} h` : `${Math.max(1, Math.round(seconds / 60))} min`;
  return `${d.value} ${d.unit} · ${seconds > 0 ? time : "0 h"} in the air`;
}

/** "Flown once", "Flown 2 times". */
export function flownLine(count: number): string {
  return count === 1 ? "Flown once" : `Flown ${int(count)} times`;
}

/** "3 visits · 2 connections"; only the parts that are not zero. */
export function visitsLine(visits: number, connections: number): string {
  const parts = [
    visits > 0 ? plural(visits, "visit", "visits") : "",
    connections > 0 ? plural(connections, "connection", "connections") : "",
  ].filter(Boolean);
  return parts.join(" · ");
}

export interface RouteRow {
  key: string;
  label: string;
  count: number;
}

/** Most flown first, ties alphabetical. */
export function routeRows(routes: readonly PassportRoute[], from?: string): RouteRow[] {
  return routes
    .filter((r) => !from || r.a === from || r.b === from)
    .map((r) => ({
      key: routeKey(r),
      // From an airport's card the airport is always named first.
      label: from && r.b === from ? routeLabel(r.b, r.a) : routeLabel(r.a, r.b),
      count: r.count,
    }))
    .sort((x, y) => y.count - x.count || (x.label < y.label ? -1 : 1));
}

export type InfoCard =
  | { kind: "none"; title: string; foot: string; hint: string; empty: boolean }
  | {
      kind: "airport";
      iata: string;
      title: string;
      country: string;
      visits: string;
      rows: RouteRow[];
    }
  | {
      kind: "route";
      key: string;
      title: string;
      lines: string[];
    };

/** How many of an airport's routes its card lists. */
export const AIRPORT_ROWS = 5;

/** What the card needs of an airport: the bundled airport rows fit. */
export interface AptInfo extends PassportAirport {
  city?: string;
}

export type Selection = { kind: "airport"; iata: string } | { kind: "route"; key: string } | null;

export function infoCard(
  sel: Selection,
  content: MapContent,
  unit: DistanceUnit,
  lookup: (iata: string) => AptInfo | null,
): InfoCard {
  const { data, scene } = content;
  if (sel?.kind === "airport") {
    const apt = lookup(sel.iata);
    const v = data.airportVisits.find((a) => a.iata === sel.iata);
    return {
      kind: "airport",
      iata: sel.iata,
      title: `${apt?.city ?? sel.iata} · ${sel.iata}`,
      country: apt?.country ? countryName(apt.country) : "",
      visits: v ? visitsLine(v.visits, v.connections) : "",
      rows: routeRows(data.routes, sel.iata).slice(0, AIRPORT_ROWS),
    };
  }
  if (sel?.kind === "route") {
    const r = data.routes.find((x) => routeKey(x) === sel.key);
    if (r) {
      const lines = [flownLine(r.count)];
      if (r.distanceKm != null) {
        const d = distance(r.distanceKm, unit);
        lines.push(`${d.value} ${d.unit}`);
      }
      if (r.paths?.length) lines.push("Flown path recorded");
      return { kind: "route", key: sel.key, title: routeLabel(r.a, r.b), lines };
    }
  }
  return {
    kind: "none",
    title: countLine(data.routes.length, scene.airports.length),
    foot: totalsLine(data.totals.distanceKm, data.totals.flightTimeSec, unit),
    hint: "Tap an airport or a route",
    empty: data.routes.length === 0,
  };
}

/** The map region's label for screen readers. */
export function regionLabel(routes: number, airports: number): string {
  return `Route map, ${plural(routes, "route", "routes")}, ${plural(airports, "airport", "airports")}`;
}
