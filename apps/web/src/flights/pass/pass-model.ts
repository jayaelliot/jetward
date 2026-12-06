import {
  airlineName,
  bestTime,
  CONFIG,
  countdown,
  type FlightView,
  flightPhase,
  flightProgress,
  isAirborne,
  localTime,
  type Phase,
  type PhaseResult,
  scheduledTime,
  type TimeTriple,
} from "@jetward/core";
import { phaseOf } from "../../lib/describe.ts";
import { clock, dateLabel, dayShift, delayBadge, type TimeCtx } from "../../lib/format.ts";
import { cityOf } from "../../ref/airports.ts";
import { isFriendView } from "../friend-view.ts";

/*
 * What the boarding pass shows, worked out from the flight and the time.
 * Pure, so test/pass-model.test.ts covers the phase → pass mapping; the pass components only draw.
 */

const LATE_S = CONFIG.alerts.timeChange;

/* ---- Phases ------------------------------------------------------------------------ */

export const STEP_LABELS = ["Scheduled", "Left gate", "Took off", "Landed", "At gate"] as const;

/**
 * The step a phase has reached: 0 Scheduled · 1 Left gate · 2 Took off · 3 Landed · 4 At gate.
 * Cancelled and diverted flights have no step (the pass hides the track for cancelled flights;
 * a diverted one is placed by its times, see `passStep`).
 */
export function stepOfPhase(phase: Phase): number | null {
  switch (phase) {
    case "left_gate":
    case "takeoff_due":
      return 1;
    case "landed":
    case "gate_arrival_due":
      return 3;
    case "arrived":
      return 4;
    case "cancelled":
    case "diverted":
      return null;
    default:
      return isAirborne(phase) ? 2 : 0;
  }
}

/** The phase ignoring a cancelled or diverted status: where the times alone put the flight. */
export function ladderPhase(f: FlightView, now: number): PhaseResult {
  return flightPhase({ status: "scheduled", times: f.state.times, originTz: f.origin.tz }, now);
}

/** The pass's step for this flight: null when cancelled; a diversion follows its times. */
export function passStep(f: FlightView, now: number): number | null {
  const p = phaseOf(f, now).phase;
  if (p === "cancelled") return null;
  if (p === "diverted") return stepOfPhase(ladderPhase(f, now).phase);
  return stepOfPhase(p);
}

type StepState = "done" | "current" | "later";

export interface PhaseTrack {
  steps: { label: string; state: StepState }[];
  /** Index with aria-current="step". */
  current: number;
  /** Width of the accent fill: step / 4 × 80 % (the track spans 10–90 %). */
  fill: number;
}

/** The five dots: done before the current one, the current one ringed; "At gate" ends all done. */
export function phaseTrack(step: number): PhaseTrack {
  const s = Math.max(0, Math.min(4, Math.round(step)));
  return {
    steps: STEP_LABELS.map((label, i) => ({
      label,
      state: i < s || (s === 4 && i === 4) ? "done" : i === s ? "current" : "later",
    })),
    current: s,
    fill: (s / 4) * 80,
  };
}

/* ---- Stub countdown ------------------------------------------------------------------------ */

/** A number and its small unit: "7" "h", "55" "m". */
export interface Part {
  n: string;
  u: string;
}

export type CountValue =
  | { kind: "parts"; parts: Part[] }
  /** A clock time, "10:24". */
  | { kind: "time"; text: string }
  /** Words in place of a number: "Cancelled", "now", "–". */
  | { kind: "word"; text: string };

export interface StubCount {
  lead: string;
  value: CountValue;
  tone: "accent" | "warn" | "bad" | "ink";
}

/** "7h 55m", "42m", "2d 5h": the countdown's numbers and units. Whole minutes, rounded down. */
export function durationParts(seconds: number): Part[] {
  const min = Math.max(0, Math.floor(seconds / 60));
  if (min < 1) return [{ n: "<1", u: "m" }];
  const h = Math.floor(min / 60);
  if (h >= 48) {
    const d = Math.floor(h / 24);
    return h % 24 === 0
      ? [{ n: String(d), u: "d" }]
      : [
          { n: String(d), u: "d" },
          { n: String(h % 24), u: "h" },
        ];
  }
  if (h === 0) return [{ n: String(min), u: "m" }];
  return [
    { n: String(h), u: "h" },
    { n: String(min % 60).padStart(2, "0"), u: "m" },
  ];
}

