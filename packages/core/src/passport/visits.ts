import { CONFIG } from "../config.ts";
import { localDate } from "../time.ts";
import { yearOf } from "./legs.ts";
import type { AirportLookup, PassportLeg, PendingDeparture, Visit } from "./types.ts";

/**
 * Stays over legs sorted by departure; connections are stays under 8 h.
 *
 * The flight after a landing may not be a counted leg yet: it is still to leave, or in the air
 * (AMS-DXB lands, DXB-SYD is airborne for 14 h; Dubai is a connection all along,
 * not a stamp until Sydney). With no traveller flight after it at all, a landing is a stay at
 * once, so the stamp arrives at touchdown, not 8 h later.
 */
export function visitsOf(
  legs: PassportLeg[],
  pending: readonly PendingDeparture[],
  lookup: AirportLookup,
): Visit[] {
  const gap = CONFIG.stats.airportVisitGap;
  const visits: Visit[] = [];
  legs.forEach((leg, i) => {
    const prev = legs[i - 1];
    if (!prev || prev.landed !== leg.origin) {
      visits.push({
        iata: leg.origin,
        year: leg.year,
        connection: false,
        landing: null,
        at: leg.depAt,
      });
    }
    const counted = legs[i + 1];
    const later = pending.find((p) => p.depAt > leg.depAt);
    const next = counted && (!later || counted.depAt <= later.depAt) ? counted : later;
    // Left from the same airport: the stay lasts until then. Left from elsewhere (train, car), or
    // no flight after it: a real stay.
    const connection = next != null && next.origin === leg.landed && next.depAt - leg.arrAt < gap;
    const tz = lookup(leg.landed)?.tz ?? leg.landedTz;
    visits.push({
      iata: leg.landed,
      year: yearOf(localDate(leg.arrAt, tz)),
      connection,
      landing: leg,
      at: leg.arrAt,
    });
  });
  return visits;
}
