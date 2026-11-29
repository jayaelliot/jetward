/*
 * The Passport route map: pure geometry, drawn as one SVG by
 * RouteMap.tsx from the bundled Natural Earth 110 m land (/map/land-110m.json). No tiles, no
 * fonts, no second WebGL context: it renders offline and costs nothing.
 *
 * Projection: Mercator, the same one the home map uses, so shapes look the way the user knows them
 * there. It is cylindrical, so a copy of the world one turn east or west is a plain translation;
 * the land is drawn up to three times and never has to be cut at the antimeridian.
 *
 * Centre: the meridian opposite the widest stretch of longitude that no route or airport touches,
 * so the routes never straddle the map's edge (a Pacific set centres on the Pacific). A line that
 * still crosses the seam (round-the-world sets) is split there.
 *
 * World units: x = longitude relative to the centre, in radians; y = −Mercator y (north up).
 * Screen = s · world + (tx, ty).
 */
import { greatCirclePath, type PassportData } from "@jetward/core";
import { centralLon, STRAND_WIDTH, wrapLon } from "../../map/route-geo.ts";
import type { LatLon, MapAirport, MapRoute } from "../../map/route-map-types.ts";

export type { LatLon, MapAirport, MapRoute };
// The geometry and types moved to map/ (FMAP-29); old importers keep this path.
export { centralLon, STRAND_WIDTH, wrapLon };

export const DEG = Math.PI / 180;
export const TAU = 2 * Math.PI;
/** Mercator is clamped here: further north or south nothing we draw needs room. */
export const MAX_LAT = 82;

/** The airports a passport's routes touch, weighted by visits (as the routes page does). */
export function mapAirportsOf(
  data: PassportData,
  lookup: (iata: string) => { lat: number; lon: number } | null,
): MapAirport[] {
  const visits = new Map(data.airportVisits.map((a) => [a.iata, a.visits]));
  const seen = new Map<string, MapAirport>();
  for (const r of data.routes) {
    for (const [code, ll] of [
      [r.a, r.aLatLon],
      [r.b, r.bLatLon],
    ] as const) {
      const c = ll ?? lookup(code);
      if (c && !seen.has(code)) {
        seen.set(code, { iata: code, lat: c.lat, lon: c.lon, weight: visits.get(code) ?? 0 });
      }
    }
  }
  return [...seen.values()];
}

export interface View {
  s: number;
  tx: number;
  ty: number;
  /** Central meridian, degrees in [-180, 180). */
  centerLon: number;
}

export interface Pt {
  x: number;
  y: number;
}

/** Mercator y for a latitude in degrees (clamped to ±MAX_LAT). */
export function mercY(lat: number): number {
  const phi = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * DEG;
  return Math.log(Math.tan(Math.PI / 4 + phi / 2));
}

/** A point in world units for a central meridian. */
export function project(lat: number, lon: number, centerLon: number): Pt {
  return { x: wrapLon(lon - centerLon) * DEG, y: -mercY(lat) };
}

/**
 * Projects a [lon, lat] line and splits it where it jumps more than half a world (it crossed the
 * map's seam), so no segment ever runs across the whole map.
 */
export function projectLine(coords: readonly [number, number][], centerLon: number): Pt[][] {
  const parts: Pt[][] = [];
  let cur: Pt[] = [];
  let prev: Pt | null = null;
  for (const [lon, lat] of coords) {
    const p = project(lat, lon, centerLon);
    if (prev && Math.abs(p.x - prev.x) > Math.PI) {
      if (cur.length > 1) parts.push(cur);
      cur = [];
    }
    cur.push(p);
    prev = p;
  }
  if (cur.length > 1) parts.push(cur);
  return parts;
}

export interface FitOptions {
  /** Inner margin in px: arcs and labels stay this far from the edge. */
  padX: number;
  padY: number;
  /** Never zoom in further than this many degrees of longitude across the inner box. */
  minSpanDeg: number;
}

const FIT: FitOptions = { padX: 30, padY: 26, minSpanDeg: 30 };

