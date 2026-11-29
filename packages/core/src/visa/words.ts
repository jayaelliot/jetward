/**
 * The words and counts of the visa screens. Pure:
 * everything is derived from `EntryResult`s that `entryFor` / `entryMap` already produced. A colour
 * never appears without its word; the UI draws the colour from the kind.
 *
 * `label` on EntryResult (entry.ts) is the older wording and is left as it was; the screens use
 * the functions here.
 */

import {
  deviceToday,
  type EntryResult,
  entryFor,
  entryMap,
  MAX_PASSPORTS,
  type VisaMatrix,
} from "./entry.ts";
import { ETA_TABLE, type EtaTable } from "./eta-table.ts";

/** What a destination is drawn as. Matches the CSS modifiers `.wg-sw--{kind}` and `--entry-{kind}`. */
export type EntryKind = "home" | "free" | "eta" | "voa" | "evisa" | "required" | "none" | "nodata";

/** Best first, which is also the legend and chip order (without "All"). */
export const ENTRY_KINDS: readonly EntryKind[] = [
  "home",
  "free",
  "eta",
  "voa",
  "evisa",
  "required",
  "none",
  "nodata",
];

export function entryKind(r: Pick<EntryResult, "category">): EntryKind {
  switch (r.category) {
    case "home":
      return "home";
    case "visa-free":
      return "free";
    case "eta":
      return "eta";
    case "visa-on-arrival":
      return "voa";
    case "e-visa":
      return "evisa";
    case "visa-required":
      return "required";
    case "no-admission":
      return "none";
    default:
      return "nodata";
  }
}

/** Category word for chips, the legend and group heads. */
export const KIND_WORD: Readonly<Record<EntryKind, string>> = {
  home: "Home",
  free: "Visa-free",
  eta: "eTA",
  voa: "Visa on arrival",
  evisa: "eVisa",
  required: "Visa required",
  none: "No admission",
  nodata: "No data",
};

export const DISCLAIMER = "Rules change. Check the official source before you travel.";

/**
 * The entry line on the flight page and in lists: "Visa-free, 90 days", "eTA needed, UK ETA".
 * Null for "no data" (the line is hidden).
 */
export function entryLine(r: EntryResult): string | null {
  switch (entryKind(r)) {
    case "home":
      return "Home";
    case "free":
      return r.days === null ? "Visa-free" : `Visa-free, ${r.days} days`;
    case "eta":
      return r.eta ? `eTA needed, ${r.eta.name}` : "eTA needed";
    case "voa":
      return "Visa on arrival";
    case "evisa":
      return "eVisa needed";
    case "required":
      return "Visa required";
    case "none":
      return "No admission";
    default:
      return null;
  }
}

/** The country card's head: the entry line, or "No data". */
export const entryHead = (r: EntryResult): string => entryLine(r) ?? "No data";

/** The card's sub line. `homeCountry` is the passport country's name, for "home". */
export function entrySub(r: EntryResult, homeCountry = "this country"): string {
  switch (entryKind(r)) {
    case "home":
      return `You hold a ${homeCountry} passport.`;
    case "free":
      return r.days === null ? "Stay length not listed." : `Stays of up to ${r.days} days.`;
    case "eta":
      return "Apply online before you fly.";
    case "voa":
      return "You get the visa at the border.";
    case "evisa":
      return "Apply online before you fly.";
    case "required":
      return "Apply for a visa before you travel.";
    case "none":
      return "Entry isn't allowed with this passport, according to the data.";
    default:
      return "This place isn't in the entry table.";
  }
}

/** Two results say the same thing to the traveller (kind, days, named eTA). */
export function sameEntry(a: EntryResult, b: EntryResult): boolean {
  return (
    entryKind(a) === entryKind(b) &&
    a.days === b.days &&
    (a.eta?.name ?? "") === (b.eta?.name ?? "")
  );
}

/** One result per passport, in the order given (the card's "By passport" rows). */
export function entriesByPassport(
  passports: readonly string[],
  destination: string,
  matrix: VisaMatrix,
  etaTable: EtaTable = ETA_TABLE,
  today: string = deviceToday(),
): { passport: string; result: EntryResult }[] {
  return passports.map((p) => ({
    passport: p.toUpperCase(),
    result: entryFor([p], destination, matrix, etaTable, today),
  }));
}

/**
 * "via DE": the passport that gives the best result, but only when the passports give different
 * results for this destination. When they all agree it is null and nothing is shown.
 */
export function viaPassport(best: EntryResult, all: readonly EntryResult[]): string | null {
  return all.every((r) => sameEntry(r, best)) ? null : best.viaPassport;
}

export type KindCounts = Record<EntryKind, number>;

export interface EntrySummary {
  counts: KindCounts;
  /** The hero: visa-free plus eTA, home excluded ("without a visa"). */
  withoutVisa: number;
  /** Visa on arrival plus eVisa ("N more with ..."). */
  withVisaEasy: number;
}

/** Counts per kind over `entryMap` output, plus the two headline numbers. */
export function summarize(map: Readonly<Record<string, EntryResult>>): EntrySummary {
  const counts = Object.fromEntries(ENTRY_KINDS.map((k) => [k, 0])) as KindCounts;
  for (const r of Object.values(map)) counts[entryKind(r)]++;
  return {
    counts,
    withoutVisa: counts.free + counts.eta,
    withVisaEasy: counts.voa + counts.evisa,
  };
}

/** The order the list names eTA groups in; anything else goes to "eTA · other". */
export const ETA_GROUP_ORDER: readonly string[] = ["UK ETA", "ESTA", "Canada eTA", "Australia ETA"];
const ETA_GROUP_WORD: Readonly<Record<string, string>> = { ESTA: "US ESTA" };

