import { greatCirclePath } from "@jetward/core";
import { MAP_FONT, type MapPalette } from "./basemap-style.ts";
import { type Coord, unwrapLonNear } from "./geo-split.ts";
import { centralLon, wrapLon } from "./route-geo.ts";
import { APT_HIT_IMAGE, APT_HIT_PX } from "./route-layers.ts";
import type { LatLon, MapAirport, MapRoute } from "./route-map-types.ts";

/*
 * The Passport's full-screen route map on the shared stage. Every
 * route the holder has flown, one great circle each (weight by how often); where a path
 * was recorded, its strands appear when the route, or an airport of it, is selected. The airports
 * are dots with codes and, below zoom 4, bubbles that count the airports they hold;
 * the home airport is an accent dot. The data side is pure (test/passport-layers.test.ts);
 * stage-engine.ts adds the sources and layers and applies `selectionStates` as feature-state, so a
 * tap never rebuilds a source.
 *
 * Longitudes: every line is unwrapped along its own length (continuous across the antimeridian)
 * and then moved by whole turns so it sits next to the centre meridian chosen the way the static
 * booklet map chooses it: opposite the widest empty stretch of longitude. MapLibre draws the
 * world copies, so a line past +-180 shows on both sides.
 */

export const PP = {
  routeSource: "lf-pp-routes",
  /** Every airport, unclustered: drawn while something is selected (feature-state dims the rest). */
  aptSource: "lf-pp-apts",
  /** The same airports, clustered below zoom 4: drawn at rest. */
  clusterSource: "lf-pp-clu",
  /** Just the codes of the selection's airports (a few features, set on selection). */
  selSource: "lf-pp-sel",
  route: "lf-pp-route",
  strand: "lf-pp-strand",
  bubble: "lf-pp-bubble",
  bubbleN: "lf-pp-bubble-n",
  bubbleHit: "lf-pp-bubble-hit",
  cApt: "lf-pp-c-apt",
  cHome: "lf-pp-c-home",
  cTop: "lf-pp-c-top",
  cRest: "lf-pp-c-rest",
  cHit: "lf-pp-c-hit",
  apt: "lf-pp-apt",
  home: "lf-pp-home",
  ring: "lf-pp-ring",
  label: "lf-pp-label",
  labelRest: "lf-pp-label-rest",
  selLabel: "lf-pp-sel-label",
  hit: "lf-pp-hit",
} as const;

/** Drawn at rest: bubbles below zoom 4, and the dots and codes of the single airports. */
export const PP_CLUSTER_LAYER_IDS: readonly string[] = [
  PP.bubble,
  PP.bubbleN,
  PP.bubbleHit,
  PP.cApt,
  PP.cHome,
  PP.cTop,
  PP.cRest,
  PP.cHit,
];
/** Drawn while a route or an airport is selected: every airport as a dot, no bubbles. */
export const PP_PLAIN_LAYER_IDS: readonly string[] = [
  PP.apt,
  PP.home,
  PP.ring,
  PP.label,
  PP.labelRest,
  PP.hit,
];
const PP_ALWAYS_LAYER_IDS: readonly string[] = [PP.route, PP.strand, PP.selLabel];

export const PP_LAYER_IDS: readonly string[] = [
  ...PP_ALWAYS_LAYER_IDS,
  ...PP_CLUSTER_LAYER_IDS,
  ...PP_PLAIN_LAYER_IDS,
];

/** Which layers show: all in the Passport mode, bubbles at rest and plain dots on a selection. */
export function passportLayerVisibility(
  inPassport: boolean,
  hasSelection: boolean,
): Record<string, "visible" | "none"> {
  const out: Record<string, "visible" | "none"> = {};
  const show = (ids: readonly string[], on: boolean) => {
    for (const id of ids) out[id] = inPassport && on ? "visible" : "none";
  };
  show(PP_ALWAYS_LAYER_IDS, true);
  show(PP_CLUSTER_LAYER_IDS, !hasSelection);
  show(PP_PLAIN_LAYER_IDS, hasSelection);
  return out;
}