const parts = (seconds: number): CountValue => ({ kind: "parts", parts: durationParts(seconds) });

/** The lead line and the big number in the stub. */
export function stubCount(f: FlightView, now: number, ctx: TimeCtx): StubCount {
  const p = phaseOf(f, now);
  const t = f.state.times;
  if (p.phase === "cancelled")
    return { lead: "", value: { kind: "word", text: "Cancelled" }, tone: "bad" };
  if (p.phase === "diverted") {
    return {
      lead: "Diverted to",
      value: { kind: "word", text: f.divertedTo ? cityOf(f.divertedTo) : "an unknown airport" },
      tone: "bad",
    };
  }
  switch (p.phase) {
    case "future":
    case "soon":
      return { lead: "Departs in", value: parts((p.target ?? now) - now), tone: "accent" };
    case "departure_due": {
      const c = countdown(p.target ?? now, now);
      if (c.kind === "in")
        return { lead: "Due to leave in", value: parts(c.seconds), tone: "accent" };
      if (c.kind === "shortly")
        return { lead: "Due to leave", value: { kind: "word", text: "now" }, tone: "accent" };
      return {
        lead: "Due to leave",
        value: {
          kind: "parts",
          parts: [...durationParts(c.seconds).slice(0, -1), agoPart(c.seconds)],
        },
        tone: "warn",
      };
    }
    case "left_gate":
    case "takeoff_due": {
      const since = t.gateDep.actual;
      return since != null
        ? {
            lead: "Left the gate",
            value: {
              kind: "parts",
              parts: [...durationParts(now - since).slice(0, -1), agoPart(now - since)],
            },
            tone: "accent",
          }
        : { lead: "Left the gate", value: { kind: "word", text: "now" }, tone: "accent" };
    }
    case "landing":
      return { lead: "Landing in", value: parts((p.target ?? now) - now), tone: "accent" };
    case "landing_due":
      return { lead: "Due to land", value: { kind: "word", text: "now" }, tone: "accent" };
    case "landed":
    case "gate_arrival_due": {
      const at = t.rwyArr.actual ?? bestTime(t.rwyArr) ?? p.since;
      return at != null
        ? {
            lead: f.landingEstimated ? "Landed about" : "Landed at",
            value: { kind: "time", text: clock(at, f.dest.tz, ctx).main },
            tone: "ink",
          }
        : { lead: "Landed", value: { kind: "word", text: "–" }, tone: "ink" };
    }
    case "arrived": {
      const at = t.gateArr.actual ?? bestTime(t.gateArr) ?? p.since;
      return at != null
        ? {
            lead: "At the gate",
            value: { kind: "time", text: clock(at, f.dest.tz, ctx).main },
            tone: "ink",
          }
        : { lead: "At the gate", value: { kind: "word", text: "–" }, tone: "ink" };
    }
    case "unknown":
      return { lead: "Waiting for times", value: { kind: "word", text: "–" }, tone: "ink" };
    default:
      // Airborne: the time left to landing.
      return p.target != null && p.target > now
        ? { lead: "Lands in", value: parts(p.target - now), tone: "accent" }
        : { lead: "Due to land", value: { kind: "word", text: "now" }, tone: "accent" };
  }
}

/** The last unit of an "ago" countdown carries the word: "12" "m ago". */
function agoPart(seconds: number): Part {
  const last = durationParts(seconds).at(-1) ?? { n: "0", u: "m" };
  return { n: last.n, u: `${last.u} ago` };
}

/* ---- Status pill -------------------------------------------------------------------- */

export interface PassPill {
  tone: "ok" | "warn" | "bad" | "neutral";
  text: string;
  /** Under way: the dot pulses. */
  live: boolean;
}