export interface EntryGroup {
  /** Stable key: "free:90", "free:none", "eta:UK ETA", "eta:other", "voa", ... */
  key: string;
  kind: EntryKind;
  /** "Visa-free · 90 days", "eTA · UK ETA", "Visa on arrival". The count is added by the UI. */
  head: string;
  /** The named scheme for an eTA group, so the UI can add its official link. */
  eta?: string;
  /** Destination codes in the matrix's order; the UI sorts them by country name. */
  codes: string[];
}

/**
 * The list's groups in order: visa-free by days, longest first, then "stay length not
 * listed"; eTA by named scheme, then other; then visa on arrival, eVisa, visa required, no
 * admission, no data, and Home last. Empty groups are left out.
 */
export function groupEntries(map: Readonly<Record<string, EntryResult>>): EntryGroup[] {
  const free = new Map<number | null, string[]>();
  const eta = new Map<string, string[]>();
  const plain: Record<"voa" | "evisa" | "required" | "none" | "nodata" | "home", string[]> = {
    voa: [],
    evisa: [],
    required: [],
    none: [],
    nodata: [],
    home: [],
  };
  for (const [code, r] of Object.entries(map)) {
    const kind = entryKind(r);
    if (kind === "free") {
      const list = free.get(r.days) ?? [];
      list.push(code);
      free.set(r.days, list);
    } else if (kind === "eta") {
      const name = r.eta && ETA_GROUP_ORDER.includes(r.eta.name) ? r.eta.name : "other";
      const list = eta.get(name) ?? [];
      list.push(code);
      eta.set(name, list);
    } else {
      plain[kind].push(code);
    }
  }
  const out: EntryGroup[] = [];
  const days = [...free.keys()].filter((d): d is number => d !== null).sort((a, b) => b - a);
  for (const d of days) {
    out.push({
      key: `free:${d}`,
      kind: "free",
      head: `Visa-free · ${d} days`,
      codes: free.get(d) as string[],
    });
  }
  const unlisted = free.get(null);
  if (unlisted) {
    out.push({
      key: "free:none",
      kind: "free",
      head: "Visa-free · stay length not listed",
      codes: unlisted,
    });
  }
  for (const name of [...ETA_GROUP_ORDER, "other"]) {
    const codes = eta.get(name);
    if (!codes) continue;
    out.push({
      key: `eta:${name}`,
      kind: "eta",
      head: `eTA · ${name === "other" ? "other" : (ETA_GROUP_WORD[name] ?? name)}`,
      ...(name === "other" ? {} : { eta: name }),
      codes,
    });
  }
  for (const kind of ["voa", "evisa", "required", "none", "nodata", "home"] as const) {
    if (plain[kind].length) {
      out.push({ key: kind, kind, head: KIND_WORD[kind], codes: plain[kind] });
    }
  }
  return out;
}

/** "17 Feb 2026" from "2026-02-17"; null when it is not a date. */
function shortDate(iso: string): { date: Date; text: string } | null {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  const text = date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  return { date, text };
}

/**
 * The source line of a country whose entry comes from a hand-kept correction:
 * "Updated 13 Nov 2026 · until 31 Dec 2026"; no "until" part when it is open-ended.
 */
export function overrideSourceLine(o: { checked: string; until: string | null }): string {
  const checked = shortDate(o.checked)?.text ?? o.checked;
  const until = o.until === null ? null : (shortDate(o.until)?.text ?? o.until);
  return until ? `Updated ${checked} · until ${until}` : `Updated ${checked}`;
}

/** "17 Feb 2026" from "2026-02-17"; null when it is not a date. */
export function dataDateText(iso: string): string | null {
  return shortDate(iso)?.text ?? null;
}

/** "visafreely.com data, 11 Nov 2026", plus " · may be out of date" past a year. */
export function dataSourceLine(dataDate: string, now: Date = new Date()): string {
  const parsed = shortDate(dataDate);
  if (!parsed) return "visafreely.com data";
  const { date, text } = parsed;
  const old = now.getTime() - date.getTime() > 365 * 86_400_000;
  return `visafreely.com data, ${text}${old ? " · may be out of date" : ""}`;
}

/**
 * The passports the matrix can answer for: uppercase, de-duplicated, known to the matrix, at most
 * MAX_PASSPORTS. `entryFor` / `entryMap` throw on anything else, so screens filter with this first.
 */
export function usablePassports(passports: readonly string[], matrix: VisaMatrix): string[] {
  const out: string[] = [];
  for (const raw of passports) {
    const code = raw.toUpperCase();
    if (Object.hasOwn(matrix.rows, code) && !out.includes(code)) out.push(code);
  }
  return out.slice(0, MAX_PASSPORTS);
}

/**
 * "via DE" for every destination: the passport that wins, only where the passports disagree,
 * otherwise null. `best` is `entryMap(passports, ...)`. With one passport all null.
 */
export function viaMap(
  passports: readonly string[],
  matrix: VisaMatrix,
  best: Readonly<Record<string, EntryResult>>,
  etaTable: EtaTable = ETA_TABLE,
  today: string = deviceToday(),
): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  const codes = usablePassports(passports, matrix);
  const each = codes.length > 1 ? codes.map((p) => entryMap([p], matrix, etaTable, today)) : [];
  for (const [dest, r] of Object.entries(best)) {
    out[dest] =
      each.length > 1
        ? viaPassport(
            r,
            each.map((m) => m[dest] as EntryResult),
          )
        : null;
  }
  return out;
}
