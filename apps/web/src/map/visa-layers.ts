import type { EntryKind } from "@jetward/core";
import { VISA_DOTS } from "../ref/visa-dots.ts";
import type { StyleLayerLike } from "./basemap-style.ts";
import { MAX_ZOOM } from "./camera.ts";
import { TEXTURE } from "./texture.ts";

/*
 * Where can I go on the shared map: the countries as one fill layer coloured by
 * a `match` on the country id, four tiers in colour only, a home outline, a dot for each country
 * too small for the 110 m file, and a ring on the selected one. Everything here is pure
 * (test/visa-layers.test.ts); stage-engine.ts adds the sources and layers once and then only
 * repaints them: a chip, a tap or a theme change never creates a source or sets data.
 */

/** The four map tiers. Chips and lists keep all the entry kinds. */
export type Tier = "free" | "easy" | "req" | "none";

/** Free to go = home, visa-free, eTA; easy = visa on arrival, eVisa. A country with no data has no tier. */
export function tierOf(kind: EntryKind): Tier | null {
  switch (kind) {
    case "home":
    case "free":
    case "eta":
      return "free";
    case "voa":
    case "evisa":
      return "easy";
    case "required":
      return "req";
    case "none":
      return "none";
    default:
      return null;
  }
}

/** The chip / filter values: everything, or one kind (same type as the Where page's). */
export type VisaFilter = "all" | EntryKind;

/** Map colours of the visa mode, from the `--entry-*` and `--map-*` tokens (palette.ts). */
export interface VisaPalette {
  sea: string;
  /** Plain map land: what is not in the filter, and countries with no data. */
  land: string;
  halo: string;
  accent: string;
  free: string;
  /** The outline of the home countries. */
  home: string;
  easy: string;
  req: string;
  none: string;
  /** Required and none, when their own chip is on. */
  reqFocus: string;
  noneFocus: string;
}

/** What the page tells the stage: the kind of every country, the chip, and so the home outline. */
export interface VisaScene {
  kinds: Readonly<Record<string, EntryKind>>;
  filter: VisaFilter;
}

/**
 * The colour a country draws in. Everything outside the chip is plain land; inside it the tier
 * colour, except required and none, which use their (stronger) focus colour. Home is the free
 * colour (its outline is a layer of its own). No data = land.
 */
export function kindColour(kind: EntryKind, filter: VisaFilter, p: VisaPalette): string {
  const tier = tierOf(kind);
  if (!tier) return p.land;
  if (filter === "all") return p[tier];
  if (filter !== kind) return p.land;
  if (tier === "req") return p.reqFocus;
  if (tier === "none") return p.noneFocus;
  return p[tier];
}

/**
 * The paint expression for a layer whose features have the country id in `id`: a `match` with one
 * branch per colour. A colour with no countries has no branch (MapLibre rejects a `match` with an
 * empty label list), and when nothing is coloured at all the plain land colour is returned, since
 * a `match` with no branches is rejected too.
 */
export function colourMatch(
  kinds: Readonly<Record<string, EntryKind>>,
  filter: VisaFilter,
  p: VisaPalette,
): unknown {
  const byColour = new Map<string, string[]>();
  for (const id of Object.keys(kinds).sort()) {
    const kind = kinds[id];
    if (!kind) continue;
    const colour = kindColour(kind, filter, p);
    if (colour === p.land) continue;
    const ids = byColour.get(colour);
    if (ids) ids.push(id);
    else byColour.set(colour, [id]);
  }
  if (byColour.size === 0) return p.land;
  const branches: unknown[] = [];
  for (const [colour, ids] of byColour) branches.push(ids, colour);
  return ["match", ["get", "id"], ...branches, p.land];
}

/** Ids of the home countries, for the outline. */
export function homeIds(kinds: Readonly<Record<string, EntryKind>>): string[] {
  return Object.keys(kinds)
    .filter((id) => kinds[id] === "home")
    .sort();
}

/** The home outline shows only with every country in colour (a chip hides it). */
export const homeOutlineVisible = (filter: VisaFilter) => filter === "all";

/* ---- Sources and layers ---------------------------------------------------------------------- */

export const VISA = {
  source: "lf-visa",
  dotSource: "lf-visa-dots",
  fill: "lf-visa-fill",
  border: "lf-visa-border",
  home: "lf-visa-home",
  halo: "lf-visa-sel-halo",
  ring: "lf-visa-sel-ring",
  dots: "lf-visa-dot",
} as const;

