import type { EntrySummary } from "@jetward/core";
import { joinCountryNames } from "../../ref/country-names.ts";

/** Words of the Where screen's summary, pure so they are tested. */

/** "countries you can enter without a visa" (singular for exactly one). */
export function heroSub(n: number): string {
  return n === 1
    ? "country you can enter without a visa"
    : "countries you can enter without a visa";
}

/** "12 more with a visa on arrival or an eVisa", or null when there are none. */
export function moreLine(n: number): string | null {
  return n > 0 ? `${n} more with a visa on arrival or an eVisa` : null;
}

/** "With your Japan passport" / "... Japan and Canada passports". */
export function withLine(passports: readonly string[]): string {
  return `With your ${joinCountryNames(passports)} ${passports.length === 1 ? "passport" : "passports"}`;
}

/** One sentence for screen readers (the visible hero is aria-hidden) and the map's label. */
export function summarySentence(s: EntrySummary, passports: readonly string[]): string {
  const more = moreLine(s.withVisaEasy);
  return [
    `${s.withoutVisa} ${heroSub(s.withoutVisa)}`,
    more ? `, and ${more}` : "",
    `. ${withLine(passports)}.`,
  ].join("");
}
