import { CONFIG } from "./config.ts";
import { bestLanding, bestTakeoff, bestTime, localTime, scheduledTime } from "./time.ts";
import type { FlightState, FlightStatus } from "./types.ts";

/** Alert kinds. `earlier` is the "schedule change" half of Basics. */
export type AlertKind =
  | "delay"
  | "earlier"
  | "cancelled"
  | "diverted"
  | "took_off"
  | "landed"
  | "belt"
  | "before_arrival"
  | "gate"
  | "inbound_late";

export type AlertGroup = "basics" | "arrival" | "extras";

export const ALERT_GROUP: Record<AlertKind, AlertGroup> = {
  delay: "basics",
  earlier: "basics",
  cancelled: "basics",
  diverted: "basics",
  took_off: "basics",
  landed: "arrival",
  belt: "arrival",
  before_arrival: "arrival",
  gate: "extras",
  inbound_late: "extras",
};

export type AlertGroups = Record<AlertGroup, boolean>;
export const DEFAULT_ALERT_GROUPS: AlertGroups = { basics: true, arrival: true, extras: true };

/** Friend alert levels. */
export type FriendAlertLevel = "none" | "landed" | "basics" | "everything";

const BASICS_LEVEL: ReadonlySet<AlertKind> = new Set([
  "cancelled",
  "diverted",
  "delay",
  "earlier",
  "took_off",
  "landed",
  "before_arrival",
]);

export function friendLevelAllows(level: FriendAlertLevel, kind: AlertKind): boolean {
  if (level === "none") return false;
  if (level === "landed") return kind === "landed";
  if (level === "basics") return BASICS_LEVEL.has(kind);
  return true;
}

/** What we last told people about a flight. Changes are measured against this. */
export interface NotifiedState {
  status: FlightStatus;
  dep: number | null;
  arr: number | null;
  depGate: string | null;
  depTerminal: string | null;
  arrBelt: string | null;
  tookOff: boolean;
  landed: boolean;
  beforeArrivalSent: boolean;
  inboundLate: number | null;
}

export interface AlertContext {
  now: number;
  originIata: string;
  destIata: string;
  originTz: string;
  destTz: string;
  /** Best arrival time of the inbound aircraft at our origin, if looked up. */
  inboundArr?: number | null;
  /** Diversion airport, if known. */
  divertedTo?: string | null;
  /**
   * Landing time estimated from a fresh airborne ADS-B fix (core adsbArrivalEstimate).
   * When set, the "lands in about 1 h" alert is timed and worded from it instead of the schedule.
   */
  adsbArrival?: number | null;
  /**
   * The landing time is our own estimate (the flight went quiet), not an observed one: the
   * landed alert says "about HH:MM" and goes out only for 3 h after it.
   */
  landingEstimated?: boolean;
}

export interface Change {
  kind: AlertKind;
  /** One fragment of the push body, e.g. "delayed, departs 14:35 AMS (+25 min)". */
  text: string;
  /** Sent at once, ignoring the daily cap (cancel, divert). */
  urgent: boolean;
}

const A = CONFIG.alerts;
/** ours: a took-off report older than this is not pushed (it arrived late, e.g. from a poll). */
const STALE_TOOK_OFF = 30 * 60;
/** ours: a landed report older than this is not pushed. */
const STALE_LANDED = 6 * 3600;
/** ours: an estimated landing older than this is not pushed (a backfill, a long outage). */
const STALE_LANDED_ESTIMATED = 3 * 3600;
/** ours: no "1 h before arrival" alert for flights shorter than this. */
const MIN_FLIGHT_FOR_BEFORE_ARRIVAL = 90 * 60;

function tookOffAt(s: FlightState): number | null {
  return s.times.rwyDep.actual ?? null;
}

/**
 * When the "lands in about 1 h" alert becomes due, or null when it never will (cancelled,
 * diverted, landed, or a flight under 90 min). The poller wakes the flight at this time
 * (worker nextTimedAlert); detectChanges sends it from then until arrival. With an ADS-B arrival
 * estimate that landing time counts instead of the schedule; the 90-min rule still reads
 * the schedule, so a long flight landing early keeps its alert.
 */