/** Everything the passport map needs; the page builds it per year and memoizes it. */
export interface PassportScene {
  routes: readonly MapRoute[];
  airports: readonly MapAirport[];
  home: string | null;
  /** Changes whenever anything drawn changes (the stage compares it to refresh and refit). */
  key: string;
}

export type PassportSelection =
  | { kind: "airport"; iata: string }
  | { kind: "route"; key: string }
  | null;

export const EMPTY_PASSPORT: PassportScene = { routes: [], airports: [], home: null, key: "" };

export function passportSceneOf(
  routes: readonly MapRoute[],
  airports: readonly MapAirport[],
  home: string | null,
): PassportScene {
  const key = [
    home ?? "",
    ...routes.map((r) => `${r.a}-${r.b}:${r.count}:${r.paths?.length ?? 0}`),
    "/",
    ...airports.map((a) => `${a.iata}:${a.weight}`),
  ].join("|");
  return { routes, airports, home, key };
}

/** "AMS-LHR": the undirected pair as core stores it (a is the alphabetically first). */
export const routeKey = (r: Pick<MapRoute, "a" | "b">) => `${r.a}-${r.b}`;

/* ---- Weights ------------------------------------------------------------------------------ */

/** A route's line by how often it was flown (in the scene, so the year filter applies). */
export function routeLook(count: number): { w: number; op: number } {
  if (count >= 5) return { w: 3, op: 1 };
  if (count >= 2) return { w: 2, op: 0.75 };
  return { w: 1.25, op: 0.45 };
}

/** An airport dot's radius by its visits (flights touching it in the scene). */
export function dotRadius(visits: number): number {
  if (visits >= 10) return 5;
  if (visits >= 3) return 4;
  return 3;
}

/** Home and airports with 3 or more visits always show their code; the rest from zoom 4. */
export const TOP_VISITS = 3;
export const labelAlways = (visits: number, home: boolean) => home || visits >= TOP_VISITS;
/** The zoom from which the other codes appear. */
export const REST_LABEL_ZOOM = 4;

/** The home airport's dot. */
export const HOME_R = 6;
/** Bubbles stand for airports below this zoom (MapLibre clusters up to and including it). */
export const CLUSTER_MAX_ZOOM = 3;
export const CLUSTER_RADIUS = 26;
/** A bubble's radius by the number of airports in it: under 6, 6 to 14, 15 or more. */
export function bubbleRadius(count: number): number {
  if (count >= 15) return 16;
  if (count >= 6) return 13;
  return 10;
}

interface LineProps {
  /** Feature id: the route key for the great circle, "key#n" for a recorded strand. */
  id: string;
  rk: string;
  a: string;
  b: string;
  kind: "gc" | "strand";
  /** 1 when the route has recorded strands (its great circle hides when they show). */
  hs: 0 | 1;
  /** Width in px. */
  w: number;
  /** Opacity at rest. */
  op: number;
}
interface AptProps {
  iata: string;
  visits: number;
  /** Dot radius in px. */
  r: number;
  /** Lower is placed first: busier airports win label space, home always. */
  sort: number;
  home: boolean;
  /** Its code is always shown (home, 3+ visits); the others from zoom 4. */
  top: boolean;
}
interface LineFeature {
  type: "Feature";
  properties: LineProps;
  geometry: { type: "LineString"; coordinates: Coord[] };
}
interface PointFeature {
  type: "Feature";
  properties: AptProps;
  geometry: { type: "Point"; coordinates: Coord };
}
interface FC<F> {
  type: "FeatureCollection";
  features: F[];
}

export interface PassportMapData {
  lines: FC<LineFeature>;
  apts: FC<PointFeature>;
  /** The points the camera frames (centred): the airports and the latitude of the arcs between them. */
  coords: Coord[];
  centerLon: number;
  key: string;
}

/** A recorded strand, when it shows (its route or an airport of it is selected). */
export const STRAND_OPACITY = 0.9;
export const STRAND_PX = 1.5;

/** Moves a line by whole turns so its first point lies within 180 degrees of `center`. */
function nearCenter(coords: readonly Coord[], center: number): Coord[] {
  const first = coords[0];
  if (!first) return [];
  const shift = Math.round((center - first[0]) / 360) * 360;
  return coords.map(([lon, lat]) => [lon + shift, lat]);
}

