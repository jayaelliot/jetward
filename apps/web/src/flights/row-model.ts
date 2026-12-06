import {
  bestTime,
  CONFIG,
  countdown,
  type FlightView,
  flightProgress,
  formatDuration,
  isAirborne,
  type Phase,
  type PhaseResult,
  scheduledTime,
} from "@jetward/core";
import { isPast, phaseOf } from "../lib/describe.ts";
import { clock, dateLabel, dayShift, deviceTime, type TimeCtx } from "../lib/format.ts";
import { cityOf } from "../ref/airports.ts";
import { friendHref, isFriendView } from "./friend-view.ts";
import { expectedBlockSeconds, formatBlock, ladderPhase } from "./pass/pass-model.ts";

/*
 * What one flight row shows, worked out from the flight and the time. Pure, so
 * test/row-model.test.ts covers every row state; FlightRow.tsx only draws it.
 */

export type Rail =
  /** A count: "8" over "days", "7" over "hours", "42" over "min". `muted` for cancelled. */
  | { kind: "count"; value: string; unit: string; muted: boolean }
  /** A status dot over a word: due (warn, still), taxi (live, still), in air (live, pulsing). */
  | { kind: "dot"; dot: "warn" | "live" | "pulse"; unit: string }
  | { kind: "landed" }
  /** Past flights: the date, "12" over "Oct", plus the year under it when it isn't this year. */
  | { kind: "date"; value: string; unit: string; year?: string }
  | { kind: "unknown" };

type MetaRight =
  | { kind: "date"; text: string }
  | { kind: "pill"; tone: "warn" | "bad" | "neutral"; text: string };

export interface TimeCell {
  code: string;
  /** "14:55", or null when no time is known ("--:--"). */
  time: string | null;
  /** The scheduled time, struck through, when this side is 5 min or more late. */
  was: string | null;
  late: boolean;
  /** Cancelled: the scheduled time in --ink-2. */
  muted: boolean;
  /** Days after the departure date (the raised "+1"). */
  plus: number;
}

export interface RowModel {
  id: string;
  href: string;
  label: string;
  /** " · Following" or " · Manual" after the flight number. */
  tag: string | null;
  /** A friend's flight: the name chip comes before the flight number. */
  friend: { name: string; initial: string } | null;
  from: string;
  to: string;
  rail: Rail;
  meta: MetaRight;
  dep: TimeCell;
  arr: TimeCell;
  /** The expected flight time, "10 h 05 min" (latest gate times), or null when not known. */
  duration: string | null;
  /** Share flown (0–1) while airborne, else null. */
  progress: number | null;
  /** "Last checked 14:02" within 24 h of departure or while under way. */
  checked: string | null;
  past: boolean;
  ariaLabel: string;
}

const LATE_S = CONFIG.alerts.timeChange;
const DAY_S = 86_400;

export const flightHref = (id: string) => `/f/${encodeURIComponent(id)}`;

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** "25 minutes", "1 hour 5 minutes", "3 days": the spoken form of formatDuration. */
export function spokenDuration(seconds: number): string {
  const min = Math.max(0, Math.floor(seconds / 60));
  if (min < 1) return "less than a minute";
  if (min < 60) return `${min} ${plural(min, "minute", "minutes")}`;
  const h = Math.floor(min / 60);
  if (h >= 48) {
    const d = Math.floor(h / 24);
    return `${d} days`;
  }
  const m = min % 60;
  const hours = `${h} ${plural(h, "hour", "hours")}`;
  return m === 0 ? hours : `${hours} ${m} ${plural(m, "minute", "minutes")}`;
}

/** Whole hours until departure, then minutes in the last hour. */
function countTo(target: number, now: number, muted: boolean): Rail {
  const s = Math.max(0, target - now);
  if (s < 3600) {
    const m = Math.max(1, Math.floor(s / 60));
    return { kind: "count", value: String(m), unit: "min", muted };
  }
  const h = Math.floor(s / 3600);
  return { kind: "count", value: String(h), unit: plural(h, "hour", "hours"), muted };
}

function daysRail(days: number, muted: boolean): Rail {
  return { kind: "count", value: String(days), unit: plural(days, "day", "days"), muted };
}