/** Every layer of the mode, in drawing order (bottom first). */
export const VISA_LAYER_IDS: readonly string[] = [
  VISA.fill,
  VISA.border,
  VISA.home,
  VISA.halo,
  VISA.ring,
  VISA.dots,
];

/** Radius of the tiny-country dots at zoom 0 and zoom 5, in px. */
export const DOT_RADIUS: readonly [number, number] = [2.5, 5];
/** A tap this close (px) to a dot picks it. */
export const DOT_TAP_PX = 14;

const SEL = ["boolean", ["feature-state", "sel"], false];

/** The two sources: the bundled countries (id promoted, for feature-state) and the dots. */
export function visaSources(countriesUrl: string) {
  return {
    countries: { type: "geojson", data: countriesUrl, promoteId: "id" },
    dots: {
      type: "geojson",
      promoteId: "id",
      data: {
        type: "FeatureCollection",
        features: VISA_DOTS.map((d) => ({
          type: "Feature",
          properties: { id: d.id },
          geometry: { type: "Point", coordinates: [d.lon, d.lat] },
        })),
      },
    },
  } as const;
}

/** Layer specs, hidden. The colours that depend on the scene start as plain land (`visaPaintOps` sets them). */
export function visaLayerSpecs(p: VisaPalette): Record<string, unknown>[] {
  const hidden = { visibility: "none" } as const;
  return [
    {
      id: VISA.fill,
      type: "fill",
      source: VISA.source,
      layout: hidden,
      paint: { "fill-color": p.land, "fill-antialias": true },
    },
    {
      id: VISA.border,
      type: "line",
      source: VISA.source,
      layout: { ...hidden, "line-join": "round" },
      paint: {
        "line-color": p.sea,
        "line-width": ["interpolate", ["linear"], ["zoom"], 0, 0.6, 5, 1.2],
      },
    },
    {
      id: VISA.home,
      type: "line",
      source: VISA.source,
      layout: { ...hidden, "line-join": "round" },
      filter: ["in", ["get", "id"], ["literal", []]],
      paint: {
        "line-color": p.home,
        "line-width": ["interpolate", ["linear"], ["zoom"], 0, 1.5, 5, 2.5],
      },
    },
    {
      id: VISA.halo,
      type: "line",
      source: VISA.source,
      layout: { ...hidden, "line-join": "round" },
      paint: {
        "line-color": p.halo,
        "line-width": 5,
        "line-opacity": ["case", SEL, 1, 0],
      },
    },
    {
      id: VISA.ring,
      type: "line",
      source: VISA.source,
      layout: { ...hidden, "line-join": "round" },
      paint: {
        "line-color": p.accent,
        "line-width": 2.5,
        "line-opacity": ["case", SEL, 1, 0],
      },
    },
    {
      id: VISA.dots,
      type: "circle",
      source: VISA.dotSource,
      layout: hidden,
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 0, DOT_RADIUS[0], 5, DOT_RADIUS[1]],
        "circle-color": p.land,
        "circle-stroke-color": ["case", SEL, p.accent, p.sea],
        "circle-stroke-width": ["case", SEL, 2, 1],
      },
    },
  ];
}

/** [layer, paint property, value] for `setPaintProperty`: a new scene, or a theme change. */
export function visaPaintOps(p: VisaPalette, scene: VisaScene): [string, string, unknown][] {
  const colours = colourMatch(scene.kinds, scene.filter, p);
  return [
    [VISA.fill, "fill-color", colours],
    [VISA.border, "line-color", p.sea],
    [VISA.home, "line-color", p.home],
    [VISA.halo, "line-color", p.halo],
    [VISA.ring, "line-color", p.accent],
    [VISA.dots, "circle-color", colours],
    [VISA.dots, "circle-stroke-color", ["case", SEL, p.accent, p.sea]],
  ];
}

/** The home outline's filter: the home ids (set when the scene changes, never as data). */
export function homeFilter(scene: VisaScene): unknown {
  return ["in", ["get", "id"], ["literal", homeIds(scene.kinds)]];
}

/** Which layers show: all in the visa mode, none otherwise; the home outline also needs `all`. */
export function visaVisibility(
  inVisa: boolean,
  filter: VisaFilter,
): Record<string, "visible" | "none"> {
  const out: Record<string, "visible" | "none"> = {};
  for (const id of VISA_LAYER_IDS) out[id] = inVisa ? "visible" : "none";
  if (inVisa && !homeOutlineVisible(filter)) out[VISA.home] = "none";
  return out;
}