/** Makes the longitudes continuous along the line (no jump over half a turn). */
function unwrapped(coords: readonly Coord[]): Coord[] {
  const out: Coord[] = [];
  for (const [lon, lat] of coords) {
    const prev = out[out.length - 1];
    out.push([prev ? unwrapLonNear(lon, prev[0]) : lon, lat]);
  }
  return out;
}

/** The sources' data for a scene. Least flown first, so the busiest routes draw on top. */
export function buildPassportData(scene: PassportScene): PassportMapData {
  const placed = scene.routes.filter(
    (r): r is MapRoute & { aLatLon: LatLon; bLatLon: LatLon } => !!r.aLatLon && !!r.bLatLon,
  );
  const home = scene.airports.find((a) => a.iata === scene.home) ?? null;
  // Every route is its great circle; a recorded path adds its strands beside it.
  const raw = placed.flatMap((r) => {
    const rk = routeKey(r);
    const paths = (r.paths ?? []).filter((p) => p.length >= 2);
    return [
      {
        r,
        id: rk,
        kind: "gc" as const,
        hs: paths.length ? (1 as const) : (0 as const),
        coords: greatCirclePath(r.aLatLon, r.bLatLon) as Coord[],
      },
      ...paths.map((p, i) => ({
        r,
        id: `${rk}#${i}`,
        kind: "strand" as const,
        hs: 1 as const,
        coords: unwrapped(p as unknown as readonly Coord[]),
      })),
    ];
  });
  const centerLon = centralLon(
    [...raw.flatMap((l) => l.coords.map(([lon]) => lon)), ...scene.airports.map((a) => a.lon)],
    home?.lon ?? 10,
  );

  const aptCoords: Coord[] = scene.airports.map((a) => [
    centerLon + wrapLon(a.lon - centerLon),
    a.lat,
  ]);
  // The camera frames the airports, plus the latitude of any arc between them. A line that
  // crosses the seam runs on past the airports' longitudes (to its far end's other copy), and
  // would make the box a whole turn wide; those points are left out of the box.
  const west = Math.min(...aptCoords.map((c) => c[0]));
  const east = Math.max(...aptCoords.map((c) => c[0]));
  const coords: Coord[] = [...aptCoords];
  const lines: LineFeature[] = raw
    .map((l) => ({ ...l, coords: nearCenter(l.coords, centerLon) }))
    .filter((l) => l.coords.length >= 2)
    .sort((x, y) => x.r.count - y.r.count || (x.id < y.id ? -1 : 1))
    .map((l) => {
      coords.push(
        ...(aptCoords.length ? l.coords.filter((c) => c[0] >= west && c[0] <= east) : l.coords),
      );
      const look =
        l.kind === "strand" ? { w: STRAND_PX, op: STRAND_OPACITY } : routeLook(l.r.count);
      return {
        type: "Feature" as const,
        properties: {
          id: l.id,
          rk: routeKey(l.r),
          a: l.r.a,
          b: l.r.b,
          kind: l.kind,
          hs: l.hs,
          w: look.w,
          op: look.op,
        },
        geometry: { type: "LineString" as const, coordinates: l.coords },
      };
    });

  const apts: PointFeature[] = scene.airports.map((a, i) => {
    const at = aptCoords[i] as Coord;
    const isHome = a.iata === scene.home;
    return {
      type: "Feature" as const,
      properties: {
        iata: a.iata,
        visits: a.weight,
        r: isHome ? HOME_R : dotRadius(a.weight),
        sort: isHome ? -1e9 : -a.weight,
        home: isHome,
        top: labelAlways(a.weight, isHome),
      },
      geometry: { type: "Point" as const, coordinates: at },
    };
  });

  return {
    lines: { type: "FeatureCollection", features: lines },
    apts: { type: "FeatureCollection", features: apts },
    coords,
    centerLon,
    key: scene.key,
  };
}

/**
 * What a feature's paint reads: `sel` is drawn thicker or ringed, `dim` at 30 % opacity, and
 * `strands` (lines only) shows a route's recorded strands in place of its great circle.
 */
