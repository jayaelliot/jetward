import {
  ENTRY_KINDS,
  type EntryKind,
  type EntryResult,
  KIND_WORD,
  type KindCounts,
} from "@jetward/core";
import { type Tier, tierOf } from "../../map/visa-layers.ts";
import { MAX_LAT, mercY, TAU, type View } from "../passport/route-map.ts";
import type { CountryPath } from "./countries.ts";

/*
 * The Where-can-I-go still map: pure geometry, the draw list and the chip logic.
 * The projection is the Passport map's (route-map.ts, read-only): Mercator centred on 10°E, the
 * whole world across the width, cropped from MAX_LAT north to 60°S. EntryMap.tsx only draws; the
 * full-screen map is the stage's (VisaMap.tsx).
 */
const CENTER_LON = 10;
/** The southern edge of the crop (nothing below it is drawn; Antarctica is left out). */
const SOUTH_LAT = -60;

/** Height ÷ width: the world from MAX_LAT to SOUTH_LAT, about 0.633. */
export const MAP_ASPECT = (mercY(MAX_LAT) + mercY(-SOUTH_LAT)) / TAU;

export interface EntryMapView {
  w: number;
  h: number;
  view: View;
}

/** The fixed view for a map w px wide: scale w / 2π, centre 10°E, the crop above. */
export function entryView(w: number): EntryMapView {
  const s = w / TAU;
  const view: View = { s, tx: w / 2, ty: s * mercY(MAX_LAT), centerLon: CENTER_LON };
  return { w, h: Math.round(w * MAP_ASPECT), view };
}

/** The chip / filter values: everything, or one kind. */
export type EntryFilter = "all" | EntryKind;

/** What a country is drawn as on the still map: its tier, or plain land when it has none. */
export type StillFill = Tier | "land";

export interface DrawnCountry {
  id: string;
  d: string;
  fill: StillFill;
  /** A home country: it also gets the outline. */
  home: boolean;
}

/**
 * The draw list of the still map, largest first (the shapes already come sorted), always with
 * every country in its tier colour: no filter, no patterns. A shape the matrix has no row
 * for (a territory: GL, EH, NC ...) draws as land.
 */
export function drawCountries(
  shapes: readonly CountryPath[],
  kinds: Readonly<Record<string, EntryKind>>,
): DrawnCountry[] {
  return shapes.map((p) => {
    const kind: EntryKind = kinds[p.id] ?? "nodata";
    return { id: p.id, d: p.d, fill: tierOf(kind) ?? "land", home: kind === "home" };
  });
}

/** Kind per destination from `entryMap` output. */
export function kindsOf(
  map: Readonly<Record<string, EntryResult>>,
  kindOf: (r: EntryResult) => EntryKind,
): Record<string, EntryKind> {
  return Object.fromEntries(Object.entries(map).map(([code, r]) => [code, kindOf(r)]));
}

export interface Chip {
  filter: EntryFilter;
  /** The category word. */
  word: string;
  count: number;
  /** The swatch modifier; null for All. */
  kind: EntryKind | null;
}

/** The legend chips: All, then the kinds in rank order. A kind nobody has is left out. */
export function chipsFor(counts: Readonly<KindCounts>, total: number): Chip[] {
  const chips: Chip[] = [{ filter: "all", word: "All", count: total, kind: null }];
  for (const kind of ENTRY_KINDS) {
    if (counts[kind] > 0) {
      chips.push({ filter: kind, word: KIND_WORD[kind], count: counts[kind], kind });
    }
  }
  return chips;
}

/** The filter to show: the chosen one, or All when its chip has gone (the passports changed). */
export function activeFilter(chips: readonly Chip[], filter: EntryFilter): EntryFilter {
  return chips.some((c) => c.filter === filter) ? filter : "all";
}

/** Tapping the pressed chip goes back to All. */
export function nextFilter(current: EntryFilter, tapped: EntryFilter): EntryFilter {
  return current === tapped ? "all" : tapped;
}

/** "Visa-free, 92 countries" for the chip's accessible name. */
export function chipLabel(chip: Chip): string {
  return `${chip.word}, ${chip.count} ${chip.count === 1 ? "country" : "countries"}`;
}

/** Destinations of a filter, in the order given. */
export function codesFor(
  kinds: Readonly<Record<string, EntryKind>>,
  filter: EntryFilter,
): string[] {
  return Object.keys(kinds).filter((c) => filter === "all" || kinds[c] === filter);
}
