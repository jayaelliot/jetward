import {
  type EntryKind,
  type EntryResult,
  entriesByPassport,
  entryFor,
  entryKind,
  entryLine,
  hideEntryLine,
  usablePassports,
  type VisaMatrix,
  viaPassport,
} from "@jetward/core";

/**
 * The Entry line on the flight page: whether to show it and what it says.
 * Pure, so each show-condition is tested; EntryRow.tsx only draws.
 */
export interface EntryRowInput {
  role: "traveller" | "follower";
  status: string;
  /** The pass's step (0..4, 3 and up = landed), or null when it has none. */
  step: number | null;
  originCountry: string | null;
  destCountry: string | null;
  destIata: string;
  passports: readonly string[];
  matrix: VisaMatrix | null;
}

export interface EntryRowModel {
  /** ISO2 of the arrival country (what the sheet opens on). */
  country: string;
  kind: EntryKind;
  result: EntryResult;
  /** "Visa-free, 90 days", plus " · via DE" when the passports differ. */
  value: string;
  spoken: string;
  mine: string[];
}

export function entryRowModel(i: EntryRowInput): EntryRowModel | null {
  if (i.role !== "traveller") return null; // 1
  if (!i.matrix) return null; // loading or failed: no line, no jump
  const mine = usablePassports(i.passports, i.matrix);
  if (mine.length === 0) return null; // 2
  if (i.status === "cancelled" || i.status === "diverted") return null; // 3
  if (i.step !== null && i.step >= 3) return null; // 3, landed
  if (!i.destCountry || !i.originCountry) return null; // 4
  if (hideEntryLine(i.originCountry, i.destCountry)) return null; // 5, 6
  const country = i.destCountry.toUpperCase();
  const result = entryFor(mine, country, i.matrix);
  const kind = entryKind(result);
  if (kind === "home" || kind === "nodata") return null; // 7
  const line = entryLine(result) as string;
  const all = entriesByPassport(mine, country, i.matrix).map((e) => e.result);
  const via = viaPassport(result, all);
  return {
    country,
    kind,
    result,
    value: via ? `${line} · via ${via}` : line,
    spoken: `Entry: ${via ? `${line}, via ${via}` : line}. Show details.`,
    mine,
  };
}
