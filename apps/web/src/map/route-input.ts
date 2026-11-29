import type { FlightView, LatLon, PositionInput } from "@jetward/core";
import { airport } from "../ref/airports.ts";

export interface RouteEndpoints {
  origin: LatLon;
  dest: LatLon;
  originIata: string;
  destIata: string;
}

function coords(ref: FlightView["origin"]): LatLon | null {
  if (ref.lat != null && ref.lon != null) return { lat: ref.lat, lon: ref.lon };
  const a = airport(ref.iata);
  return a ? { lat: a.lat, lon: a.lon } : null;
}

/**
 * Airport coordinates from the flight, falling back to the bundled reference data. A diverted
 * flight ends at its diversion airport when we can place it; the provider only sends that
 * airport's code, so it needs the bundled data. Unknown: the planned route stays.
 */
export function resolveEndpoints(
  flight: Pick<FlightView, "origin" | "dest"> & Partial<Pick<FlightView, "state" | "divertedTo">>,
): RouteEndpoints | null {
  const origin = coords(flight.origin);
  const to = flight.state?.status === "diverted" && flight.divertedTo ? flight.divertedTo : null;
  const alt = to ? airport(to) : null;
  const dest = alt ? { lat: alt.lat, lon: alt.lon } : coords(flight.dest);
  if (!origin || !dest) return null;
  return {
    origin,
    dest,
    originIata: flight.origin.iata,
    destIata: alt && to ? to : flight.dest.iata,
  };
}

/** Everything `planePosition` needs, taken from the flight as it is right now. */
export function positionInput(flight: FlightView, ep: RouteEndpoints): PositionInput {
  return {
    status: flight.state.status,
    times: flight.state.times,
    origin: ep.origin,
    dest: ep.dest,
    fix: flight.adsb?.lastFix ?? null,
  };
}
