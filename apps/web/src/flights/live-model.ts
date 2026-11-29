import {
  type FlightView,
  isAirborne,
  type LiveFix,
  liveToPositionFix,
  type PositionFix,
} from "@jetward/core";
import type { LiveState } from "../data/live.ts";
import { phaseOf } from "../lib/describe.ts";
import { agoLabel } from "../lib/format.ts";
import {
  headingText,
  liveAltitudeText,
  speedKtText,
  type Units,
  verticalRateText,
} from "../lib/units.ts";
import { inboundInAir } from "./inbound-plane.ts";

/*
 * The Live card, as pure data: which tiles, which extras, the emergency
 * treatment and the footer line. LiveCard.tsx only lays it out.
 */

/** A fix older than this is "no signal": values dim and the footer says "Last seen". */
export const STALE_FIX_SEC = 60;
/** The Follow button needs a fix at most this old. */
export const FOLLOW_MAX_AGE_SEC = 10 * 60;

/** Live card shown: in the air, a flight the server can look up. Pure. `now`: epoch s. */
export function liveCardShown(f: FlightView, now: number): boolean {
  return !f.manual && isAirborne(phaseOf(f, now).phase);
}

/**
 * The Follow button: the card is on (or the inbound aircraft is in focus on the map) and a fix
 * at most ten minutes old exists. Pure.
 */
export function canFollow(f: FlightView, now: number, inboundFocus = false): boolean {
  const fix = f.adsb?.lastFix;
  const on = liveCardShown(f, now) || (inboundFocus && inboundInAir(f, now));
  return on && fix != null && now - fix.at <= FOLLOW_MAX_AGE_SEC;
}

/** The title of the Live card while the inbound aircraft is the one in the air. Pure. */
export function inboundTitle(f: FlightView): string {
  const n = f.inbound?.flight?.trim();
  return n ? `Your plane · now flying ${n}` : "Your plane · in the air";
}

export type EmergencyKind = "general" | "nordo" | "unlawful" | "other";

export interface Emergency {
  kind: EmergencyKind;
  /** The line under the title. */
  text: string;
}

const EMERGENCY_TEXT = {
  general: "Squawking 7700: the crew has declared an emergency.",
  nordo: "Squawking 7600: radio trouble. The crew can still fly the plane normally.",
  unlawful: "Squawking 7500: the hijack code. This is often a transponder set by mistake.",
} as const;

/**
 * Squawk 7700, 7600 or 7500, or readsb's `emergency` field other than null / "none". The squawk
 * wins; the field decides the copy otherwise (an unknown value gets a plain line). Pure.
 */
export function emergencyOf(
  fix: Pick<LiveFix, "squawk" | "emergency"> | null | undefined,
): Emergency | null {
  if (!fix) return null;
  const bySquawk: Record<string, "general" | "nordo" | "unlawful"> = {
    "7700": "general",
    "7600": "nordo",
    "7500": "unlawful",
  };
  const code = fix.squawk ? bySquawk[fix.squawk.trim()] : undefined;
  if (code) return { kind: code, text: EMERGENCY_TEXT[code] };
  const e = fix.emergency?.trim().toLowerCase();
  if (!e || e === "none") return null;
  if (e === "general" || e === "nordo" || e === "unlawful") {
    return { kind: e, text: EMERGENCY_TEXT[e] };
  }
  return { kind: "other", text: `The plane is reporting an emergency status: ${e}.` };
}

export interface LiveTile {
  key: "alt" | "speed" | "vrate" | "heading";
  label: string;
  /** Null: no value, shown as a dash. */
  value: string | null;
}

export interface LiveFooter {
  text: string;
  /** Ends with " · adsb.lol" (a link to the data sources). */
  source: boolean;
  /** Shows the Resume button. */
  resume: boolean;
}

export interface LiveCardModel {
  /** Null: no position at all, the card says so in `empty`. */
  tiles: LiveTile[] | null;
  empty: string | null;
  /** Values in the muted ink: no signal for over a minute. */
  dim: boolean;
  extras: string | null;
  emergency: Emergency | null;
  footer: LiveFooter | null;
}

export interface LiveCardInput {
  /** The flight with the live fixes merged in, so `adsb.lastFix` is the newest position. */
  f: FlightView;
  state: LiveState;
  /** The session's live fixes, oldest first. */
  fixes: readonly LiveFix[];
  /** Epoch seconds. */
  now: number;
}

/** Everything the Live card shows. Pure. */
export function liveCardModel(input: LiveCardInput, u: Units): LiveCardModel {
  const { f, state, fixes, now } = input;
  const newest = fixes.length > 0 ? (fixes[fixes.length - 1] as LiveFix) : null;
  const fix: PositionFix | null = f.adsb?.lastFix ?? (newest ? liveToPositionFix(newest) : null);
  // The extras and the emergency come from the live fix that is the one on show.
  const live = newest && fix && Math.floor(newest.at / 1000) >= fix.at ? newest : null;

  const empty = fix ? null : "No position yet. The map shows where the timetable puts the plane.";
  const tiles: LiveTile[] | null = fix
    ? [
        {
          key: "alt",
          label: "Altitude",
          value: fix.altFt != null ? liveAltitudeText(fix.altFt, u) : null,
        },
        {
          key: "speed",
          label: "Ground speed",
          value: fix.gsKt != null ? speedKtText(fix.gsKt, u) : null,
        },
        {
          key: "vrate",
          label: "Vertical rate",
          value: fix.rateFpm != null ? verticalRateText(fix.rateFpm, u) : null,
        },
        {
          key: "heading",
          label: "Heading",
          value: fix.trackDeg != null ? headingText(fix.trackDeg) : null,
        },
      ]
    : null;

  const extras = live ? extrasLine(live, u) : null;
  const emergency = emergencyOf(live);

  const age = fix ? Math.max(0, now - fix.at) : 0;
  const ago = fix ? agoLabel(fix.at, now) : "";
  const fromCheck = fix ? ` From our last check, ${ago}.` : "";
  let footer: LiveFooter | null = null;
  let dim = false;
  if (state === "idle") {
    footer = { text: "Live paused", source: false, resume: true };
  } else if (state === "paused-budget") {
    footer = {
      text: `Live paused for today (data limit).${fromCheck}`,
      source: false,
      resume: false,
    };
  } else if (state === "paused-rate" || state === "error") {
    footer = { text: `Live data is busy.${fromCheck}`, source: false, resume: false };
  } else if (fix) {
    if (fixes.length > 0) {
      dim = age > STALE_FIX_SEC;
      footer = {
        text: dim ? `Last seen ${ago}` : `Updated ${Math.round(age)} s ago`,
        source: true,
        resume: false,
      };
    } else {
      footer = { text: `From our last check, ${ago}`, source: true, resume: false };
    }
  }
  return { tiles, empty, dim, extras, emergency, footer };
}

/** "Mach 0.78 · Selected 37,000 ft · Squawk 2312": the parts that are present, or null. */
function extrasLine(fix: LiveFix, u: Units): string | null {
  const parts: string[] = [];
  if (fix.mach != null) parts.push(`Mach ${fix.mach.toFixed(2)}`);
  if (fix.navAltFt != null) parts.push(`Selected ${liveAltitudeText(fix.navAltFt, u)}`);
  if (fix.squawk) parts.push(`Squawk ${fix.squawk}`);
  return parts.length > 0 ? parts.join(" · ") : null;
}