/** The year of an ISO date when it differs from the current year, else null. */
function otherYear(iso: string, now: number): string | null {
  const y = Number(iso.slice(0, 4));
  return Number.isFinite(y) && y !== new Date(now * 1000).getFullYear() ? String(y) : null;
}

function pastRail(f: FlightView, now: number): Rail {
  const t = Date.parse(`${f.depDate}T00:00:00Z`);
  if (Number.isNaN(t)) return { kind: "unknown" };
  const d = new Date(t);
  const year = otherYear(f.depDate, now);
  return {
    kind: "date",
    value: String(d.getUTCDate()),
    unit: d.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" }),
    ...(year ? { year } : {}),
  };
}

function railFor(p: PhaseResult, now: number, muted: boolean): Rail {
  switch (p.phase) {
    case "future": {
      const days = p.daysAway ?? Math.ceil(((p.target ?? now) - now) / DAY_S);
      return days >= 1 ? daysRail(days, muted) : countTo(p.target ?? now, now, muted);
    }
    case "soon":
      return countTo(p.target ?? now, now, muted);
    case "departure_due":
      return { kind: "dot", dot: "warn", unit: "due" };
    case "left_gate":
    case "takeoff_due":
      return { kind: "dot", dot: "live", unit: "taxi" };
    case "landed":
    case "gate_arrival_due":
    case "arrived":
      return { kind: "landed" };
    default:
      if (isAirborne(p.phase)) return { kind: "dot", dot: "pulse", unit: "in air" };
      return { kind: "unknown" };
  }
}

function cell(
  code: string,
  t: FlightView["state"]["times"]["gateDep"],
  tz: string,
  ctx: TimeCtx,
  opts: { muted: boolean; plus: number },
): TimeCell {
  const best = opts.muted ? scheduledTime(t) : bestTime(t);
  const sched = scheduledTime(t);
  const late = !opts.muted && best != null && sched != null && best - sched >= LATE_S;
  return {
    code,
    time: best == null ? null : clock(best, tz, ctx).main,
    was: late && sched != null ? clock(sched, tz, ctx).main : null,
    late,
    muted: opts.muted,
    plus: opts.plus,
  };
}

/** The delay that names a row "late": arrival once under way, else departure (as delayBadge). */
function delaySeconds(f: FlightView, phase: Phase): number | null {
  const t = f.state.times;
  const dep = bestTime(t.gateDep);
  const depS = scheduledTime(t.gateDep);
  const arr = bestTime(t.gateArr) ?? bestTime(t.rwyArr);
  const arrS = scheduledTime(t.gateArr) ?? scheduledTime(t.rwyArr);
  const underway = t.gateDep.actual != null || t.rwyDep.actual != null || isAirborne(phase);
  if (underway && arr != null && arrS != null) return arr - arrS;
  return dep != null && depS != null ? dep - depS : null;
}

const longDate = (iso: string, now: number) => {
  const t = Date.parse(`${iso}T00:00:00Z`);
  return Number.isNaN(t)
    ? iso
    : new Date(t).toLocaleDateString("en-GB", {
        weekday: "long",
        day: "numeric",
        month: "long",
        ...(otherYear(iso, now) ? { year: "numeric" as const } : {}),
        timeZone: "UTC",
      });
};

function railWords(r: Rail): string | null {
  switch (r.kind) {
    case "count": {
      if (!r.unit) return null;
      const unit = r.unit === "min" ? plural(Number(r.value), "minute", "minutes") : r.unit;
      return `in ${r.value} ${unit}`;
    }
    case "dot":
      return r.unit === "due" ? "due to leave" : r.unit === "taxi" ? "taxiing" : "in the air";
    case "landed":
      return "landed";
    case "unknown":
      return "times to be confirmed";
    default:
      return null;
  }
}

/**
 * `leavesIn` is the "leaves in 9 hours" text for the user's next flight (see nextFlight); it
 * takes the date's place in the meta line unless a delay, cancellation or "was due" says more.
 */