interface FeatureState {
  sel: boolean;
  dim: boolean;
}
interface LineState extends FeatureState {
  strands: boolean;
}
/** `code`: the selection draws this airport's code itself, so its ordinary code stays clear. */
interface AptState extends FeatureState {
  code: boolean;
}
export interface SelectionStates {
  routes: Map<string, LineState>;
  apts: Map<string, AptState>;
  /** The route keys whose strands show (hit-testing ignores the strands of every other route). */
  strandRoutes: Set<string>;
}

export const DIM_OPACITY = 0.3;
export const SELECTED_EXTRA_PX = 1.5;

/**
 * Which features are selected and which dim, for a selection (null: everything plain). A route:
 * it is selected and shows its strands, the rest dim, and only its two airports stay full. An
 * airport: its routes (with their strands) and their far ends stay full, the airport itself is
 * ringed, the rest dim.
 */
export function selectionStates(data: PassportMapData, sel: PassportSelection): SelectionStates {
  const routes = new Map<string, LineState>();
  const apts = new Map<string, AptState>();
  const strandRoutes = new Set<string>();
  if (!sel) return { routes, apts, strandRoutes };
  const lines = data.lines.features.map((f) => f.properties);
  const codes = data.apts.features.map((f) => f.properties.iata);
  const touched = new Set<string>();
  if (sel.kind === "route") {
    for (const l of lines) {
      const on = l.rk === sel.key;
      routes.set(l.id, { sel: on, dim: !on, strands: on });
      if (on) {
        touched.add(l.a);
        touched.add(l.b);
        strandRoutes.add(l.rk);
      }
    }
    for (const c of codes) {
      apts.set(c, { sel: false, dim: !touched.has(c), code: touched.has(c) });
    }
  } else {
    for (const l of lines) {
      const on = l.a === sel.iata || l.b === sel.iata;
      routes.set(l.id, { sel: false, dim: !on, strands: on });
      if (on) {
        touched.add(l.a);
        touched.add(l.b);
        strandRoutes.add(l.rk);
      }
    }
    for (const c of codes) {
      apts.set(c, {
        sel: c === sel.iata,
        dim: c !== sel.iata && !touched.has(c),
        code: c === sel.iata || touched.has(c),
      });
    }
  }
  return { routes, apts, strandRoutes };
}

/**
 * The airports of the selected route, or the selected airport and its routes' far ends, with their
 * codes always drawn: `selLabel` is the top symbol layer and overlaps freely, so these
 * codes are placed first and never lost to a neighbour. The ordinary code layers hide the same
 * airports' codes (feature-state `code`), so no code prints twice.
 */
export function selectionCodes(data: PassportMapData, sel: PassportSelection): FC<PointFeature> {
  const touched = new Set<string>();
  if (sel) {
    for (const f of data.lines.features) {
      const l = f.properties;
      const on = sel.kind === "route" ? l.rk === sel.key : l.a === sel.iata || l.b === sel.iata;
      if (on) {
        touched.add(l.a);
        touched.add(l.b);
      }
    }
    if (sel.kind === "airport") touched.add(sel.iata);
  }
  return {
    type: "FeatureCollection",
    features: data.apts.features.filter((f) => touched.has(f.properties.iata)),
  };
}

/* ---- Hit-testing -------------------------------------------------------------------------- */

/** Taps are forgiving: anything within this many px counts (44 px targets). */
export const TAP_PAD_PX = 22;

export interface ScreenPt {
  x: number;
  y: number;
}

/** Distance in px from `p` to the polyline `pts`. */
export function distanceToLine(p: ScreenPt, pts: readonly ScreenPt[]): number {
  if (pts.length === 0) return Number.POSITIVE_INFINITY;
  let best = Number.POSITIVE_INFINITY;
  const first = pts[0] as ScreenPt;
  if (pts.length === 1) return Math.hypot(p.x - first.x, p.y - first.y);
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i] as ScreenPt;
    const b = pts[i + 1] as ScreenPt;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t =
      len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
    best = Math.min(best, Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y));
  }
  return best;
}

export interface TapCandidates {
  apts: { iata: string; x: number; y: number }[];
  routes: { rk: string; pts: ScreenPt[] }[];
}

