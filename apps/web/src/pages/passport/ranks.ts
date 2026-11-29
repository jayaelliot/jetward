import { airlineName, type PassportData } from "@jetward/core";
import { cityOf } from "../../ref/airports.ts";
import { plural } from "./format.ts";
import type { RankRow } from "./model.ts";

/** The #1 entry of a ranking as a teaser: "AMS – LHR · 8". Null for an empty list. */
export function rankTeaser(
  rows: readonly RankRow[],
): { teaser: string; teaserSpoken: string } | null {
  const first = rows[0];
  if (!first) return null;
  return { teaser: `${first.label} · ${first.count}`, teaserSpoken: first.spoken };
}

const routeLabel = (a: string, b: string, home: string | null) =>
  b === home ? `${b} – ${a}` : `${a} – ${b}`;

export function routeRows(top: PassportData["topRoutes"], home: string | null): RankRow[] {
  const maxRoute = top[0]?.count ?? 1;
  return top.map((r) => {
    const [x, y] = r.b === home ? [r.b, r.a] : [r.a, r.b];
    return {
      key: `${r.a}-${r.b}`,
      label: routeLabel(r.a, r.b, home),
      note: null,
      count: r.count,
      pct: Math.round((r.count / maxRoute) * 100),
      spoken: `${cityOf(x)} and ${cityOf(y)}, ${plural(r.count, "flight", "flights")}`,
    };
  });
}

export function airportRows(topAirports: PassportData["topAirports"]): RankRow[] {
  const maxVisits = topAirports[0]?.visits ?? 1;
  return topAirports.map((a) => {
    const note = a.connections ? plural(a.connections, "connection", "connections") : null;
    return {
      key: a.iata,
      label: cityOf(a.iata),
      note,
      count: a.visits,
      pct: Math.round((a.visits / maxVisits) * 100),
      spoken: `${cityOf(a.iata)}, ${plural(a.visits, "visit", "visits")}${note ? `, ${note}` : ""}`,
    };
  });
}

const topRank = <T extends { flights: number }>(
  rows: T[],
  keyOf: (row: T) => string,
  labelOf: (row: T) => string,
  noteOf: (row: T) => string | null,
  spokenLabelOf: (row: T) => string,
): RankRow[] => {
  const max = rows[0]?.flights ?? 1;
  return rows.map((row) => {
    const label = labelOf(row);
    const note = noteOf(row);
    return {
      key: keyOf(row),
      label,
      note,
      count: row.flights,
      pct: Math.round((row.flights / max) * 100),
      spoken: `${spokenLabelOf(row)}, ${plural(row.flights, "flight", "flights")}${note ? `, ${note}` : ""}`,
    };
  });
};

export function airlineRows(rows: PassportData["extras"]["topAirlines"]): RankRow[] {
  return topRank(
    rows,
    (row) => row.carrier,
    (row) => airlineName(row.carrier) ?? row.carrier,
    () => null,
    (row) => airlineName(row.carrier) ?? row.carrier,
  );
}

export function aircraftRows(rows: PassportData["extras"]["topAircraft"]): RankRow[] {
  return topRank(
    rows,
    (row) => row.aircraftType,
    (row) => row.aircraftType,
    () => null,
    (row) => row.aircraftType,
  );
}

export function tailRows(rows: PassportData["extras"]["tails"]): RankRow[] {
  return topRank(
    rows,
    (row) => row.tail,
    (row) => row.tail,
    (row) => row.aircraftType,
    (row) => row.tail,
  );
}
