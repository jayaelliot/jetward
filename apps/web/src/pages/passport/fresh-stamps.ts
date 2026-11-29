/*
 * New stamps. A stamp the holder has not seen yet is pressed onto its visa
 * page the first time the Passport shows it, and keeps a "New" tag for the rest of the app
 * session. What has been seen lives in localStorage per user: a per-device convenience, so a
 * second device presses the same stamp once more. The very first look (nothing stored) presses
 * nothing, or a long history would arrive as a wall of new stamps.
 */

import { onSignOut } from "../../data/sign-out.ts";

const key = (userId: string) => `lf-stamps-seen:${userId}`;

/** Pure: the countries to press, given what was stored (null: never stored). */
export function pickFresh(
  countries: readonly string[],
  stored: readonly string[] | null,
): string[] {
  if (stored == null) return [];
  const seen = new Set(stored);
  return countries.filter((c) => !seen.has(c));
}

function read(userId: string): string[] | null {
  try {
    const raw = localStorage.getItem(key(userId));
    if (raw == null) return null;
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : null;
  } catch {
    return null;
  }
}

function write(userId: string, countries: readonly string[]) {
  try {
    localStorage.setItem(key(userId), JSON.stringify([...new Set(countries)].sort()));
  } catch {
    // Private window or blocked storage: the stamps just won't be pressed.
  }
}

let fresh = new Set<string>();

/** Whether `country`'s stamp is new this session. */
export const isFreshStamp = (country: string) => fresh.has(country);

/**
 * Called with every stamp the Passport is about to show. Adds the unseen ones to this session's
 * new set and records all of them as seen.
 */
export function noteStamps(countries: readonly string[], userId: string | null) {
  if (!userId) return;
  const stored = read(userId);
  for (const c of pickFresh(countries, stored)) fresh.add(c);
  if (stored == null || countries.some((c) => !stored.includes(c))) {
    write(userId, [...(stored ?? []), ...countries]);
  }
}

/** Sign-out or account switch: the next account starts with no new stamps. */
export function resetFreshStamps() {
  fresh = new Set();
}
onSignOut(resetFreshStamps);