export function stubPill(f: FlightView, now: number, gateChanged: boolean): PassPill {
  const p = phaseOf(f, now);
  if (p.phase === "cancelled") return { tone: "bad", text: "Cancelled", live: false };
  if (p.phase === "diverted") {
    return {
      tone: "bad",
      text: f.divertedTo ? `Diverted to ${f.divertedTo}` : "Diverted",
      live: false,
    };
  }
  if (f.manual) return { tone: "neutral", text: "Timetable only", live: false };
  const step = stepOfPhase(p.phase) ?? 0;
  if (p.phase === "departure_due" && p.target != null) {
    const c = countdown(p.target, now);
    if (c.kind === "overdue") {
      return { tone: "warn", text: `Was due ${shortDuration(c.seconds)} ago`, live: false };
    }
  }
  const badge = delayBadge(f);
  if (badge?.tone === "warn") return { tone: "warn", text: badge.text, live: step === 2 };
  if (gateChanged && step === 0) return { tone: "warn", text: "Gate changed", live: false };
  if (step === 4) return { tone: "ok", text: "At the gate", live: false };
  if (step === 3) return { tone: "ok", text: "Landed", live: false };
  if (step === 2) return { tone: "ok", text: "In the air", live: true };
  // "On time" only on the provider's word: an estimate or an actual time, not the timetable alone.
  const t = f.state.times;
  const heard = [t.gateDep, t.rwyDep, t.rwyArr, t.gateArr].some(
    (x) => x.estimated != null || x.actual != null,
  );
  if (badge && heard) return { tone: "ok", text: badge.text, live: step === 1 };
  return { tone: "neutral", text: "No status yet", live: false };
}

/** "12 min", "1 h 05 min" (as formatDuration, kept local so the pill reads like the rows). */
function shortDuration(seconds: number): string {
  const min = Math.max(1, Math.floor(seconds / 60));
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")} min`;
}

/* ---- Times on the front --------------------------------------------------------------------- */

export interface PassTime {
  /** "17:35", or null when not known ("--:--"). */
  time: string | null;
  /** The replaced time, struck through, when this side is 5 min or more late. */
  was: string | null;
  late: boolean;
  /** Cancelled: the timetable, in --ink-2. */
  muted: boolean;
  label: string;
  /** Days after the departure date (the raised "+1"). */
  plus: number;
}

function sideTime(
  triple: TimeTriple,
  tz: string,
  ctx: TimeCtx,
  label: string,
  opts: { muted: boolean; plus?: number },
): PassTime {
  const best = opts.muted ? scheduledTime(triple) : bestTime(triple);
  const sched = scheduledTime(triple);
  const late = !opts.muted && best != null && sched != null && best - sched >= LATE_S;
  const yours =
    best != null && ctx.mode === "both" && ctx.homeTz && ctx.homeTz !== tz
      ? localTime(best, ctx.homeTz)
      : null;
  const main = best == null ? null : clock(best, tz, ctx).main;
  return {
    time: main,
    was: late && sched != null ? clock(sched, tz, ctx).main : null,
    late,
    muted: opts.muted,
    label: yours && yours !== main ? `${label} · ${yours} your time` : label,
    plus: opts.plus ?? 0,
  };
}

/** "Amsterdam time", or "your time" when every time shows in the user's own zone. */
function zoneWord(iata: string, ctx: TimeCtx): string {
  return ctx.mode === "mine" && ctx.homeTz ? "your time" : `${cityOf(iata)} time`;
}