export function rowModel(
  f: FlightView,
  now: number,
  ctx: TimeCtx,
  leavesIn?: string | null,
): RowModel {
  const p = phaseOf(f, now);
  const friend = isFriendView(f) ? f.friend : null;
  // A friend's flight is never "past": it leaves the list 6 h after landing.
  const past = friend ? false : isPast(f, now);
  const cancelled = p.phase === "cancelled";
  const diverted = p.phase === "diverted";
  const base = diverted || cancelled ? ladderPhase(f, now) : p;

  const rail: Rail = past
    ? pastRail(f, now)
    : cancelled && base.phase !== "future" && base.phase !== "soon"
      ? { kind: "count", value: "–", unit: "", muted: true }
      : railFor(base, now, cancelled);

  const t = f.state.times;
  const depBest = bestTime(t.gateDep);
  const arrBest = bestTime(t.gateArr) ?? bestTime(t.rwyArr);
  const plus =
    depBest != null && arrBest != null ? dayShift(depBest, f.origin.tz, arrBest, f.dest.tz) : 0;
  const arrCode = diverted && f.divertedTo ? f.divertedTo : f.dest.iata;
  const dep = cell(f.origin.iata, t.gateDep, f.origin.tz, ctx, { muted: cancelled, plus: 0 });
  const arrTriple =
    t.gateArr.scheduled != null || t.gateArr.firstSeen != null ? t.gateArr : t.rwyArr;
  const arr = cell(arrCode, arrTriple, f.dest.tz, ctx, {
    muted: cancelled,
    plus: Math.max(0, plus),
  });

  let meta: MetaRight = { kind: "date", text: dateLabel(f.depDate) };
  let delayWords: string | null = null;
  if (cancelled) meta = { kind: "pill", tone: "bad", text: "Cancelled" };
  else if (diverted) {
    meta = {
      kind: "pill",
      tone: "bad",
      text: f.divertedTo ? `Diverted to ${f.divertedTo}` : "Diverted",
    };
  } else if (!past && !f.manual) {
    const c =
      base.phase === "departure_due" && base.target != null ? countdown(base.target, now) : null;
    if (c?.kind === "overdue") {
      meta = { kind: "pill", tone: "warn", text: `Was due ${formatDuration(c.seconds)} ago` };
      delayWords = `was due ${spokenDuration(c.seconds)} ago`;
    } else {
      const d = delaySeconds(f, base.phase);
      if (d != null && d >= LATE_S) {
        meta = { kind: "pill", tone: "warn", text: `${formatDuration(d)} late` };
        delayWords = `${spokenDuration(d)} late`;
      }
    }
  }

  if (meta.kind === "date" && leavesIn && !past) {
    meta = {
      kind: "pill",
      tone: "neutral",
      text: leavesIn.charAt(0).toUpperCase() + leavesIn.slice(1),
    };
  }

  const blockSec = expectedBlockSeconds(f);
  const duration = blockSec == null ? null : formatBlock(blockSec);
  const progress = !past && isAirborne(base.phase) ? flightProgress(t, now) : null;
  const near = depBest != null && depBest - now <= DAY_S;
  const checked =
    !f.manual && !past && near && f.lastCheckedAt != null
      ? `Last checked ${deviceTime(f.lastCheckedAt)}`
      : null;

  const from = cityOf(f.origin.iata);
  const to = cityOf(arrCode);
  const tag = friend ? null : f.role === "follower" ? "Following" : f.manual ? "Manual" : null;

  const say: string[] = [];
  if (friend) say.push(`${friend.name}'s flight`);
  say.push(f.label, `${from} to ${to}`, longDate(f.depDate, now));
  say.push(dep.time ? `departs ${dep.time}` : "departure time not known");
  if (arr.time) say.push(`arrives ${arr.time}${arr.plus > 0 ? " the next day" : ""}`);
  if (blockSec != null) say.push(`flight time ${spokenDuration(blockSec)}`);
  const words = cancelled ? "cancelled" : diverted ? meta.text.toLowerCase() : null;
  const status = words ?? (past ? null : railWords(rail));
  if (status) say.push(status);
  if (delayWords) say.push(delayWords);
  if (tag) say.push(tag === "Following" ? "you're following it" : "added by hand");

  return {
    id: f.id,
    href: friend ? friendHref(f.id, friend.id) : flightHref(f.id),
    label: f.label,
    tag,
    friend: friend
      ? { name: friend.name, initial: friend.name.trim().charAt(0).toUpperCase() || "?" }
      : null,
    from,
    to,
    rail,
    meta,
    dep,
    arr,
    duration,
    progress,
    checked,
    past,
    ariaLabel: say.join(", "),
  };
}
