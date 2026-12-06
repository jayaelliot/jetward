import { computePassport } from "@jetward/core";
import type { Env } from "../env.ts";
import type { FlightRow } from "../flights/service.ts";
import type { Db } from "../lib/db.ts";
import { airports, passportFlightOf } from "./stamp.ts";

/**
 * The receiver's home zone for quiet hours: the time zone of their home airport,
 * the pinned one (Settings › Passports) or else the Passport's automatic choice (the airport with
 * the most departures, `computePassport`). Null when none is known (no pinned airport and no
 * flights as a traveller, or no airport bundle): quiet hours are then treated as off.
 *
 * Costs one query (the traveller's flights) when nothing is pinned, plus the once-per-isolate
 * airport bundle fetch; the caller holds room for both (`fits(2)`).
 */
export async function homeZoneOf(
  env: Env,
  db: Db,
  userId: string,
  pinned: string | null,
  now: number,
): Promise<string | null> {
  const air = await airports(env, db);
  if (!air) return null;
  const pinnedTz = pinned ? air(pinned)?.tz : null;
  if (pinnedTz) return pinnedTz; // an unknown pinned code falls back to the automatic choice
  const rows = await db.all<FlightRow>(
    `SELECT f.* FROM user_flight uf JOIN flight f ON f.id = uf.flight_id
     WHERE uf.user_id = ? AND uf.role = 'traveller'`,
    userId,
  );
  const home = computePassport(rows.map(passportFlightOf), air, now).holder.homeAirport;
  return home ? (air(home)?.tz ?? null) : null;
}
