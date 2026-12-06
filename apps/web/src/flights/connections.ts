import {
  bestTime,
  type Connection,
  type ConnectionLeg,
  connectionBetween,
  connectionLegOfView,
  type FlightView,
} from "@jetward/core";
import { isFriendView } from "./friend-view.ts";
import { spokenDuration } from "./row-model.ts";

/*
 * Connections on screen: the web side of `connectionBetween` (core).
 * Which of the rows are one person's legs, the words for the strip and the detail row, and the
 * leg before a flight. Pure (test/connections.test.ts).
 */

/** The row as a leg of one person, or null for a flight that isn't theirs (one you only follow). */
export function legOf(f: FlightView): ConnectionLeg | null {
  if (isFriendView(f)) return connectionLegOfView(f, f.friend.id);
  return f.role === "traveller" ? connectionLegOfView(f, "me") : null;
}

/** The connection from `a` to `b` (departure order), or null. */
export function connectionOf(a: FlightView, b: FlightView): Connection | null {
  const x = legOf(a);
  const y = legOf(b);
  return x && y ? connectionBetween(x, y) : null;
}

/**
 * The connection under each row of the list: the row and the next one are adjacent legs of one
 * person (yours, or the same friend's). Rows of other people between two legs break the pair, so
 * with several people travelling at once the strip shows only where the two legs sit together.
 */
export function connectionsAfter(rows: readonly FlightView[]): (Connection | null)[] {
  return rows.map((f, i) => {
    const next = rows[i + 1];
    return next ? connectionOf(f, next) : null;
  });
}

/** "4 h 26" or "45 min" (the strip sets the number in 600 weight). */
export function formatLayover(seconds: number): string {
  const min = Math.floor(seconds / 60);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")}`;
}

/** "4 hours 26 minutes" for the accessible name. */
export function spokenLayover(seconds: number): string {
  // A valid layover under a minute reads "0 minutes".
  if (seconds < 60) return `${Math.floor(seconds / 60)} minutes`;
  return spokenDuration(seconds);
}

export interface ConnectionPill {
  tone: "warn" | "bad" | "neutral";
  text: string;
}

/** The word on the right: missed / risky / tight win over "Change airport", then "Long". */
export function connectionPill(c: Connection): ConnectionPill | null {
  if (c.bucket === "missed") return { tone: "bad", text: "Missed" };
  if (c.bucket === "risky") return { tone: "warn", text: "Risky" };
  if (c.bucket === "tight") return { tone: "warn", text: "Tight" };
  if (c.airportChange) return { tone: "neutral", text: "Change airport" };
  if (c.bucket === "long") return { tone: "neutral", text: "Long" };
  return null;
}

/** The strip's left text in three parts (the number is set in 600 weight). */
export interface ConnectionWords {
  before: string;
  strong: string;
  after: string;
}

export function connectionWords(c: Connection): ConnectionWords {
  if (c.bucket === "missed") {
    return {
      before: "Lands ",
      strong: formatLayover(-c.gapSec),
      after: " after the next one leaves",
    };
  }
  return {
    before: "",
    strong: formatLayover(c.gapSec),
    after: c.airportChange ? ` · ${c.at}` : ` at ${c.at}`,
  };
}

/** The strip's accessible name: "Connection: 1 hour 5 minutes at PVG, tight." */
export function connectionSpoken(c: Connection): string {
  if (c.bucket === "missed") {
    return `Connection missed: lands ${spokenLayover(-c.gapSec)} after the next flight leaves.`;
  }
  const where = c.airportChange ? ` from ${c.at}` : ` at ${c.at}`;
  const pill = connectionPill(c);
  return `Connection: ${spokenLayover(c.gapSec)}${where}${pill ? `, ${pill.text.toLowerCase()}` : ""}.`;
}

/**
 * The detail row's sub line on the second leg: "1 h 05 at PVG · lands 08:15". `landsAt` is the
 * first leg's arrival time as clock text. A missed connection says how far past it landed.
 */
export function connectionSub(c: Connection, landsAt: string | null): string {
  if (c.bucket === "missed") {
    const gap = formatLayover(-c.gapSec);
    return landsAt
      ? `Lands ${landsAt}, ${gap} after this one leaves`
      : `Lands ${gap} after this one leaves`;
  }
  const head = `${formatLayover(c.gapSec)}${c.airportChange ? ` · ${c.at}` : ` at ${c.at}`}`;
  return landsAt ? `${head} · lands ${landsAt}` : head;
}

export interface PreviousLeg {
  first: FlightView;
  connection: Connection;
}

const depOf = (f: FlightView) => bestTime(f.state.times.gateDep) ?? 0;

/**
 * The leg just before `f` among `pool` (the same person's flights; the caller picks the pool) and
 * its connection to `f`, or null when it isn't one. "Just before" is the departure order the list
 * uses, so the detail row and the strip agree.
 */
export function previousLeg(f: FlightView, pool: readonly FlightView[]): PreviousLeg | null {
  const who = legOf(f)?.who;
  if (who === undefined) return null;
  const mine = depOf(f);
  let prev: FlightView | null = null;
  for (const g of pool) {
    if (g.id === f.id || legOf(g)?.who !== who) continue;
    const d = depOf(g);
    if (d > mine || (d === mine && g.id > f.id)) continue;
    if (prev === null || d > depOf(prev) || (d === depOf(prev) && g.id > prev.id)) prev = g;
  }
  if (!prev) return null;
  const connection = connectionOf(prev, f);
  return connection ? { first: prev, connection } : null;
}
