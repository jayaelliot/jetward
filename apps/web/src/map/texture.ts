/*
 * Texture for the vector Map style (not Satellite, not the offline outline): faint landcover patches
 * from the OpenFreeMap tiles we already load, and a soft hillshade from elevation tiles. Both are
 * drawn in the map's own tokens (sea / line), so one set of layers serves both themes; the theme
 * only changes which colours they use. Kept apart from `recolourBasemap` so the Satellite style,
 * which calls it, never inherits any of this. Pure (no MapLibre import), like basemap-style.ts.
 */
import type { MapPalette, StyleLayerLike, StyleLike } from "./basemap-style.ts";

/** Terrarium-encoded elevation tiles (AWS Open Data "Terrain Tiles"). */
export const DEM_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";
/** The tiles carry real detail to z15; the relief is only ever a soft backdrop, so stop earlier. */
export const DEM_MAXZOOM = 9;
/** The credit the elevation tiles ask for (MapCredit shows it on the online Map style). */
export const DEM_ATTRIBUTION = "Terrain: Mapzen / AWS Open Data (SRTM, GMTED, NED, ETOPO1)";

/** How far the view can tip (degrees from straight down) and how much the 3D terrain stretches. */
export const TILT_MAX_PITCH = 60;
export const TERRAIN_EXAGGERATION = 1.6;

export const TEXTURE = {
  demSource: "lf-dem",
  landcover: "lf-landcover",
  hillshade: "lf-hillshade",
} as const;

/** The Positron source our landcover layer reads (its `landcover` source-layer). */
const VECTOR_SOURCE = "openmaptiles";

/** Whether a palette is the dark theme's: its land is darker than its sea is not true in light. */
export function isDarkPalette(p: Pick<MapPalette, "land">): boolean {
  const n = Number.parseInt(p.land.slice(1, 7), 16);
  if (Number.isNaN(n)) return false;
  const lum = 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
  return lum < 128;
}

/**
 * Patch strength per OpenMapTiles landcover class: how much of the shade colour lands on the land.
 * Woods and rock read darkest, grass and farmland barely there; ice is left alone on the light map
 * (it is already as pale as the land) and picks up the line colour on the dark one.
 */
const STRENGTH: Record<string, number> = {
  wood: 0.5,
  rock: 0.45,
  wetland: 0.35,
  grass: 0.16,
  farmland: 0.1,
  sand: 0.18,
  ice: 0.55,
};

const strengthExpr = (): unknown[] => [
  "match",
  ["get", "class"],
  ...Object.entries(STRENGTH).flat(),
  0,
];

/** Colour of a landcover patch: sea tone (always a touch off the land, either theme); ice on dark lifts. */
const landcoverColour = (p: MapPalette): unknown => [
  "match",
  ["get", "class"],
  "ice",
  isDarkPalette(p) ? p.line : p.land,
  "sand",
  p.line,
  p.sea,
];

/** The hillshade's colours and strength for a palette. */
export function hillshadePaint(p: MapPalette): Record<string, unknown> {
  const dark = isDarkPalette(p);
  return {
    "hillshade-shadow-color": dark ? "#000000" : p.label,
    "hillshade-highlight-color": dark ? p.line : p.halo,
    "hillshade-accent-color": dark ? "#000000" : p.label,
    "hillshade-exaggeration": dark ? 0.5 : 0.32,
    "hillshade-illumination-anchor": "map",
    "hillshade-illumination-direction": 335,
  };
}

export function textureSources(): Record<string, unknown> {
  return {
    [TEXTURE.demSource]: {
      type: "raster-dem",
      tiles: [DEM_URL],
      tileSize: 256,
      maxzoom: DEM_MAXZOOM,
      encoding: "terrarium",
      attribution: DEM_ATTRIBUTION,
    },
  };
}

/** Our two texture layers, bottom first: landcover patches, then relief over them. */
export function textureLayers(p: MapPalette): StyleLayerLike[] {
  return [
    {
      id: TEXTURE.landcover,
      type: "fill",
      source: VECTOR_SOURCE,
      "source-layer": "landcover",
      layout: { visibility: "visible" },
      paint: {
        "fill-color": landcoverColour(p),
        "fill-opacity": strengthExpr(),
        "fill-antialias": false,
      },
    },
    {
      id: TEXTURE.hillshade,
      type: "hillshade",
      source: TEXTURE.demSource,
      layout: { visibility: "visible" },
      paint: hillshadePaint(p),
    },
  ];
}

/** Theme change: [layer, paint property, value] for `setPaintProperty`. */
export function texturePaintOps(p: MapPalette): [string, string, unknown][] {
  return [
    [TEXTURE.landcover, "fill-color", landcoverColour(p)],
    ...Object.entries(hillshadePaint(p)).map(([prop, value]): [string, string, unknown] => [
      TEXTURE.hillshade,
      prop,
      value,
    ]),
  ];
}

/**
 * Put the texture into a recoloured vector style: over the background, under every other layer
 * (so the sea, borders and labels draw on top, and the sea hides the hillshade over the ocean floor).
 * Returns a new object; a style with no `openmaptiles` vector source gets the relief only.
 */
export function withTexture<T extends StyleLike>(style: T, p: MapPalette): T {
  const hasVector = Object.hasOwn(style.sources, VECTOR_SOURCE);
  const mine = textureLayers(p).filter((l) => hasVector || l.type !== "fill");
  const bg = style.layers.findIndex((l) => l.type === "background");
  const layers = [...style.layers];
  layers.splice(bg + 1, 0, ...mine);
  return { ...style, sources: { ...style.sources, ...textureSources() }, layers } as T;
}