/**
 * Fits world points into a w × h box: as close as the padding allows, never closer than
 * `minSpanDeg` across, never so far out that more than one world shows side by side, and kept
 * inside the world vertically (no empty band past ±MAX_LAT unless the box is taller than it).
 */
export function fitView(
  points: readonly Pt[],
  w: number,
  h: number,
  centerLon: number,
  o = FIT,
): View {
  const worldTop = -mercY(MAX_LAT);
  const worldBottom = mercY(MAX_LAT);
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  if (!Number.isFinite(minX)) {
    // Nothing to fit: Europe, as on the home map.
    minX = maxX = 0;
    minY = maxY = -mercY(50);
  }
  const innerW = Math.max(1, w - 2 * o.padX);
  const innerH = Math.max(1, h - 2 * o.padY);
  const bw = Math.max(maxX - minX, 1e-9);
  const bh = Math.max(maxY - minY, 1e-9);
  let s = Math.min(innerW / bw, innerH / bh);
  s = Math.min(s, innerW / (o.minSpanDeg * DEG));
  s = Math.max(s, w / TAU);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const tx = w / 2 - s * cx;
  let ty = h / 2 - s * cy;
  if (h / s >= worldBottom - worldTop) {
    ty = h / 2 - s * ((worldTop + worldBottom) / 2);
  } else {
    // top edge (−ty/s) not above the world's top, bottom edge ((h − ty)/s) not below its bottom
    ty = Math.min(ty, -s * worldTop);
    ty = Math.max(ty, h - s * worldBottom);
  }
  return { s, tx, ty, centerLon };
}

export const toScreen = (p: Pt, v: View): Pt => ({ x: v.s * p.x + v.tx, y: v.s * p.y + v.ty });

const r1 = (n: number) => Math.round(n * 10) / 10;

/** SVG path data for screen points, one decimal. */
export function pathData(parts: readonly Pt[][]): string {
  return parts
    .map((pts) => pts.map((p, i) => `${i ? "L" : "M"}${r1(p.x)} ${r1(p.y)}`).join(""))
    .join("");
}

/**
 * The world copies (multiples of a full turn, in world units) the land must be drawn at so the
 * visible box is covered: usually just 0, sometimes one neighbour.
 */
export function landCopies(v: View, w: number): number[] {
  const c = v.centerLon * DEG;
  const left = -v.tx / v.s;
  const right = (w - v.tx) / v.s;
  const out: number[] = [];
  for (const k of [-1, 0, 1]) {
    // The land spans absolute longitudes [−π, π]; relative to the centre that is shifted by −c.
    const lo = -Math.PI - c + k * TAU;
    const hi = Math.PI - c + k * TAU;
    if (hi > left && lo < right) out.push(k * TAU - c);
  }
  return out;
}

/** SVG transform that places land drawn in absolute world units at world offset `dx`. */
export function landTransform(v: View, dx: number): string {
  const r = (n: number) => Math.round(n * 1000) / 1000;
  return `translate(${r(v.tx + v.s * dx)} ${r(v.ty)}) scale(${r(v.s)})`;
}

interface MapArc {
  key: string;
  d: string;
  widthPx: number;
  count: number;
  touchesHome: boolean;
  /** A path actually flown, not the ideal great circle. */
  flown: boolean;
}

export interface MapDot extends Pt {
  iata: string;
  home: boolean;
  r: number;
  weight: number;
}

export interface MapLabel {
  iata: string;
  x: number;
  y: number;
  anchor: "start" | "end" | "middle";
  home: boolean;
}

export interface RouteMapGeometry {
  w: number;
  h: number;
  view: View;
  copies: number[];
  arcs: MapArc[];
  dots: MapDot[];
  labels: MapLabel[];
}

/** Dot radii in px: other airports, the home airport (with its card ring drawn around it). */
const DOT_R = 2.75;
const HOME_R = 4.5;

/**
 * Everything the route map draws for a w × h box: the view, which land copies to draw, the arcs
 * (least flown first, so the busiest sit on top), the airport dots and the labels that fit.
 */