/**
 * What a tap at `tap` chose. An airport within the padded box wins over any route; among
 * airports the nearest, among routes the nearest line. Nothing within reach: null (deselect).
 */
export function pickTarget(tap: ScreenPt, c: TapCandidates, pad = TAP_PAD_PX): PassportSelection {
  let apt: { iata: string; d: number } | null = null;
  for (const a of c.apts) {
    if (Math.abs(a.x - tap.x) > pad || Math.abs(a.y - tap.y) > pad) continue;
    const d = Math.hypot(a.x - tap.x, a.y - tap.y);
    if (!apt || d < apt.d) apt = { iata: a.iata, d };
  }
  if (apt) return { kind: "airport", iata: apt.iata };
  let route: { rk: string; d: number } | null = null;
  for (const r of c.routes) {
    const d = distanceToLine(tap, r.pts);
    if (d > pad) continue;
    if (!route || d < route.d) route = { rk: r.rk, d };
  }
  return route ? { kind: "route", key: route.rk } : null;
}

/** A bubble under the finger, on the copy of the world the finger is on. */
export interface BubbleCandidate {
  id: number;
  x: number;
  y: number;
  /** Its radius on screen. */
  r: number;
  coord: [number, number];
}

export type PassportTap = PassportSelection | { kind: "cluster"; bubble: BubbleCandidate };

/**
 * `pickTarget` with bubbles: a bubble counts within its own radius, or the usual padding if
 * that is larger. Airports and bubbles compete by distance to their edge (a tap inside a bubble is
 * 0 and beats a dot beside it); either beats any route.
 */
export function pickTap(
  tap: ScreenPt,
  c: TapCandidates & { bubbles?: BubbleCandidate[] },
  pad = TAP_PAD_PX,
): PassportTap {
  let bubble: { b: BubbleCandidate; edge: number } | null = null;
  for (const b of c.bubbles ?? []) {
    const d = Math.hypot(b.x - tap.x, b.y - tap.y);
    if (d > Math.max(b.r, pad)) continue;
    const edge = Math.max(0, d - b.r);
    if (!bubble || edge < bubble.edge) bubble = { b, edge };
  }
  if (!bubble) return pickTarget(tap, c, pad);
  const apt = pickTarget(tap, { apts: c.apts, routes: [] }, pad);
  if (apt?.kind === "airport") {
    const a = c.apts.find((x) => x.iata === apt.iata);
    if (a && Math.hypot(a.x - tap.x, a.y - tap.y) < bubble.edge) return apt;
  }
  return { kind: "cluster", bubble: bubble.b };
}

/**
 * Whether a line feature can be hit: a strand only while its route shows strands, and a great
 * circle not while it is hidden behind them (the paint opacity is 0, but the query ignores that).
 */
export function lineHittable(
  props: { rk?: unknown; kind?: unknown; hs?: unknown },
  strandRoutes: ReadonlySet<string>,
): boolean {
  if (typeof props.rk !== "string") return false;
  const shown = strandRoutes.has(props.rk);
  return props.kind === "strand" ? shown : !(shown && props.hs === 1);
}

/* ---- Layers ------------------------------------------------------------------------------- */

const state = (name: "sel" | "dim" | "strands" | "code") => [
  "boolean",
  ["feature-state", name],
  false,
];
const dimmed = (rest: unknown) => ["case", state("dim"), DIM_OPACITY, rest];

/** The ring and air around a dot that a code must keep clear of: stroke, plus 0.75 px each side. */
const DOT_AIR = 2.25;
const HOME_AIR = 3.25;

const SINGLE = ["!", ["has", "point_count"]];
const BUBBLE_R = ["step", ["get", "point_count"], 10, 6, 13, 15, 16];
const bubbleHitSize = (extra: number) => ["/", ["*", 2, ["+", BUBBLE_R, extra]], APT_HIT_PX];