export function beforeArrivalDueAt(s: FlightState, adsbArrival?: number | null): number | null {
  if (s.status === "cancelled" || s.status === "diverted" || landedAt(s) != null) return null;
  const sched = bestTime(s.times.gateArr) ?? bestLanding(s.times);
  const arr = adsbArrival ?? sched;
  const takeoff = tookOffAt(s) ?? bestTakeoff(s.times);
  const length = (sched ?? arr ?? 0) - (takeoff ?? 0);
  if (arr == null || takeoff == null || length < MIN_FLIGHT_FOR_BEFORE_ARRIVAL) return null;
  return Math.max(arr - A.beforeArrival, takeoff);
}

function landedAt(s: FlightState): number | null {
  if (s.times.rwyArr.actual != null) return s.times.rwyArr.actual;
  if (s.times.gateArr.actual != null) return s.times.gateArr.actual;
  return s.status === "landed" || s.status === "arrived" ? (bestLanding(s.times) ?? 0) : null;
}

/** The baseline when a flight is first seen: nothing is alerted for what is already true. */
export function initialNotified(s: FlightState, ctx: AlertContext): NotifiedState {
  const arr = bestTime(s.times.gateArr) ?? bestLanding(s.times);
  return {
    status: s.status,
    dep: bestTime(s.times.gateDep),
    arr,
    depGate: s.depGate,
    depTerminal: s.depTerminal,
    arrBelt: s.arrBelt,
    tookOff: tookOffAt(s) != null,
    landed: landedAt(s) != null,
    beforeArrivalSent: arr != null && arr - ctx.now <= A.beforeArrival,
    inboundLate: null,
  };
}

const sign = (sec: number) => {
  const m = Math.round(sec / 60);
  return m >= 0 ? `+${m} min` : `${m} min`;
};

/**
 * Compares the current state with the last notified one. Returns the changes worth a
 * push and the new notified state to store. Values that changed by less than the threshold keep
 * their old notified value, so slow drifts add up until they cross it. Pure.
 */
