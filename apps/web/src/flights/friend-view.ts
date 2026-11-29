import {
  bestTime,
  type FlightView,
  type FriendAlertLevel,
  type FriendFlight,
  friendFlightEnd,
  isAirborne,
  localDate,
} from "@jetward/core";
import { phaseOf } from "../lib/describe.ts";

/*
 * Friends' flights on this device. The server sends a `FriendFlight` (public fields
 * only). The rest of the app draws flights from a `FlightView`, so a friend's flight is dressed as
 * one: every private field empty, the role `follower` (read-only: nothing here is the user's to
 * edit), plus a `friend` tag the row, the pass and the menu look at. Nothing is invented: a field
 * the friend never shares stays null.
 */

export interface FriendTag {
  id: string;
  /** First name. */
  name: string;
  /** My level for this one flight, or null for the friend's default. */
  myLevel: FriendAlertLevel | null;
  /** The level I set for this friend. */
  defaultLevel: FriendAlertLevel;
}

export type FriendView = FlightView & { friend: FriendTag };

export const isFriendView = (f: FlightView | null | undefined): f is FriendView =>
  f != null && "friend" in f && (f as { friend?: unknown }).friend != null;

/** The detail's address: the same `/f/<id>` page, said to be from this friend. */
export const friendHref = (flightId: string, friendId: string) =>
  `/f/${encodeURIComponent(flightId)}/from/${encodeURIComponent(friendId)}`;

/** The row key: two friends on one flight are two rows. */
export const friendKey = (f: FriendView) => `${f.friend.id}:${f.id}`;

export function friendView(item: FriendFlight): FriendView {
  const pf = item.flight;
  const sched = pf.times.gateDep.scheduled ?? bestTime(pf.times.gateDep) ?? null;
  const [carrier = "", ...rest] = pf.flightNumber.split(" ");
  const num = (t: { scheduled?: number; estimated?: number; actual?: number }) => ({
    ...(t.scheduled != null ? { scheduled: t.scheduled } : {}),
    ...(t.estimated != null ? { estimated: t.estimated } : {}),
    ...(t.actual != null ? { actual: t.actual } : {}),
  });
  return {
    id: item.flightId,
    etag: `friend.${item.changedAt}`,
    label: pf.flightNumber,
    marketing: null,
    carrier,
    number: rest.join(" "),
    depDate: sched != null ? localDate(sched, pf.origin.tz) : "",
    // The airports' positions come from the bundled reference data (route-input.ts).
    origin: { iata: pf.origin.iata, tz: pf.origin.tz, lat: null, lon: null },
    dest: { iata: pf.dest.iata, tz: pf.dest.tz, lat: null, lon: null },
    state: {
      status: pf.status,
      times: {
        gateDep: num(pf.times.gateDep),
        gateArr: num(pf.times.gateArr),
        rwyDep: num(pf.times.rwyDep),
        rwyArr: num(pf.times.rwyArr),
      },
      depTerminal: pf.depTerminal ?? null,
      depGate: pf.depGate ?? null,
      arrTerminal: pf.arrTerminal ?? null,
      arrGate: pf.arrGate ?? null,
      arrBelt: pf.arrBelt ?? null,
      aircraftType: pf.aircraftType ?? null,
      tail: null,
    },
    divertedTo: pf.divertedTo ?? null,
    distanceKm: null,
    inbound: null,
    adsb: null,
    ...(pf.landingEstimated ? { landingEstimated: true } : {}),
    lastCheckedAt: item.checkedAt,
    checkNowAt: null,
    manual: false,
    role: "follower",
    booking: { seat: null, cabin: null, reason: null, notes: null, pnr: null },
    fieldTimes: {},
    createdAt: 0,
    friend: {
      id: item.friendId,
      name: item.friendName,
      myLevel: item.myLevel,
      defaultLevel: item.friendDefaultLevel,
    },
  };
}

const depOf = (f: FlightView) => bestTime(f.state.times.gateDep) ?? 0;

/**
 * The friend rows for the Flights list: dressed, minus the ones I have my own row for (my
 * follower row wins, no duplicate, no chip) and minus the ones whose "6 h after landing" has run
 * out on this device's clock (a cached list goes stale offline), in departure order.
 */
export function mergeFriendFlights(
  own: readonly FlightView[],
  items: readonly FriendFlight[],
  now: number,
): FriendView[] {
  const mine = new Set(own.map((f) => f.id));
  return items
    .filter((i) => !mine.has(i.flightId))
    .filter((i) => {
      const end = friendFlightEnd(i.flight, now, i.changedAt);
      return end == null || end > now;
    })
    .map(friendView)
    .sort((a, b) => depOf(a) - depOf(b) || friendKey(a).localeCompare(friendKey(b)));
}

/** Friend flights to draw on the Home map: only while in the air. */
export const inTheAir = (views: readonly FriendView[], now: number): FriendView[] =>
  views.filter((f) => isAirborne(phaseOf(f, now).phase));