/** The two big times and their labels, by phase. */
export function passTimes(
  f: FlightView,
  now: number,
  ctx: TimeCtx,
): { dep: PassTime; arr: PassTime } {
  const t = f.state.times;
  const cancelled = phaseOf(f, now).phase === "cancelled";
  const step = passStep(f, now) ?? 0;
  const arrCode = f.state.status === "diverted" && f.divertedTo ? f.divertedTo : f.dest.iata;
  const depBest = bestTime(t.gateDep);
  const arrTriple =
    t.gateArr.scheduled != null || t.gateArr.firstSeen != null || t.gateArr.actual != null
      ? t.gateArr
      : t.rwyArr;
  const arrBest = bestTime(arrTriple);
  const plus =
    depBest != null && arrBest != null
      ? Math.max(0, dayShift(depBest, f.origin.tz, arrBest, f.dest.tz))
      : 0;
  const muted = { muted: cancelled };

  let dep: PassTime;
  if (step >= 3 || step === 1) dep = sideTime(t.gateDep, f.origin.tz, ctx, "Left the gate", muted);
  else if (step === 2) {
    const takeoff = t.rwyDep.actual != null || bestTime(t.rwyDep) != null ? t.rwyDep : t.gateDep;
    dep = sideTime(takeoff, f.origin.tz, ctx, "Took off", muted);
  } else
    dep = sideTime(t.gateDep, f.origin.tz, ctx, `Departs, ${zoneWord(f.origin.iata, ctx)}`, muted);

  let arr: PassTime;
  if (step === 4) {
    const belt = f.state.arrBelt ? ` · belt ${f.state.arrBelt}` : "";
    arr = sideTime(arrTriple, f.dest.tz, ctx, `At gate${belt}`, { ...muted, plus });
  } else if (step === 3) {
    const landed = t.rwyArr.actual != null ? t.rwyArr : arrTriple;
    const shift =
      depBest != null && bestTime(landed) != null
        ? Math.max(0, dayShift(depBest, f.origin.tz, bestTime(landed) ?? 0, f.dest.tz))
        : plus;
    // Our own estimate of the touchdown says so.
    const label = f.landingEstimated && t.rwyArr.actual != null ? "Landed, estimated" : "Landed";
    arr = sideTime(landed, f.dest.tz, ctx, label, { ...muted, plus: shift });
  } else if (step === 2 || step === 1) {
    arr = sideTime(arrTriple, f.dest.tz, ctx, `Expected, ${zoneWord(arrCode, ctx)}`, {
      ...muted,
      plus,
    });
  } else {
    arr = sideTime(arrTriple, f.dest.tz, ctx, `Arrives, ${zoneWord(arrCode, ctx)}`, {
      ...muted,
      plus,
    });
  }
  return { dep, arr };
}

/** Share of the arc flown: 0 before take-off, the flight's progress in the air, 1 once down. */
export function arcProgress(f: FlightView, now: number): number {
  const step = passStep(f, now);
  if (step == null || step < 2) return 0;
  if (step >= 3) return 1;
  return flightProgress(f.state.times, now) ?? 0;
}

/* ---- Fields ------------------------------------------------------------------------- */

export interface PassField {
  key: "terminal" | "gate" | "seat" | "arrTerminal" | "arrGate" | "belt";
  label: string;
  value: string | null;
  /** Read out when the value is missing: "Gate not published yet". */
  missing: string;
  /** Gate change: the gate it replaced. */
  was: string | null;
}

export interface PassFields {
  fields: PassField[];
  /** One line instead of the fields when none of them is known. */
  none: string | null;
}

/**
 * Before take-off: Terminal · Gate · Seat (Seat only when set, and never for followers).
 * After take-off: Arr. terminal · Arr. gate · Belt. There is no "Boards" field.
 */
export function passFields(f: FlightView, now: number, gateWas: string | null): PassFields {
  const s = f.state;
  const step = passStep(f, now) ?? 0;
  const seat = f.role === "traveller" && f.booking.seat ? f.booking.seat : null;
  if (f.manual) {
    // A flight added by hand never gets gates: only the seat, when there is one.
    return seat
      ? {
          fields: [{ key: "seat", label: "Seat", value: seat, missing: "", was: null }],
          none: null,
        }
      : { fields: [], none: null };
  }
  if (step >= 2) {
    const fields: PassField[] = [
      {
        key: "arrTerminal",
        label: "Arr. terminal",
        value: s.arrTerminal,
        missing: "Arrival terminal not published yet",
        was: null,
      },
      {
        key: "arrGate",
        label: "Arr. gate",
        value: s.arrGate,
        missing: "Arrival gate not published yet",
        was: null,
      },
      {
        key: "belt",
        label: "Belt",
        value: s.arrBelt,
        missing: "Baggage belt not published yet",
        was: null,
      },
    ];
    return fields.some((x) => x.value)
      ? { fields, none: null }
      : { fields: [], none: "Arrival terminal, gate and belt not published yet." };
  }
  const fields: PassField[] = [
    {
      key: "terminal",
      label: "Terminal",
      value: s.depTerminal,
      missing: "Terminal not published yet",
      was: null,
    },
    {
      key: "gate",
      label: "Gate",
      value: s.depGate,
      missing: "Gate not published yet",
      was: s.depGate && gateWas && gateWas !== s.depGate ? gateWas : null,
    },
  ];
  if (seat) fields.push({ key: "seat", label: "Seat", value: seat, missing: "", was: null });
  return s.depTerminal || s.depGate || seat
    ? { fields, none: null }
    : { fields: [], none: "Terminal and gate not published yet." };
}

