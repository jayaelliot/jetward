import { entryMap, summarize, usablePassports, type VisaMatrix } from "@jetward/core";
import { countryName } from "../../ref/country-names.ts";
import { plural } from "../passport/format.ts";

/**
 * The "Where can I go" row for the Passport tab: the target and the sub line. The
 * Passport tab's Booklet draws it (prop `where`); this module only decides the words.
 */
export interface WhereRow {
  href: "/passport/where";
  title: "Where can I go";
  sub: string;
  spoken: string;
}

export type WhereData =
  | { status: "loading"; matrix?: null }
  | { status: "error"; matrix?: null }
  | { status: "absent"; matrix?: null }
  | { status: "ready"; matrix: VisaMatrix };

export function whereRow(passports: readonly string[], data: WhereData): WhereRow {
  const row = (sub: string, spoken = sub): WhereRow => ({
    href: "/passport/where",
    title: "Where can I go",
    sub,
    spoken,
  });
  const mine = data.status === "ready" ? usablePassports(passports, data.matrix) : [...passports];
  if (data.status === "absent") return row("Entry rules aren't installed on this server");
  if (mine.length === 0) return row("Add your passport to see where it takes you");
  if (data.status === "error") return row("Entry table not on this device yet");
  if (data.status === "loading") return row(plural(mine.length, "passport", "passports", String));
  const n = summarize(entryMap(mine, data.matrix)).withoutVisa;
  const who =
    mine.length === 1
      ? `${countryName(mine[0] as string)} passport`
      : plural(mine.length, "passport", "passports", String);
  return row(
    `${who} · ${n} without a visa`,
    `${who}, ${n} ${n === 1 ? "country" : "countries"} without a visa`,
  );
}
