/**
 * Visa / entry lookup. Pure: the matrix is passed in
 * (apps/web/public/ref/visa-matrix.json, built by scripts/ref/fetch-visa-data.mjs).
 * Indicative only: rules change, the UI must say so. Nationality is the only input.
 */

import { ETA_TABLE, type EtaTable, SCHENGEN_MEMBERS } from "./eta-table.ts";

export type VisaCategory =
  | "home"
  | "visa-free"
  | "eta"
  | "e-visa"
  | "visa-on-arrival"
  | "visa-required"
  | "no-admission";

export type EntryCategory = VisaCategory | "unknown";

/**
 * A hand-kept correction to the snapshot (scripts/ref/visa-corrections.json). It counts only
 * while today <= `until` (local date, YYYY-MM-DD); a null `until` is open-ended.
 */
export interface VisaOverride {
  passport: string;
  destination: string;
  category: VisaCategory;
  days: number | null;
  until: string | null;
  /** When we verified it, YYYY-MM-DD. */
  checked: string;
  /** Where we verified it (URL). */
  source: string;
}

/** The bundled file apps/web/public/ref/visa-matrix.json. */
export interface VisaMatrix {
  source: string;
  dataDate: string;
  generatedAt: string;
  /** ISO2 list; the column order of every row string. */
  countries: string[];
  /** [category, visaFreeDays | null]; a row char is the base-62 index (0-9 a-z A-Z) into this. */
  categories: [VisaCategory, number | null][];
  /** Passport ISO2 -> one char per destination. */
  rows: Record<string, string>;
  /** Hand-kept corrections; absent in files built before corrections existed. */
  overrides?: VisaOverride[];
}

export interface EntryEta {
  name: string;
  feeText: string | null;
  officialUrl: string;
}

export interface EntryResult {
  category: EntryCategory;
  days: number | null;
  /** The passport that gives this result. */
  viaPassport: string;
  /** Words, never colour alone. */
  label: string;
  eta?: EntryEta;
  /** Set when this result comes from a hand-kept correction, not from the snapshot. */
  override?: { checked: string; until: string | null; source: string };
}

export const MAX_PASSPORTS = 3;

/** Best first. */
export const VISA_CATEGORY_ORDER: readonly VisaCategory[] = [
  "home",
  "visa-free",
  "eta",
  "visa-on-arrival",
  "e-visa",
  "visa-required",
  "no-admission",
];

export const VISA_CATEGORY_LABELS: Readonly<Record<EntryCategory, string>> = {
  home: "Home country",
  "visa-free": "Visa-free",
  eta: "eTA needed",
  "visa-on-arrival": "Visa on arrival",
  "e-visa": "eVisa needed",
  "visa-required": "Visa required",
  "no-admission": "Entry not permitted",
  unknown: "No data",
};

