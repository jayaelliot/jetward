import {
  arrivalDelay,
  CONFIG,
  departureDelay,
  type FlightView,
  formatDuration,
  localDate,
  localTime,
  type UserSettings,
} from "@jetward/core";

export interface TimeCtx {
  mode: UserSettings["timeMode"];
  /** The user's own zone (auto-detected, saved as homeTz). */
  homeTz: string | null;
}

export interface Clock {
  main: string;
  /** Second reading for "both" mode, e.g. "13:35 yours". */
  alt: string | null;
}

/** A time of day under the user's time mode: airport zone by default. 24 h. */
export function clock(epoch: number, tz: string, ctx: TimeCtx): Clock {
  if (ctx.mode === "mine" && ctx.homeTz) return { main: localTime(epoch, ctx.homeTz), alt: null };
  const main = localTime(epoch, tz);
  if (ctx.mode === "both" && ctx.homeTz && ctx.homeTz !== tz) {
    const mine = localTime(epoch, ctx.homeTz);
    if (mine !== main) return { main, alt: `${mine} yours` };
  }
  return { main, alt: null };
}

/** Plain string form of `clock`, for sentences. */
export function clockText(epoch: number, tz: string, ctx: TimeCtx): string {
  const c = clock(epoch, tz, ctx);
  return c.alt ? `${c.main} (${c.alt})` : c.main;
}

/** Days the arrival's local date lies after the departure's local date (0, 1, 2...). */
export function dayShift(dep: number, originTz: string, arr: number, destTz: string): number {
  const d = (s: string) => Date.parse(`${s}T00:00:00Z`) / 86_400_000;
  return Math.round(d(localDate(arr, destTz)) - d(localDate(dep, originTz)));
}

/** "Sat 8 Nov" from "YYYY-MM-DD". */
export function dateLabel(isoDate: string): string {
  const t = Date.parse(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(t)) return isoDate;
  return new Date(t).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

/** Device-local "HH:MM" (24 h) for "last checked" and the alert log. */
export function deviceTime(epochSec: number): string {
  return new Date(epochSec * 1000).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/** Device-local day heading for the alert log: "Today", "Yesterday", or "Fri 7 Nov". */
export function dayHeading(epochSec: number, nowSec: number): string {
  const day = (s: number) => {
    const d = new Date(s * 1000);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000;
  };
  const diff = day(nowSec) - day(epochSec);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return new Date(epochSec * 1000).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

export type Tone = "neutral" | "good" | "warn" | "bad";

export interface Badge {
  text: string;
  tone: Tone;
}

/** The delay badge: against the arrival once the flight is under way, else against departure. */
export function delayBadge(f: FlightView): Badge | null {
  if (f.manual) return null;
  if (f.state.status === "cancelled") return { text: "Cancelled", tone: "bad" };
  if (f.state.status === "diverted") return { text: "Diverted", tone: "bad" };
  const underway =
    f.state.times.rwyDep.actual != null ||
    f.state.times.gateDep.actual != null ||
    ["departed", "landed", "arrived"].includes(f.state.status);
  const d = underway
    ? (arrivalDelay(f.state.times) ?? departureDelay(f.state.times))
    : departureDelay(f.state.times);
  if (d == null) return null;
  if (Math.abs(d) < CONFIG.alerts.timeChange) return { text: "On time", tone: "good" };
  return d > 0
    ? { text: `${formatDuration(d)} late`, tone: "warn" }
    : { text: `${formatDuration(-d)} early`, tone: "good" };
}

/** "just now", "5 min ago", "2 h ago", "3 days ago", then a date: for "Last seen" lines. */
export function agoLabel(epochSec: number, nowSec: number): string {
  const diff = Math.max(0, Math.round(nowSec - epochSec));
  if (diff < 60) return "just now";
  const min = Math.floor(diff / 60);
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  if (d < 14) return d === 1 ? "yesterday" : `${d} days ago`;
  return new Date(epochSec * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}