export function buildRouteMap(
  routes: readonly MapRoute[],
  airports: readonly MapAirport[],
  home: string | null,
  w: number,
  h: number,
  opts: { fit?: FitOptions; labels?: LabelOptions } = {},
): RouteMapGeometry {
  // A route with recorded paths draws those; without any, its ideal arc.
  const lines = routes
    .filter((r) => r.aLatLon && r.bLatLon)
    .flatMap((r) =>
      r.paths?.length
        ? r.paths.map((coords, i) => ({
            r,
            key: `${r.a}-${r.b}#${i}`,
            flown: true,
            coords: coords as [number, number][],
          }))
        : [
            {
              r,
              key: `${r.a}-${r.b}`,
              flown: false,
              coords: greatCirclePath(r.aLatLon as LatLon, r.bLatLon as LatLon),
            },
          ],
    );
  const homeApt = airports.find((a) => a.iata === home) ?? null;
  const lons = [
    ...lines.flatMap((l) => l.coords.map(([lon]) => lon)),
    ...airports.map((a) => a.lon),
  ];
  const centerLon = centralLon(lons, homeApt?.lon ?? 10);
  const projected = lines.map((l) => ({
    r: l.r,
    key: l.key,
    flown: l.flown,
    parts: projectLine(l.coords, centerLon),
  }));
  const aptPts = airports.map((a) => ({ a, p: project(a.lat, a.lon, centerLon) }));
  const all = [...projected.flatMap((l) => l.parts.flat()), ...aptPts.map((x) => x.p)];
  const view = fitView(all, w, h, centerLon, opts.fit);

  const arcs: MapArc[] = projected
    .map(({ r, key, flown, parts }) => ({
      key,
      d: pathData(parts.map((pts) => pts.map((p) => toScreen(p, view)))),
      widthPx: flown ? Math.max(1, Math.round(r.widthPx * STRAND_WIDTH * 100) / 100) : r.widthPx,
      count: r.count,
      touchesHome: r.touchesHome,
      flown,
    }))
    .sort((x, y) => x.count - y.count || (x.key < y.key ? -1 : 1));

  const dots: MapDot[] = aptPts
    .map(({ a, p }) => {
      const s = toScreen(p, view);
      const isHome = a.iata === home;
      return {
        iata: a.iata,
        x: s.x,
        y: s.y,
        home: isHome,
        r: isHome ? HOME_R : DOT_R,
        weight: a.weight,
      };
    })
    // Home last, so it is drawn on top of anything it shares a pixel with.
    .sort((x, y) => Number(x.home) - Number(y.home));

  return {
    w,
    h,
    view,
    copies: landCopies(view, w),
    arcs,
    dots,
    labels: placeLabels(dots, w, h, opts.labels),
  };
}

export interface LabelOptions {
  /** Width of one 11 pt semibold capital, px (IATA codes are three). */
  charW: number;
  /** Cap height of the label, px. */
  capH: number;
  /** Space between a dot and its label, px. */
  gap: number;
  /** Labels never closer to the edge than this. */
  inset: number;
  max: number;
}

const LABELS: LabelOptions = { charW: 7.6, capH: 8, gap: 4, inset: 3, max: 14 };

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const hit = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/**
 * Greedy label placement: home first, then by weight. Each label tries right, left, above and
 * below its dot and takes the first spot that stays inside the box and clears every other dot and
 * every label already placed (with a 2 px margin). Labels that fit nowhere are dropped: the dot
 * stays, and the ranked lists name every busy airport anyway.
 */