const labelLayout = (extra: Record<string, unknown> = {}) => ({
  visibility: "none",
  "text-field": ["get", "iata"],
  "text-font": [...MAP_FONT.semibold],
  "text-size": 12,
  "text-variable-anchor": ["right", "left", "top", "bottom"],
  "text-radial-offset": 1,
  "text-justify": "auto",
  "symbol-sort-key": ["get", "sort"],
  ...extra,
});
const labelPaint = (p: MapPalette) => ({
  "text-color": p.labelStrong,
  "text-halo-color": p.halo,
  "text-halo-width": 2,
  "text-opacity": ["case", state("code"), 0, dimmed(1)],
});

/** The dots, codes and collision reserve of one airport source (the clustered or the plain one). */
function airportLayers(
  p: MapPalette,
  source: string,
  ids: { apt: string; home: string; top: string; rest: string; hit: string },
) {
  const dots = [
    {
      id: ids.apt,
      type: "circle",
      source,
      filter: ["all", SINGLE, ["!", ["get", "home"]]],
      layout: { visibility: "none" },
      paint: {
        "circle-radius": ["get", "r"],
        "circle-color": p.aptFill,
        "circle-stroke-color": p.aptRing,
        "circle-stroke-width": 1.5,
        "circle-opacity": dimmed(1),
        "circle-stroke-opacity": dimmed(1),
      },
    },
    {
      // The home airport: an accent dot with a ring in the map's own colour (the card ring of the
      // static map; the palette has no card token).
      id: ids.home,
      type: "circle",
      source,
      filter: ["all", SINGLE, ["get", "home"]],
      layout: { visibility: "none" },
      paint: {
        "circle-radius": HOME_R,
        "circle-color": p.route,
        "circle-stroke-color": p.halo,
        "circle-stroke-width": 2.5,
        "circle-opacity": dimmed(1),
        "circle-stroke-opacity": dimmed(1),
      },
    },
  ];
  const codes = [
    {
      id: ids.rest,
      type: "symbol",
      source,
      minzoom: REST_LABEL_ZOOM,
      filter: ["all", SINGLE, ["!", ["get", "top"]]],
      layout: labelLayout(),
      paint: labelPaint(p),
    },
    {
      id: ids.top,
      type: "symbol",
      source,
      filter: ["all", SINGLE, ["get", "top"]],
      layout: labelLayout(),
      paint: labelPaint(p),
    },
  ];
  // Reserves each dot's place so a code never lands on a neighbour's dot (as on home).
  const hit = {
    id: ids.hit,
    type: "symbol",
    source,
    filter: SINGLE,
    layout: {
      visibility: "none",
      "icon-image": APT_HIT_IMAGE,
      "icon-size": [
        "/",
        ["*", 2, ["+", ["get", "r"], ["case", ["get", "home"], HOME_AIR, DOT_AIR]]],
        APT_HIT_PX,
      ],
      "icon-padding": 0,
      "icon-allow-overlap": true,
      "icon-ignore-placement": false,
    },
    paint: { "icon-opacity": 0 },
  };
  return { dots, codes, hit };
}

/**
 * Layer specs, bottom to top: the routes (below the basemap labels) and the airports (on top).
 * Symbol layers are placed from the top down, so the collision reserves come last: they claim
 * their places first and no code lands on a dot or a bubble.
 */
