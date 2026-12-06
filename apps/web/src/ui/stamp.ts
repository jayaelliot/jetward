/*
 * Passport stamps: one shape and one ink per region, the same drawing on the
 * pass and in the passport. Pure; StampArt.tsx draws it.
 */

import { regionOfCountry } from "@jetward/core";

/**
 * Four regions: Europe · Asia-Pacific incl. Oceania · Americas · Africa and Middle East,
 * plus "other" for a country core has no bucket for (Antarctica, unknown codes), which gets a
 * neutral fallback shape. The grouping itself lives in core (`regions.ts`), so the pass and the
 * passport always agree.
 */
export type StampRegion = "eu" | "ap" | "am" | "afme" | "other";

/** The landing stamp on the pass maps carrier country codes to a stamp region. */
const FROM_CORE = { EU: "eu", AP: "ap", AM: "am", AFME: "afme" } as const;

/** The stamp region of an ISO 3166-1 alpha-2 country code; "other" when core has none. */
export function regionOf(country: string): StampRegion {
  const r = regionOfCountry(country.toUpperCase());
  return r ? FROM_CORE[r] : "other";
}

/** The ink token of a region: the four stamp inks, and --ink-2 for the fallback. */
export function inkOf(region: StampRegion): string {
  return region === "other" ? "var(--ink-2)" : `var(--ink-${region})`;
}

/** Tilt of ±2° or ±4°, picked by the country code, so a country always lands the same way. */
export function tiltOf(country: string): number {
  const c = country.toUpperCase();
  const n = (c.charCodeAt(0) || 0) * 31 + (c.charCodeAt(1) || 0);
  return [-4, -2, 2, 4][n % 4] ?? -4;
}

/** "08 NOV" from "YYYY-MM-DD": the first-landing date under the code. */
export function stampDate(isoDate: string): string {
  const t = Date.parse(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(t)) return "";
  const d = new Date(t);
  const mon = d.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" }).toUpperCase();
  return `${String(d.getUTCDate()).padStart(2, "0")} ${mon.slice(0, 3)}`;
}