export function placeLabels(dots: readonly MapDot[], w: number, h: number, o = LABELS): MapLabel[] {
  const m = 2;
  const dotBox = (d: MapDot): Box => ({
    x0: d.x - d.r - m,
    y0: d.y - d.r - m,
    x1: d.x + d.r + m,
    y1: d.y + d.r + m,
  });
  const order = [...dots].sort(
    (a, b) => Number(b.home) - Number(a.home) || b.weight - a.weight || (a.iata < b.iata ? -1 : 1),
  );
  const placed: Box[] = [];
  const out: MapLabel[] = [];
  for (const d of order) {
    if (out.length >= o.max) break;
    const tw = d.iata.length * o.charW;
    const half = o.capH / 2;
    const off = d.r + o.gap;
    const tries: { box: Box; label: MapLabel }[] = [
      {
        box: { x0: d.x + off, y0: d.y - half, x1: d.x + off + tw, y1: d.y + half },
        label: { iata: d.iata, x: d.x + off, y: d.y + half, anchor: "start", home: d.home },
      },
      {
        box: { x0: d.x - off - tw, y0: d.y - half, x1: d.x - off, y1: d.y + half },
        label: { iata: d.iata, x: d.x - off, y: d.y + half, anchor: "end", home: d.home },
      },
      {
        box: { x0: d.x - tw / 2, y0: d.y - off - o.capH, x1: d.x + tw / 2, y1: d.y - off },
        label: { iata: d.iata, x: d.x, y: d.y - off, anchor: "middle", home: d.home },
      },
      {
        box: { x0: d.x - tw / 2, y0: d.y + off, x1: d.x + tw / 2, y1: d.y + off + o.capH },
        label: { iata: d.iata, x: d.x, y: d.y + off + o.capH, anchor: "middle", home: d.home },
      },
    ];
    for (const t of tries) {
      const b = t.box;
      if (b.x0 < o.inset || b.y0 < o.inset || b.x1 > w - o.inset || b.y1 > h - o.inset) continue;
      const pad = { x0: b.x0 - m, y0: b.y0 - m, x1: b.x1 + m, y1: b.y1 + m };
      if (placed.some((p) => hit(pad, p))) continue;
      if (dots.some((other) => other !== d && hit(pad, dotBox(other)))) continue;
      placed.push(b);
      out.push(t.label);
      break;
    }
  }
  return out;
}

// ---- Land ------------------------------------------------------------------------------------

/** GeoJSON as bundled: a FeatureCollection of Polygon / MultiPolygon land. */
interface LandCollection {
  features: { geometry: { type: string; coordinates: unknown } | null }[];
}

export interface LandPaths {
  /** Filled land, absolute world units (x = longitude in radians, y = −Mercator y). */
  fill: string;
  /** Coastlines only: edges along the ±180° seam and the clamped polar edge are left out. */
  coast: string;
}

const r4 = (n: number) => Math.round(n * 10000) / 10000;

/**
 * Builds the land paths once (they don't depend on the view; RouteMap places them with an SVG
 * transform and non-scaling strokes).
 */
export function landPaths(geo: LandCollection): LandPaths {
  const fill: string[] = [];
  const coast: string[] = [];
  const seam = (a: [number, number], b: [number, number]) =>
    (Math.abs(a[0]) >= 179.99 && Math.abs(b[0]) >= 179.99) ||
    (a[1] <= -MAX_LAT && b[1] <= -MAX_LAT);
  const ring = (pts: [number, number][]) => {
    if (pts.length < 3) return;
    const xy = pts.map(([lon, lat]) => `${r4(lon * DEG)} ${r4(-mercY(lat))}`);
    fill.push(`M${xy.join("L")}Z`);
    let open = false;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1] as [number, number];
      const b = pts[i] as [number, number];
      if (seam(a, b)) {
        open = false;
        continue;
      }
      if (!open) coast.push(`M${xy[i - 1]}`);
      coast.push(`L${xy[i]}`);
      open = true;
    }
  };
  for (const f of geo.features) {
    const g = f.geometry;
    if (!g) continue;
    const polys =
      g.type === "Polygon"
        ? [g.coordinates as [number, number][][]]
        : g.type === "MultiPolygon"
          ? (g.coordinates as [number, number][][][])
          : [];
    for (const poly of polys) for (const r of poly) ring(r);
  }
  return { fill: fill.join(""), coast: coast.join("") };
}
