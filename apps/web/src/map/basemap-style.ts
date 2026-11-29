/*
 * The base map: OpenFreeMap Positron, rewritten before `new Map()` so one
 * style serves both themes. It drops `glyphs` and `sprite` (labels are drawn locally in the system
 * font), recolours the few layers we keep from our map tokens and hides everything else,
 * including any layer we don't recognise, so an upstream rename can only remove detail, never add
 * colour. It also adds the Antarctica mask. Pure (no MapLibre import at runtime), so test/basemap-style.test.ts can run it on a fixture.
 */

/** Map colours, resolved to plain `#rrggbb` / `rgba()` strings (map/palette.ts reads the tokens). */
export interface MapPalette {
  sea: string;
  land: string;
  line: string;
  grid: string;
  label: string;
  labelStrong: string;
  halo: string;
  route: string;
  routeTodo: string;
  aptFill: string;
  aptRing: string;
}

/**
 * Local label fonts. MapLibre GL JS (5.11+) draws text itself when a style has no `glyphs`, reading
 * each `text-font` stack like a CSS font list and taking the weight from a keyword in its first name
 * ("Semibold" → 600). It leaves the names unquoted, and a list that starts "system-ui Semibold" is
 * not valid CSS (a generic keyword can't begin a family name), so the canvas would ignore it. The
 * first name is therefore a real-looking family that carries the weight, and `system-ui` (SF Pro on
 * Apple devices) is what actually draws.
 */
export const MAP_FONT = {
  regular: ["SF Pro Text Regular", "system-ui"],
  semibold: ["SF Pro Text Semibold", "system-ui"],
} as const;

/** What the online style's credit says; MapCredit shows it. */
export const ONLINE_ATTRIBUTION = "© OpenFreeMap © OpenMapTiles © OpenStreetMap";

/** A loose view of a style layer: enough to rewrite one without the full style-spec types. */
export interface StyleLayerLike {
  id: string;
  type: string;
  source?: string;
  "source-layer"?: string;
  minzoom?: number;
  maxzoom?: number;
  filter?: unknown;
  layout?: Record<string, unknown>;
  paint?: Record<string, unknown>;
}

export interface StyleLike {
  version: number;
  sources: Record<string, unknown>;
  layers: StyleLayerLike[];
  glyphs?: string;
  sprite?: unknown;
  [key: string]: unknown;
}

interface Treatment {
  /** Our paint: colours always, widths only where the spec sets them. Merged over Positron's
   * paint once its colour, pattern and opacity keys are dropped, so its widths stay. */
  paint: (p: MapPalette) => Record<string, unknown>;
  /** Layout keys merged over Positron's (fonts for labels). */
  layout?: Record<string, unknown>;
  /** Raise the layer's minzoom to at least this. */
  minzoom?: number;
  /** Set the layer's minzoom to exactly this, even lower than Positron's (the tiles must carry the data). */
  minzoomExact?: number;
}

interface Rule {
  match: (id: string) => boolean;
  /** The layer must also read this source-layer, so a renamed layer can't slip through. */
  sourceLayer: string;
  type: string;
  treatment: Treatment;
}

const exact =
  (...ids: string[]) =>
  (id: string) =>
    ids.includes(id);

/** One name per place, in English where OpenStreetMap has it (Positron prints two scripts). */
export const LABEL_NAME = ["coalesce", ["get", "name:en"], ["get", "name:latin"], ["get", "name"]];

const labelPaint = (p: MapPalette) => ({
  "text-color": p.label,
  "text-halo-color": p.halo,
  "text-halo-width": 1.2,
});

