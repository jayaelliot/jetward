/*
 * Which Passport rows are open: one stored object of ids (`year-2026`, `rec-Flights`,
 * `top-routes`), each true or false, per user in localStorage. Every read and write is wrapped in
 * try/catch: with storage blocked the defaults apply and the rows still work for the session.
 */

import { isFreshStamp } from "./fresh-stamps.ts";

export const OPEN_KEY = "lf.passport.open.v1";

export type OpenState = Record<string, boolean>;

const key = (userId: string) => `${OPEN_KEY}:${userId}`;

/** Disclosure ids. */
export const yearId = (year: number) => `year-${year}`;
export const recordId = (title: string) => `rec-${title}`;

/** A year the booklet shows, newest first. */
export interface YearOpenInfo {
  id: string;
  /** Has at least one stamp, so its row is a button. */
  hasStamps: boolean;
  /** Holds a stamp that is new this session (`isFreshStamp`). */
  fresh: boolean;
}

/**
 * Pure: the open state to render with.
 * - Nothing stored (first visit): only the newest year with stamps is open.
 * - Stored state wins after that; an id that isn't stored is closed.
 * - A year holding a fresh stamp is always open, whatever is stored.
 */
export function resolveOpen(stored: OpenState | null, years: readonly YearOpenInfo[]): OpenState {
  const out: OpenState = { ...(stored ?? {}) };
  if (stored == null) {
    const newest = years.find((y) => y.hasStamps);
    if (newest) out[newest.id] = true;
  }
  for (const y of years) if (y.fresh && y.hasStamps) out[y.id] = true;
  return out;
}

/**
 * The open state a Booklet starts with: the saved record for `userId`, or the defaults. With no
 * user id yet (the profile is still loading) nothing is read from storage, and the defaults
 * apply until the Booklet is rebuilt for the real id.
 */
export function initialOpen(
  userId: string | null,
  model: { years: readonly { year: number; stamps: readonly { country: string }[] }[] },
): OpenState {
  const infos: YearOpenInfo[] = model.years.map((y) => ({
    id: yearId(y.year),
    hasStamps: y.stamps.length > 0,
    fresh: y.stamps.some((s) => isFreshStamp(s.country)),
  }));
  return resolveOpen(readOpen(userId), infos);
}

/** Pure: `state` with `id` flipped. */
export function toggled(state: OpenState, id: string): OpenState {
  return { ...state, [id]: !state[id] };
}

/** Pure: whether two states open the same rows (false and missing count alike). */
export function sameOpen(a: OpenState, b: OpenState): boolean {
  const ids = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const id of ids) if (!!a[id] !== !!b[id]) return false;
  return true;
}

/** The stored state, or null: never stored, unreadable, or storage blocked. */
export function readOpen(userId: string | null): OpenState | null {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(key(userId));
    if (raw == null) return null;
    const v: unknown = JSON.parse(raw);
    if (v == null || typeof v !== "object" || Array.isArray(v)) return null;
    const out: OpenState = {};
    for (const [k, val] of Object.entries(v)) if (typeof val === "boolean") out[k] = val;
    return out;
  } catch {
    return null;
  }
}

export function writeOpen(userId: string | null, state: OpenState) {
  if (!userId) return;
  try {
    localStorage.setItem(key(userId), JSON.stringify(state));
  } catch {
    // Private window or blocked storage: the rows just start from the defaults next time.
  }
}