/**
 * The gate a change replaced, from the newest gate entry in the flight's updates
 * ("…gate F04 (was E19) AMS", written by core alerts.ts). Only while that change is the current gate.
 */
export function gateWasFrom(
  currentGate: string | null,
  entries: readonly { kind: string; summary: string }[],
): string | null {
  if (!currentGate) return null;
  const latest = entries.find((e) => e.kind === "gate" && /\bgate\s/i.test(e.summary));
  if (!latest) return null;
  const m = /\bgate\s+(\S+)\s+\(was\s+([^)\s]+)\)/i.exec(latest.summary);
  if (!m || m[1] !== currentGate || m[2] === currentGate) return null;
  return m[2] ?? null;
}

/* ---- Head and aircraft line ---------------------------------------------------------------- */

export interface PassHead {
  flight: string;
  /** "KL · B77W": the carrier (names are not bundled yet) and aircraft type. */
  sub: string;
  date: string;
  /** "Overnight", "Following", "Manual", joined by " · ". */
  caption: string | null;
}

export function passHead(f: FlightView): PassHead {
  const t = f.state.times;
  const dep = bestTime(t.gateDep);
  const arr = bestTime(t.gateArr) ?? bestTime(t.rwyArr);
  const overnight = dep != null && arr != null && dayShift(dep, f.origin.tz, arr, f.dest.tz) > 0;
  const friend = isFriendView(f) ? f.friend : null;
  const caption = [
    f.manual ? "Manual" : null,
    friend ? `Passenger: ${friend.name}` : null,
    f.role === "follower" && !friend ? "Following" : null,
    overnight ? "Overnight" : null,
  ].filter(Boolean);
  // The airline's name where we know it ("HK Express"); the code otherwise.
  const carrier = airlineName(f.carrier) ?? f.carrier;
  const sub = [f.marketing ? `${carrier} · as ${f.marketing}` : carrier, f.state.aircraftType]
    .filter(Boolean)
    .join(" · ");
  return {
    flight: f.label,
    sub,
    date: dateLabel(f.depDate),
    caption: caption.length ? caption.join(" · ") : null,
  };
}

/** "1 h 15 min" / "10 h": whole minutes as the pass and the rows write a flight time. */
export function formatBlock(seconds: number): string {
  const min = Math.round(seconds / 60);
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${String(m).padStart(2, "0")} min`;
}

/** Gate-to-gate seconds between two times, or null when either is unknown or they don't add up. */
function blockSeconds(dep: number | null, arr: number | null): number | null {
  return dep == null || arr == null || arr <= dep ? null : arr - dep;
}

/** "1 h 15 min" / "10 h": the timetable's gate-to-gate time. */
export function blockTime(f: FlightView): string | null {
  const t = f.state.times;
  const s = blockSeconds(scheduledTime(t.gateDep), scheduledTime(t.gateArr));
  return s == null ? null : formatBlock(s);
}

/**
 * The expected gate-to-gate time: the latest gate times (estimate or actual), the timetable's
 * where there is no news. Null for a cancelled flight.
 */
export function expectedBlockSeconds(f: FlightView): number | null {
  if (f.state.status === "cancelled") return null;
  const t = f.state.times;
  return blockSeconds(bestTime(t.gateDep), bestTime(t.gateArr));
}

export interface AircraftLine {
  /** "Boeing 777-300ER" (as the provider names it), or null. */
  type: string | null;
  tail: string | null;
  /** "7,820 km · 10 h". */
  trip: string | null;
}

export function aircraftLine(f: FlightView): AircraftLine {
  const km = f.distanceKm ? `${Math.round(f.distanceKm).toLocaleString("en-GB")} km` : null;
  const trip = [km, blockTime(f)].filter(Boolean).join(" · ") || null;
  return { type: f.state.aircraftType, tail: f.state.tail, trip };
}

/** The pass's accessible name: "Boarding pass, KL 897 Amsterdam to Beijing". */
export function passLabel(f: FlightView): string {
  const to = f.state.status === "diverted" && f.divertedTo ? f.divertedTo : f.dest.iata;
  return `Boarding pass, ${f.label} ${cityOf(f.origin.iata)} to ${cityOf(to)}`;
}