const RULES: Rule[] = [
  {
    match: exact("water"),
    sourceLayer: "water",
    type: "fill",
    treatment: { paint: (p) => ({ "fill-color": p.sea, "fill-antialias": false }) },
  },
  {
    match: exact("waterway"),
    sourceLayer: "waterway",
    type: "line",
    treatment: { paint: (p) => ({ "line-color": p.sea }), minzoom: 6 },
  },
  {
    match: exact("highway_major_inner", "highway_motorway_inner", "highway_motorway_bridge_inner"),
    sourceLayer: "transportation",
    type: "line",
    treatment: { paint: (p) => ({ "line-color": p.line }), minzoom: 7 },
  },
  {
    match: exact("aeroway-taxiway"),
    sourceLayer: "aeroway",
    type: "line",
    treatment: { paint: (p) => ({ "line-color": p.line }), minzoom: 10 },
  },
  {
    // Positron starts runways at z11; the OpenFreeMap tiles carry `aeroway` from z10 (TileJSON
    // checked 2026-11-14), and runway numbers draw from z10.5, so the lines start at z10.
    match: exact("aeroway-runway"),
    sourceLayer: "aeroway",
    type: "line",
    treatment: { paint: (p) => ({ "line-color": p.line }), minzoomExact: 10 },
  },
  {
    match: exact("aeroway-area"),
    sourceLayer: "aeroway",
    type: "fill",
    treatment: { paint: (p) => ({ "fill-color": p.line }), minzoom: 10 },
  },
  {
    match: exact("boundary_2"),
    sourceLayer: "boundary",
    type: "line",
    treatment: {
      paint: (p) => ({
        "line-color": p.line,
        "line-width": ["interpolate", ["linear"], ["zoom"], 2, 0.6, 6, 1.2],
      }),
    },
  },
  {
    match: exact("boundary_disputed"),
    sourceLayer: "boundary",
    type: "line",
    treatment: {
      paint: (p) => ({
        "line-color": p.line,
        "line-width": ["interpolate", ["linear"], ["zoom"], 2, 0.6, 6, 1.2],
        "line-dasharray": [2, 2],
      }),
    },
  },
  {
    match: (id) => /^label_country_[123]$/.test(id),
    sourceLayer: "place",
    type: "symbol",
    treatment: {
      paint: labelPaint,
      layout: { "text-font": [...MAP_FONT.semibold], "text-field": LABEL_NAME },
    },
  },
  {
    match: exact("label_city_capital", "label_city"),
    sourceLayer: "place",
    type: "symbol",
    treatment: {
      paint: labelPaint,
      layout: { "text-font": [...MAP_FONT.regular], "text-field": LABEL_NAME },
      minzoom: 3,
    },
  },
];

function treatmentFor(layer: StyleLayerLike): Treatment | "background" | null {
  if (layer.type === "background") return layer.id === "background" ? "background" : null;
  const rule = RULES.find(
    (r) => r.match(layer.id) && r.type === layer.type && r.sourceLayer === layer["source-layer"],
  );
  return rule?.treatment ?? null;
}

/** Positron paint keys we never keep: anything that sets colour, a pattern or an opacity. */
const DROP_PAINT = /(color|pattern|opacity|antialias)$/;

function keptPaint(paint: Record<string, unknown> | undefined): Record<string, unknown> {
  return Object.fromEntries(Object.entries(paint ?? {}).filter(([k]) => !DROP_PAINT.test(k)));
}

/** Our paint for a kept layer, or null when the layer is hidden. Used again on theme change. */
export function basemapPaint(layer: StyleLayerLike, p: MapPalette): Record<string, unknown> | null {
  const t = treatmentFor(layer);
  if (t === null) return null;
  if (t === "background") return { "background-color": p.land };
  return t.paint(p);
}

/* ---- No Antarctica on the stage ------------------------------------------------------ */

/** Our mask layer: sea colour over everything south of the Antarctic Treaty line. */
export const ANTARCTICA_MASK = "lf-antarctica-mask";
export const ANTARCTICA_SOURCE = "lf-antarctica";
/** The Antarctic Treaty line; South Georgia (about 54 S) stays on the map. */
export const ANTARCTICA_NORTH_LAT = -60;

/** One polygon over lon -180..180, lat -90..-60: the whole of Antarctica, whatever the tiles hold. */
export function antarcticaMaskSource() {
  return {
    type: "geojson",
    data: {
      type: "Feature",
      properties: {},
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [-180, -90],
            [180, -90],
            [180, ANTARCTICA_NORTH_LAT],
            [-180, ANTARCTICA_NORTH_LAT],
            [-180, -90],
          ],
        ],
      },
    },
  };
}

export function antarcticaMaskLayer(p: Pick<MapPalette, "sea">): StyleLayerLike {
  return {
    id: ANTARCTICA_MASK,
    type: "fill",
    source: ANTARCTICA_SOURCE,
    paint: { "fill-color": p.sea, "fill-antialias": false },
    layout: { visibility: "visible" },
  };
}

/** Theme change: [layer, paint property, value] for `setPaintProperty`. */
export function antarcticaMaskPaintOps(p: Pick<MapPalette, "sea">): [string, string, string][] {
  return [[ANTARCTICA_MASK, "fill-color", p.sea]];
}

/**
 * Show or hide the mask: [layer, "visibility", value] for `setLayoutProperty`. A map mode that
 * wants Antarctica back (a satellite globe) turns it off here.
 */
export function antarcticaMaskVisibility(on: boolean): [string, "visibility", "visible" | "none"] {
  return [ANTARCTICA_MASK, "visibility", on ? "visible" : "none"];
}

/**
 * The mask belongs on flat maps only (Mercator stretches the pole to nothing and clamps at
 * 82 degrees). A globe shows Antarctica as it is, so its style gets the mask switched off.
 */