/* ---- The basemap under the mode -------------------------------------------------------------- */

export type VisaBasemapOp =
  | { id: string; layout: "visibility"; value: "none" | "visible" }
  | { id: string; paint: "background-color"; value: string };

/**
 * What to set on the basemap so only the sea shows under the countries (`on`), or to give it
 * back. The OpenFreeMap land, water and road detail, the outline map's land and its graticule all
 * hide (hidden layers cost no tile loads either), and the background becomes the sea colour. Like
 * `quietOps`: `hidden` is what an earlier call hid and is the only thing restored, so a layer the
 * style keeps hidden stays hidden, and our own layers (`lf-`) are never touched. Safe to repeat.
 * On the way back the background returns to the land colour, except the outline map's `ocean`,
 * which is the sea.
 */
export function visaBasemapOps(
  layers: readonly Pick<StyleLayerLike, "id" | "type" | "layout">[],
  on: boolean,
  hidden: readonly string[],
  p: Pick<VisaPalette, "sea" | "land">,
): { ops: VisaBasemapOp[]; hidden: string[] } {
  const ops: VisaBasemapOp[] = [];
  // The texture layers (landcover, hillshade) are ours but belong to the basemap: the visa map is
  // colours only, so they hide with it.
  const texture: readonly string[] = [TEXTURE.landcover, TEXTURE.hillshade];
  const mine = (l: { id: string }) => !l.id.startsWith("lf-") || texture.includes(l.id);
  for (const l of layers) {
    if (mine(l) && l.type === "background") {
      ops.push({
        id: l.id,
        paint: "background-color",
        value: on || l.id === "ocean" ? p.sea : p.land,
      });
    }
  }
  if (!on) {
    for (const id of hidden) ops.push({ id, layout: "visibility", value: "visible" });
    return { ops, hidden: [] };
  }
  const next = [...hidden];
  for (const l of layers) {
    if (!mine(l) || l.type === "background" || l.layout?.visibility === "none") continue;
    ops.push({ id: l.id, layout: "visibility", value: "none" });
    next.push(l.id);
  }
  return { ops, hidden: next };
}

/* ---- Camera ---------------------------------------------------------------------------------- */

/** The map zooms no further: Natural Earth 110 m gets coarse beyond it. */
export const VISA_MAX_ZOOM = MAX_ZOOM.visa;
/** Where the map opens: around 20 E / 22 N, so Africa, Europe and Asia fill a phone. */
export const VISA_CENTER: readonly [number, number] = [20, 22];
/**
 * Zoom slack below "the world fills the screen's height": a phone then shows a little sea over
 * the poles instead of pinning the centre at the equator.
 */
const VISA_SLACK = 0.1;

/**
 * The lowest zoom: the world is never narrower than the map, and (less the slack) never much
 * shorter. It is also the zoom the map opens at. 512 px per tile at zoom 0.
 */
export function visaMinZoom(width: number, height: number): number {
  if (!(width > 0) || !(height > 0)) return 0;
  return Math.max(Math.log2(width / 512), Math.log2(height / 512) - VISA_SLACK);
}

export function clampVisaZoom(zoom: number, width: number, height: number): number {
  return Math.min(VISA_MAX_ZOOM, Math.max(visaMinZoom(width, height), zoom));
}

/** The centre may go as far as either pole, no further; longitude wraps by itself (world copies). */
export function clampVisaLat(lat: number): number {
  return Math.max(-85, Math.min(85, lat));
}

/** The map's constraint for the mode: zoom within the limits, centre between the poles. */
export function visaConstrain(
  center: { lng: number; lat: number },
  zoom: number,
  width: number,
  height: number,
): { lng: number; lat: number; zoom: number } {
  return {
    lng: center.lng,
    lat: clampVisaLat(center.lat),
    zoom: clampVisaZoom(zoom, width, height),
  };
}

/* ---- Taps ------------------------------------------------------------------------------------ */

export interface DotHit {
  id: string;
  /** Pixel distance from the tap to the dot's centre. */
  dist: number;
}

/**
 * A tap picks the nearest dot within reach (they are small, so they win over the country under
 * them), else the first country fill hit; null on the sea.
 */
export function pickVisaTap(dots: readonly DotHit[], fills: readonly string[]): string | null {
  let best: DotHit | null = null;
  for (const d of dots) {
    if (d.dist <= DOT_TAP_PX && (!best || d.dist < best.dist)) best = d;
  }
  return best?.id ?? fills[0] ?? null;
}
