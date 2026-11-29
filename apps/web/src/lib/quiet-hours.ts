import {
  type AirportLookup,
  computePassport,
  type PassportFlight,
  type QuietHours,
  readQuietHours,
} from "@jetward/core";

/*
 * Quiet hours on Settings › Friends. Pure parts, so they can be
 * tested. The window runs in the zone of the home airport: the pinned one, else the Passport's
 * automatic choice (the same function the worker uses). Without a home airport quiet hours can't
 * be set: the switch is disabled and the footer says what to do.
 */

const MAIN =
  "Friends' delays, gates and take-offs are skipped at night (they stay in the alert log). Landed, cancelled and diverted always come through.";

/** The footer under the group; `city` is the home zone's city, or null when none is known. */
export function quietFooter(city: string | null): string {
  return city
    ? `${MAIN} ${city} time, your home zone.`
    : `${MAIN} Set a home airport in Settings › Passports to use quiet hours.`;
}

/** The home airport's code: the pinned one, else the Passport's automatic choice; null if none. */
export function homeAirportOf(
  flights: readonly PassportFlight[],
  lookup: AirportLookup,
  pinned: string | null,
  now: number,
): string | null {
  return computePassport(flights, lookup, now, { homeAirport: pinned }).holder.homeAirport;
}

/** A change to one part of the window; an empty or bad time (a cleared input) changes nothing. */
export function withQuiet(current: QuietHours, patch: Partial<QuietHours>): QuietHours {
  const next = readQuietHours({ ...current, ...patch });
  // readQuietHours replaces a bad "from"/"to" with the default: keep the old value instead.
  return {
    on: next.on,
    from: patch.from !== undefined && patch.from !== next.from ? current.from : next.from,
    to: patch.to !== undefined && patch.to !== next.to ? current.to : next.to,
  };
}
