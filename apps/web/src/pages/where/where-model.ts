import {
  type EntryKind,
  type EntryResult,
  entryKind,
  entryMap,
  summarize,
  type VisaMatrix,
  viaMap,
} from "@jetward/core";
import { type Chip, chipsFor, kindsOf } from "./entry-map.ts";

/** Everything the Where page and its full-screen map derive from the passports and the table. */
export interface WhereModel {
  map: Record<string, EntryResult>;
  via: ReturnType<typeof viaMap>;
  kinds: Record<string, EntryKind>;
  summary: ReturnType<typeof summarize>;
  chips: Chip[];
}

/** Computed on the device, offline, from the bundled entry table. */
export function whereModel(passports: string[], matrix: VisaMatrix): WhereModel {
  const map = entryMap(passports, matrix);
  const summary = summarize(map);
  return {
    map,
    via: viaMap(passports, matrix, map),
    kinds: kindsOf(map, entryKind),
    summary,
    chips: chipsFor(summary.counts, matrix.countries.length),
  };
}