export function passportLayerSpecs(p: MapPalette) {
  const lineWidth = ["case", state("sel"), ["+", ["get", "w"], SELECTED_EXTRA_PX], ["get", "w"]];
  const routes = [
    {
      // One great circle per route. It hides while its recorded strands show.
      id: PP.route,
      type: "line",
      source: PP.routeSource,
      filter: ["==", ["get", "kind"], "gc"],
      layout: { "line-cap": "round", "line-join": "round", visibility: "none" },
      paint: {
        "line-color": p.route,
        "line-width": lineWidth,
        "line-opacity": [
          "case",
          ["all", state("strands"), ["==", ["get", "hs"], 1]],
          0,
          dimmed(["get", "op"]),
        ],
      },
    },
    {
      // Recorded strands: invisible unless the route, or an airport of it, is selected.
      id: PP.strand,
      type: "line",
      source: PP.routeSource,
      filter: ["==", ["get", "kind"], "strand"],
      layout: { "line-cap": "round", "line-join": "round", visibility: "none" },
      paint: {
        "line-color": p.route,
        "line-width": lineWidth,
        "line-opacity": ["case", state("strands"), ["get", "op"], 0],
      },
    },
  ];

  const clustered = airportLayers(p, PP.clusterSource, {
    apt: PP.cApt,
    home: PP.cHome,
    top: PP.cTop,
    rest: PP.cRest,
    hit: PP.cHit,
  });
  const plain = airportLayers(p, PP.aptSource, {
    apt: PP.apt,
    home: PP.home,
    top: PP.label,
    rest: PP.labelRest,
    hit: PP.hit,
  });
  const bubbles = [
    {
      id: PP.bubble,
      type: "circle",
      source: PP.clusterSource,
      filter: ["has", "point_count"],
      layout: { visibility: "none" },
      paint: {
        "circle-radius": BUBBLE_R,
        "circle-color": p.route,
        "circle-stroke-color": ["case", ["get", "home"], p.labelStrong, p.halo],
        "circle-stroke-width": 2,
      },
    },
    {
      id: PP.bubbleN,
      type: "symbol",
      source: PP.clusterSource,
      filter: ["has", "point_count"],
      layout: {
        visibility: "none",
        "text-field": ["to-string", ["get", "point_count"]],
        "text-font": [...MAP_FONT.semibold],
        "text-size": 12,
        "text-allow-overlap": true,
        "text-ignore-placement": true,
      },
      paint: { "text-color": "#ffffff" },
    },
  ];
  const bubbleHit = {
    id: PP.bubbleHit,
    type: "symbol",
    source: PP.clusterSource,
    filter: ["has", "point_count"],
    layout: {
      visibility: "none",
      "icon-image": APT_HIT_IMAGE,
      "icon-size": bubbleHitSize(2.75),
      "icon-padding": 0,
      "icon-allow-overlap": true,
      "icon-ignore-placement": false,
    },
    paint: { "icon-opacity": 0 },
  };
  // The selection's own codes: the top symbol layer, so placed first, and overlapping, so
  // they always draw. Neighbours' codes may lose their place to them.
  const selCodes = {
    id: PP.selLabel,
    type: "symbol",
    source: PP.selSource,
    layout: labelLayout({ "text-allow-overlap": true }),
    paint: {
      "text-color": p.labelStrong,
      "text-halo-color": p.halo,
      "text-halo-width": 2,
    },
  };
  const top = [
    ...bubbles,
    ...clustered.dots,
    ...plain.dots,
    {
      id: PP.ring,
      type: "circle",
      source: PP.aptSource,
      layout: { visibility: "none" },
      paint: {
        "circle-radius": 10,
        "circle-color": p.route,
        "circle-opacity": 0,
        "circle-stroke-color": p.route,
        "circle-stroke-width": ["case", state("sel"), 2.5, 0],
      },
    },
    ...clustered.codes,
    ...plain.codes,
    bubbleHit,
    clustered.hit,
    plain.hit,
    selCodes,
  ];
  return { routes, top };
}

/** Theme change: [layer, paint property, value] for setPaintProperty. */
export function passportPaintOps(p: MapPalette): [string, string, unknown][] {
  const ops: [string, string, unknown][] = [
    [PP.route, "line-color", p.route],
    [PP.strand, "line-color", p.route],
    [PP.bubble, "circle-color", p.route],
    [PP.bubble, "circle-stroke-color", ["case", ["get", "home"], p.labelStrong, p.halo]],
    [PP.ring, "circle-color", p.route],
    [PP.ring, "circle-stroke-color", p.route],
    [PP.selLabel, "text-color", p.labelStrong],
    [PP.selLabel, "text-halo-color", p.halo],
  ];
  for (const [apt, home, codes] of [
    [PP.cApt, PP.cHome, [PP.cTop, PP.cRest]],
    [PP.apt, PP.home, [PP.label, PP.labelRest]],
  ] as const) {
    ops.push(
      [apt, "circle-color", p.aptFill],
      [apt, "circle-stroke-color", p.aptRing],
      [home, "circle-color", p.route],
      [home, "circle-stroke-color", p.halo],
    );
    for (const id of codes) {
      ops.push([id, "text-color", p.labelStrong], [id, "text-halo-color", p.halo]);
    }
  }
  return ops;
}