export function withAntarcticaMask<T extends StyleLike>(style: T, on: boolean): T {
  const [id, , visibility] = antarcticaMaskVisibility(on);
  const layers = style.layers.map((l): StyleLayerLike => {
    return l.id === id ? { ...l, layout: { ...(l.layout ?? {}), visibility } } : l;
  });
  return { ...style, layers } as T;
}

/** Where the mask goes: over every fill we keep, under the first boundary or label. */
export function maskIndex(layers: readonly StyleLayerLike[]): number {
  const i = layers.findIndex(
    (l) =>
      l.layout?.visibility !== "none" && (l.type === "symbol" || l["source-layer"] === "boundary"),
  );
  return i < 0 ? layers.length : i;
}

/** Rewrite a fetched Positron style for Jetward. Returns a new object. */
export function recolourBasemap<T extends StyleLike>(style: T, p: MapPalette): T {
  const recoloured = style.layers.map((layer): StyleLayerLike => {
    const t = treatmentFor(layer);
    if (t === null) {
      return { ...layer, layout: { ...(layer.layout ?? {}), visibility: "none" } };
    }
    if (t === "background") return { ...layer, paint: { "background-color": p.land } };
    const out: StyleLayerLike = {
      ...layer,
      paint: { ...keptPaint(layer.paint), ...t.paint(p) },
      layout: { ...(layer.layout ?? {}), ...(t.layout ?? {}), visibility: "visible" },
    };
    if (t.minzoomExact != null) out.minzoom = t.minzoomExact;
    else if (t.minzoom != null) out.minzoom = Math.max(layer.minzoom ?? 0, t.minzoom);
    return out;
  });
  const at = maskIndex(recoloured);
  const layers = [...recoloured.slice(0, at), antarcticaMaskLayer(p), ...recoloured.slice(at)];
  const used = new Set(
    layers
      .filter((l) => l.layout?.visibility !== "none" && l.source)
      .map((l) => l.source as string),
  );
  const sources = {
    ...Object.fromEntries(Object.entries(style.sources).filter(([id]) => used.has(id))),
    [ANTARCTICA_SOURCE]: antarcticaMaskSource(),
  };
  const { glyphs: _glyphs, sprite: _sprite, ...rest } = style;
  return { ...rest, sources, layers } as unknown as T;
}

/** Our route layers go under this one, so country and city labels stay on top. */
export function firstSymbolLayerId(style: Pick<StyleLike, "layers">): string | undefined {
  return style.layers.find((l) => l.type === "symbol")?.id;
}

/* ---- The quiet basemap of the Passport map ------------------------------------------ */

/** Boundary lines draw at this share of their opacity while the Passport map is up. */
export const QUIET_LINE_OPACITY = 0.45;
/**
 * The basemap's boundary lines: the online style's two boundary layers and the outline map's coast
 * (its land polygons are the only borders it has).
 */
const QUIET_LINE_IDS: readonly string[] = [
  "boundary_2",
  "boundary_disputed",
  "coast",
  "antarctica-coast",
];

export type QuietOp =
  | { id: string; layout: "visibility"; value: "none" | "visible" }
  | { id: string; paint: "line-opacity"; value: number };

/**
 * What to set on the basemap to make it quiet (`quiet`: every symbol layer of the basemap hidden,
 * boundary lines at 45 %) or to give it back. `hidden` is what an earlier call hid: it is the only
 * thing restored, so a layer the style keeps hidden itself stays hidden. Our own layers (`lf-`)
 * are never touched. Returns the operations and the new `hidden` list. Safe to call again.
 */
export function quietOps(
  layers: readonly Pick<StyleLayerLike, "id" | "type" | "layout">[],
  quiet: boolean,
  hidden: readonly string[],
): { ops: QuietOp[]; hidden: string[] } {
  const ops: QuietOp[] = [];
  const mine = (l: { id: string }) => !l.id.startsWith("lf-");
  for (const l of layers) {
    if (mine(l) && l.type === "line" && QUIET_LINE_IDS.includes(l.id)) {
      ops.push({ id: l.id, paint: "line-opacity", value: quiet ? QUIET_LINE_OPACITY : 1 });
    }
  }
  if (!quiet) {
    for (const id of hidden) ops.push({ id, layout: "visibility", value: "visible" });
    return { ops, hidden: [] };
  }
  const next = [...hidden];
  for (const l of layers) {
    if (!mine(l) || l.type !== "symbol" || l.layout?.visibility === "none") continue;
    ops.push({ id: l.id, layout: "visibility", value: "none" });
    next.push(l.id);
  }
  return { ops, hidden: next };
}