/** Today as YYYY-MM-DD in the user's local time zone. */
export function deviceToday(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** The override for passport -> destination that still counts on `today`, if any. */
export function activeOverride(
  matrix: VisaMatrix,
  passport: string,
  destination: string,
  today: string,
): VisaOverride | undefined {
  return matrix.overrides?.find(
    (o) =>
      o.passport === passport &&
      o.destination === destination &&
      (o.until === null || today <= o.until),
  );
}

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const SCHENGEN = new Set(SCHENGEN_MEMBERS);

/** True when both countries are Schengen members (or the same one): no border check applies. */
export function isSchengenPair(a: string, b: string): boolean {
  return SCHENGEN.has(a.toUpperCase()) && SCHENGEN.has(b.toUpperCase());
}

/** Hide the Entry line for domestic flights and travel inside Schengen. */
export function hideEntryLine(departureCountry: string, arrivalCountry: string): boolean {
  return (
    departureCountry.toUpperCase() === arrivalCountry.toUpperCase() ||
    isSchengenPair(departureCountry, arrivalCountry)
  );
}

function checkPassports(passports: readonly string[], matrix: VisaMatrix): string[] {
  if (passports.length < 1) throw new RangeError("At least one passport is needed");
  if (passports.length > MAX_PASSPORTS) {
    throw new RangeError(`At most ${MAX_PASSPORTS} passports are supported`);
  }
  const out: string[] = [];
  for (const raw of passports) {
    const code = raw.toUpperCase();
    if (!Object.hasOwn(matrix.rows, code)) throw new RangeError(`Unknown passport country: ${raw}`);
    if (out.includes(code)) throw new RangeError(`Duplicate passport: ${raw}`);
    out.push(code);
  }
  return out;
}

function rankOf(category: EntryCategory): number {
  return category === "unknown"
    ? VISA_CATEGORY_ORDER.length
    : VISA_CATEGORY_ORDER.indexOf(category);
}

/** Visa-free: a known day count beats a shorter one; "days unknown" (e.g. EU free movement) beats all. */
function dayScore(days: number | null): number {
  return days === null ? Number.POSITIVE_INFINITY : days;
}

function better(a: EntryResult, b: EntryResult): boolean {
  const ra = rankOf(a.category);
  const rb = rankOf(b.category);
  if (ra !== rb) return ra < rb;
  return a.category === "visa-free" && dayScore(a.days) > dayScore(b.days);
}

function cell(
  matrix: VisaMatrix,
  passport: string,
  column: number,
): [VisaCategory, number | null] | null {
  const ch = matrix.rows[passport]?.[column];
  if (ch === undefined) return null;
  return matrix.categories[ALPHABET.indexOf(ch)] ?? null;
}

function labelFor(category: EntryCategory, days: number | null, etaName: string | null): string {
  if (category === "visa-free" && days !== null) return `Visa-free · ${days} days`;
  if (category === "eta" && etaName) return `${etaName} needed`;
  return VISA_CATEGORY_LABELS[category];
}

function resultFor(
  passport: string,
  destination: string,
  column: number,
  matrix: VisaMatrix,
  etaTable: EtaTable,
  today: string,
): EntryResult {
  const over = activeOverride(matrix, passport, destination, today);
  const found: [VisaCategory, number | null] | null = over
    ? [over.category, over.days]
    : cell(matrix, passport, column);
  if (!found) {
    return {
      category: "unknown",
      days: null,
      viaPassport: passport,
      label: VISA_CATEGORY_LABELS.unknown,
    };
  }
  const [category, days] = found;
  // A scheme that is not live (ETIAS today) is never named; the matrix category stands alone.
  const info = category === "eta" ? etaTable[destination] : undefined;
  const eta = info?.live ? info : undefined;
  const result: EntryResult = {
    category,
    days: category === "visa-free" ? days : null,
    viaPassport: passport,
    label: labelFor(category, days, eta?.name ?? null),
  };
  if (eta) result.eta = { name: eta.name, feeText: eta.feeText, officialUrl: eta.officialUrl };
  if (over) result.override = { checked: over.checked, until: over.until, source: over.source };
  return result;
}

function bestOf(
  codes: readonly string[],
  dest: string,
  column: number,
  matrix: VisaMatrix,
  etaTable: EtaTable,
  today: string,
): EntryResult {
  let best: EntryResult | null = null;
  for (const passport of codes) {
    const result = resultFor(passport, dest, column, matrix, etaTable, today);
    if (!best || better(result, best)) best = result;
  }
  // checkPassports guarantees at least one code.
  return best as EntryResult;
}

/**
 * Entry requirement for `destination` with 1..3 passports; the best option wins and
 * `viaPassport` says which passport gives it. Ties go to the earlier passport.
 * Throws RangeError for 0 or more than MAX_PASSPORTS passports, duplicates and unknown passports.
 * An unknown destination returns category "unknown". Overrides apply while `today` (local
 * YYYY-MM-DD, default now) is on or before their `until`.
 */
export function entryFor(
  passports: readonly string[],
  destination: string,
  matrix: VisaMatrix,
  etaTable: EtaTable = ETA_TABLE,
  today: string = deviceToday(),
): EntryResult {
  const codes = checkPassports(passports, matrix);
  const dest = destination.toUpperCase();
  const column = matrix.countries.indexOf(dest);
  return bestOf(codes, dest, column, matrix, etaTable, today);
}

/** Entry result for every country in the matrix, for the world map and the list. */
export function entryMap(
  passports: readonly string[],
  matrix: VisaMatrix,
  etaTable: EtaTable = ETA_TABLE,
  today: string = deviceToday(),
): Record<string, EntryResult> {
  const codes = checkPassports(passports, matrix);
  const out: Record<string, EntryResult> = {};
  matrix.countries.forEach((dest, column) => {
    out[dest] = bestOf(codes, dest, column, matrix, etaTable, today);
  });
  return out;
}