export function detectChanges(
  prev: NotifiedState | null,
  s: FlightState,
  ctx: AlertContext,
): { changes: Change[]; next: NotifiedState } {
  if (!prev) return { changes: [], next: initialNotified(s, ctx) };
  const changes: Change[] = [];
  const next: NotifiedState = { ...prev, status: s.status };
  const t = (ts: number, tz: string) => localTime(ts, tz);

  if (s.status === "cancelled" && prev.status !== "cancelled") {
    changes.push({ kind: "cancelled", text: "cancelled", urgent: true });
  }
  if (s.status === "diverted" && prev.status !== "diverted") {
    const to = ctx.divertedTo ? ` to ${ctx.divertedTo}` : "";
    changes.push({ kind: "diverted", text: `diverted${to}`, urgent: true });
  }
  const over = s.status === "cancelled" || s.status === "diverted";

  const tookOff = tookOffAt(s);
  const landed = landedAt(s);
  const dep = bestTime(s.times.gateDep);
  const arr = bestTime(s.times.gateArr) ?? bestLanding(s.times);

  if (!over && landed == null) {
    if (tookOff == null && s.times.gateDep.actual == null && dep != null && prev.dep != null) {
      const d = dep - prev.dep;
      if (Math.abs(d) >= A.timeChange) {
        const sched = scheduledTime(s.times.gateDep);
        const vs = sched != null && dep !== sched ? ` (${sign(dep - sched)})` : "";
        changes.push({
          kind: d > 0 ? "delay" : "earlier",
          text: `${d > 0 ? "delayed, departs" : "now departs"} ${t(dep, ctx.originTz)} ${ctx.originIata}${vs}`,
          urgent: false,
        });
        next.dep = dep;
        next.arr = arr; // the arrival moved with it; don't re-alert it after takeoff
      }
    } else if (tookOff != null && arr != null && prev.arr != null) {
      const d = arr - prev.arr;
      if (Math.abs(d) >= A.timeChange) {
        const sched = scheduledTime(s.times.gateArr);
        const vs = sched != null && arr !== sched ? ` (${sign(arr - sched)})` : "";
        changes.push({
          kind: d > 0 ? "delay" : "earlier",
          text: `now arrives ${t(arr, ctx.destTz)} ${ctx.destIata}${vs}`,
          urgent: false,
        });
        next.arr = arr;
      }
    }
    if (prev.dep == null && dep != null) next.dep = dep;
    if (prev.arr == null && arr != null) next.arr = arr;

    if (tookOff == null && s.depGate && s.depGate !== prev.depGate) {
      const term =
        s.depTerminal && s.depTerminal !== prev.depTerminal ? `terminal ${s.depTerminal}, ` : "";
      const was = prev.depGate ? ` (was ${prev.depGate})` : "";
      changes.push({
        kind: "gate",
        text: `${term}gate ${s.depGate}${was} ${ctx.originIata}`,
        urgent: false,
      });
      next.depGate = s.depGate;
      next.depTerminal = s.depTerminal;
    } else if (
      tookOff == null &&
      s.depTerminal &&
      prev.depTerminal &&
      s.depTerminal !== prev.depTerminal
    ) {
      changes.push({
        kind: "gate",
        text: `terminal ${s.depTerminal} (was ${prev.depTerminal}) ${ctx.originIata}`,
        urgent: false,
      });
      next.depTerminal = s.depTerminal;
    }

    if (!prev.tookOff && tookOff != null) {
      next.tookOff = true;
      if (ctx.now - tookOff <= STALE_TOOK_OFF) {
        changes.push({
          kind: "took_off",
          text: `took off ${t(tookOff, ctx.originTz)} ${ctx.originIata}`,
          urgent: false,
        });
      }
    }

    const beforeArrivalAt = beforeArrivalDueAt(s, ctx.adsbArrival);
    const lands = ctx.adsbArrival ?? arr;
    if (
      !prev.beforeArrivalSent &&
      lands != null &&
      beforeArrivalAt != null &&
      ctx.now >= beforeArrivalAt &&
      lands > ctx.now
    ) {
      changes.push({
        kind: "before_arrival",
        text: `lands in about 1 h, ${t(lands, ctx.destTz)} ${ctx.destIata}`,
        urgent: false,
      });
      next.beforeArrivalSent = true;
    }

    if (
      tookOff == null &&
      s.times.gateDep.actual == null &&
      ctx.inboundArr != null &&
      dep != null
    ) {
      const late = ctx.inboundArr + A.inboundTurnaround - dep;
      if (late > 0 && (prev.inboundLate == null || late - prev.inboundLate >= A.inboundStep)) {
        changes.push({
          kind: "inbound_late",
          text: `inbound aircraft late, arrives ${t(ctx.inboundArr, ctx.originTz)} ${ctx.originIata}`,
          urgent: false,
        });
        next.inboundLate = late;
      }
    }
  }

  if (!prev.landed && landed != null) {
    next.landed = true;
    next.tookOff = true;
    const guess = ctx.landingEstimated === true;
    if (landed > 0 && ctx.now - landed <= (guess ? STALE_LANDED_ESTIMATED : STALE_LANDED)) {
      changes.push({
        kind: "landed",
        text: `landed ${guess ? "about " : ""}${t(landed, ctx.destTz)} ${ctx.destIata}`,
        urgent: false,
      });
    } else if (landed === 0) {
      changes.push({ kind: "landed", text: `landed ${ctx.destIata}`, urgent: false });
    }
  }

  if (s.arrBelt && s.arrBelt !== prev.arrBelt && !over) {
    changes.push({
      kind: "belt",
      text: `baggage belt ${s.arrBelt} ${ctx.destIata}`,
      urgent: false,
    });
    next.arrBelt = s.arrBelt;
  }

  return { changes, next };
}

export interface AlertMessage {
  title: string;
  body: string;
  /** Seconds the push service may hold it: 12 h when it includes "landed", else 2 h. */
  ttl: number;
  urgent: boolean;
  kinds: AlertKind[];
}

/**
 * One push for all changes found in one poll: "<flight> <event> <local time> <airport>".
 * Friend pushes start with the traveller's first name.
 */
export function formatAlert(
  flightLabel: string,
  changes: Change[],
  firstName?: string,
): AlertMessage {
  const title = firstName ? `${firstName}: ${flightLabel}` : flightLabel;
  const body = changes.map((c) => c.text).join(" · ");
  const kinds = changes.map((c) => c.kind);
  return {
    title,
    body: body.charAt(0).toUpperCase() + body.slice(1),
    ttl: kinds.includes("landed") ? A.ttlLanded : A.ttlStatus,
    urgent: changes.some((c) => c.urgent),
    kinds,
  };
}

/**
 * Push payload that works both as Declarative Web Push (Safari 18.4+) and for our service-worker
 * handler. `tag` replaces an older notification of the same flight.
 */
export function pushPayload(msg: {
  title: string;
  body: string;
  url: string;
  tag: string;
}): string {
  return JSON.stringify({
    web_push: 8030,
    notification: { title: msg.title, body: msg.body, navigate: msg.url, tag: msg.tag, lang: "en" },
  });
}
