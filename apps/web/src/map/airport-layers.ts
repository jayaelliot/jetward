import { distanceKm, type FlightView } from "@jetward/core";
import type { GateRow } from "../ref/gates.ts";
import type { NavaidRow } from "../ref/navaids.ts";
import type { RunwayData } from "../ref/runways.ts";
import { DETAIL_KINDS, type DetailKind, type DetailPrefs } from "./airport-detail.ts";
import { MAP_FONT, type MapPalette } from "./basemap-style.ts";
import { DEG } from "./geo-split.ts";
import { resolveEndpoints } from "./route-input.ts";

/*
 * Airport detail on the shared map: runway numbers, navaids, gate labels and the flight's
 * own gate. Quiet on purpose (small, muted, only from high zoom) so routes and planes stay the
 * point; the "Airport detail" map button hides all but the flight's own gate. Everything here is pure (test/airport-layers.test.ts);
 * stage-engine.ts loads the data lazily and adds the layers. Data: OurAirports (public domain)
 * and the OpenMapTiles `aeroway` layer.
 */

export const RUNWAY_SOURCE = "lf-runways";
export const NAVAID_SOURCE = "lf-navaids";
export const GATE_HL_SOURCE = "lf-gate-hl";
export const AIRPORT_TAG_SOURCE = "lf-airport-tags";
/** Every gate in the world (OpenStreetMap), clustered by the source itself (`GATE_CLUSTER`). */
export const GATE_SOURCE = "lf-gates";
/**
 * How the gate source groups its points (GeoJSON source options, in screen px and zoom levels).
 * A big airport reads as a few range badges (B20-B25) from z11 and every gate stands alone from z15 (the
 * source clusters up to tile zoom 14; tuned on AMS and LHR).
 */
export const GATE_CLUSTER = { clusterRadius: 40, clusterMaxZoom: 14 } as const;

export const AIRPORT_LAYER = {
  runway: "lf-runway-num",
  /** VOR family: glyph and ident in one symbol, so they collide (and hide) together. */
  vor: "lf-navaid-vor",
  /** NDBs and TACANs, the minor beacons: later and smaller. */
  ndb: "lf-navaid-ndb",
  /** One gate's name, once it is no longer part of a group. */
  gate: "lf-gate",
  /** A group of gates, as one badge with their range (B20-B25). */
  gateCluster: "lf-gate-cluster",
  /** Every airport's code on a small tag, so it can be found when zoomed in over a city. */
  tag: "lf-airport-tag",
  gateHlRing: "lf-gate-hl-ring",
  gateHlLabel: "lf-gate-hl-label",
} as const;

/**
 * The layers each Airport detail switch controls. The flight's own gate has its own switch
 * (`ownGate`); it is flight information, so it is on unless the user turns it off.
 */
export const DETAIL_KIND_LAYERS: Readonly<Record<DetailKind, readonly string[]>> = {
  tags: [AIRPORT_LAYER.tag],
  runways: [AIRPORT_LAYER.runway],
  vor: [AIRPORT_LAYER.vor],
  ndb: [AIRPORT_LAYER.ndb],
  gates: [AIRPORT_LAYER.gateCluster, AIRPORT_LAYER.gate],
  ownGate: [AIRPORT_LAYER.gateHlRing, AIRPORT_LAYER.gateHlLabel],
};

/** Navaid glyphs (our own drawings, navaid-icons.ts), added as SDF images after each style load. */
export const NAVAID_IMAGE = { vor: "lf-img-vor", ndb: "lf-img-ndb" } as const;

/**
 * Stretchable label backgrounds (navaid-icons.ts): the yellow badge behind runway and gate
 * numbers (plain colour, dark text on top) and an SDF pill for airport tags (themed).
 */
export const BADGE_IMAGE = { yellow: "lf-img-badge", tag: "lf-img-tag" } as const;
/** Text on the yellow badge: dark in both themes, since the badge itself is always yellow. */
const BADGE_TEXT = "#1c1c1e";

/**
 * Zooms at which each kind of data is first fetched and first drawn. Review 2026-11-11: VORs at
 * z7 crowded the city names of a short flight's overview, so they start at z8, and the minor
 * beacons (NDB, TACAN) at z10.
 */
export const ZOOM = {
  /** VORs draw from here, so the navaid file is fetched from here too. */
  navaidLoad: 8,
  runwayLoad: 9.5,
  /** Airport code tags: from about metro scale, where airports are a few tens of km apart. */
  airportTag: 9,
  vor: 8,
  ndb: 10,
  /** Runway numbers: the basemap's runway lines start at z10 (tiles have no aeroway below), so half a step later. */
  runway: 10.5,
  /** The gate file is fetched from here (a 0.5 MB download, so a little before the badges draw). */
  gateLoad: 10.5,
  /** Gate groups (one badge with a range of names) draw from here. */
  gateCluster: 11,
  /** A gate on its own is named from here; groups hold up to z14 and break apart at z15. */
  gate: 14,
  /** The flight's gate is looked up, and drawn, once the map is this close. */
  gateLookup: 13,
} as const;

/** True when the map is close enough for any airport detail to draw (the button shows from here). */
export function detailInViewAt(zoom: number): boolean {
  return zoom >= Math.min(ZOOM.vor, ZOOM.ndb, ZOOM.airportTag, ZOOM.runway, ZOOM.gateCluster);
}

/** [layer, "visibility", value] for setLayoutProperty: each switch drives its own layers. */
export function airportDetailVisibilityOps(
  prefs: DetailPrefs,
): [string, "visibility", "visible" | "none"][] {
  return DETAIL_KINDS.flatMap((k) =>
    DETAIL_KIND_LAYERS[k].map((id): [string, "visibility", "visible" | "none"] => [
      id,
      "visibility",
      prefs[k] ? "visible" : "none",
    ]),
  );
}

/** How far inside the threshold the runway number sits, in metres. */
export const THRESHOLD_INSET_M = 90;
/** Runways shorter than this (gliding strips, grass) get no number: it would not fit. */
const MIN_NUMBERED_LENGTH_M = 250;
/** A gate further than this from its airport's reference point is a different airport's gate. */
export const GATE_MAX_DISTANCE_M = 3000;

type Coord = [number, number];

interface Pt<P> {
  type: "Feature";
  properties: P;
  geometry: { type: "Point"; coordinates: Coord };
}
export interface PointCollection<P> {
  type: "FeatureCollection";
  features: Pt<P>[];
}

const M_PER_DEG_LAT = 111_320;
/** A point `meters` from (lat, lon) along true heading `hdgDeg` (flat-earth; good for under 1 km). */
export function insetAlong(lat: number, lon: number, hdgDeg: number, meters: number): Coord {
  const h = hdgDeg * DEG;
  const dLat = (meters * Math.cos(h)) / M_PER_DEG_LAT;
  const dLon = (meters * Math.sin(h)) / (M_PER_DEG_LAT * Math.max(0.01, Math.cos(lat * DEG)));
  return [lon + dLon, lat + dLat];
}

/**
 * The map is always north up (rotation is off), so a number turned the way it is painted would be
 * upside down at every end facing south, west or north-west. Labels run along the runway but never
 * more than a quarter turn from upright: the result is in (-90, 90].
 */
export function uprightRotation(hdgDeg: number): number {
  const h = ((hdgDeg % 360) + 360) % 360;
  if (h > 90 && h <= 270) return h - 180;
  return h > 270 ? h - 360 : h;
}

export interface RunwayEndProps {
  ident: string;
  /** True heading of this end, degrees. */
  hdg: number;
  /** The label's rotation: along the runway, kept readable (`uprightRotation`). */
  rot: number;
}

/** One label point per runway end: the ident, `THRESHOLD_INSET_M` inside the threshold. */
export function runwayEndCollection(runways: RunwayData): PointCollection<RunwayEndProps> {
  const features: Pt<RunwayEndProps>[] = [];
  const end = (ident: string, lat: number, lon: number, hdg: number): Pt<RunwayEndProps> => ({
    type: "Feature",
    properties: { ident, hdg, rot: uprightRotation(hdg) },
    geometry: { type: "Point", coordinates: insetAlong(lat, lon, hdg, THRESHOLD_INSET_M) },
  });
  for (const rows of Object.values(runways)) {
    for (const r of rows) {
      const [leIdent, leLat, leLon, leHdg, heIdent, heLat, heLon, heHdg, length] = r;
      if (length > 0 && length < MIN_NUMBERED_LENGTH_M) continue;
      features.push(end(leIdent, leLat, leLon, leHdg), end(heIdent, heLat, heLon, heHdg));
    }
  }
  return { type: "FeatureCollection", features };
}

/**
 * "vor": VOR, VOR-DME and VORTAC (drawn from `ZOOM.vor`). "ndb": the NDB family and "tacan":
 * military TACANs, both minor for a passenger and drawn from `ZOOM.ndb`.
 */
export type NavaidKind = "vor" | "ndb" | "tacan";

export function navaidKind(type: string): NavaidKind {
  if (type.startsWith("NDB")) return "ndb";
  return type === "TACAN" ? "tacan" : "vor";
}

export function navaidCollection(
  navaids: readonly NavaidRow[],
): PointCollection<{ ident: string; kind: NavaidKind }> {
  return {
    type: "FeatureCollection",
    features: navaids.map(([ident, type, lat, lon]) => ({
      type: "Feature",
      properties: { ident, kind: navaidKind(type) },
      geometry: { type: "Point", coordinates: [lon, lat] },
    })),
  };
}

/** One point per airport with an IATA code, for the code tags. */
export function airportTagCollection(
  airports: readonly { iata: string; lat: number; lon: number }[],
): PointCollection<{ iata: string }> {
  return {
    type: "FeatureCollection",
    features: airports
      .filter((a) => a.iata && Number.isFinite(a.lat) && Number.isFinite(a.lon))
      .map((a) => ({
        type: "Feature",
        properties: { iata: a.iata },
        geometry: { type: "Point", coordinates: [a.lon, a.lat] },
      })),
  };
}

/* ---- Gates ---- */

/**
 * One spelling for a gate: upper case, no spaces or hyphens, no leading zeros in a run of digits
 * (`B 032` and `b-32` are both `B32`). A run of zeros alone stays one zero.
 */
export function normaliseGate(ref: string): string {
  return ref
    .toUpperCase()
    .replace(/[\s-]+/g, "")
    .replace(/\d+/g, (run) => run.replace(/^0+(?=\d)/, ""));
}

export interface GateCandidate {
  ref: string;
  lat: number;
  lon: number;
}

export function distanceM(aLat: number, aLon: number, bLat: number, bLon: number): number {
  return distanceKm({ lat: aLat, lon: aLon }, { lat: bLat, lon: bLon }) * 1000;
}

/**
 * The tile gate named `gate` that is nearest the airport and within `GATE_MAX_DISTANCE_M` of it.
 * Gate names repeat across airports, so a name alone never decides. No gate, no match: null.
 */
export function nearestGate(
  candidates: readonly GateCandidate[],
  gate: string | null | undefined,
  apt: { lat: number; lon: number },
  maxM = GATE_MAX_DISTANCE_M,
): GateCandidate | null {
  const want = gate ? normaliseGate(gate) : "";
  if (!want) return null;
  let best: GateCandidate | null = null;
  let bestD = Number.POSITIVE_INFINITY;
  for (const c of candidates) {
    if (!c.ref || normaliseGate(c.ref) !== want) continue;
    const d = distanceM(apt.lat, apt.lon, c.lat, c.lon);
    if (d <= maxM && d < bestD) {
      best = c;
      bestD = d;
    }
  }
  return best;
}

/** A gate to look for on the map: which airport it is at (for the 3 km test) and its name. */
export interface GateTarget {
  /** Stable text for change detection. */
  key: string;
  gate: string;
  iata: string;
  lat: number;
  lon: number;
}

/**
 * The departure and arrival gates of the one flight shown on detail. A diverted flight's arrival
 * gate belonged to the airport it no longer lands at, so it is left out.
 */
export function gateTargets(
  flight: Pick<FlightView, "origin" | "dest" | "state"> & Partial<Pick<FlightView, "divertedTo">>,
): GateTarget[] {
  const ep = resolveEndpoints(flight);
  if (!ep) return [];
  const out: GateTarget[] = [];
  const dep = flight.state.depGate?.trim();
  if (dep) {
    out.push({
      key: `${ep.originIata}:${dep}`,
      gate: dep,
      iata: ep.originIata,
      lat: ep.origin.lat,
      lon: ep.origin.lon,
    });
  }
  const arr = flight.state.arrGate?.trim();
  const diverted = flight.state.status === "diverted" && !!flight.divertedTo;
  if (arr && !diverted && ep.destIata === flight.dest.iata) {
    out.push({
      key: `${ep.destIata}:${arr}`,
      gate: arr,
      iata: ep.destIata,
      lat: ep.dest.lat,
      lon: ep.dest.lon,
    });
  }
  return out;
}

export function gateHighlightCollection(
  found: readonly { ref: string; lat: number; lon: number }[],
): PointCollection<{ ref: string }> {
  return {
    type: "FeatureCollection",
    features: found.map((g) => ({
      type: "Feature",
      properties: { ref: g.ref },
      geometry: { type: "Point", coordinates: [g.lon, g.lat] },
    })),
  };
}

/** The text before the label in a gate's own sort key (see `gateRangeKey`). */
const RANGE_SEP = "|";

/**
 * What a gate contributes to its group's range, as `sortKey|label`. The sort key orders gates the
 * way people count them (`B9` before `B10`: letters, then the first number padded, then the rest);
 * the label is the name without a leading "Gate"/"Bay"/"Stand" so a range reads `B20-B25`.
 */
export function gateRangeKey(ref: string): string {
  const label = (ref.replace(/^\s*(?:gate|bay|stand)\s+/i, "").trim() || ref.trim()).replaceAll(
    RANGE_SEP,
    "/",
  );
  const m = /^([^\d]*)(\d+)?(.*)$/.exec(label.toUpperCase().replace(/\s+/g, ""));
  const key = m ? `${m[1]}${(m[2] ?? "").padStart(6, "0")}${m[3]}` : label.toUpperCase();
  return `${key}${RANGE_SEP}${label}`;
}

/** The gate file's rows as one point per gate: `ref` is its name, `range` feeds the group badge. */
export function gateCollection(
  rows: readonly GateRow[],
): PointCollection<{ ref: string; range: string }> {
  return {
    type: "FeatureCollection",
    features: rows.map(([ref, lat, lon]) => ({
      type: "Feature",
      properties: { ref, range: gateRangeKey(ref) },
      geometry: { type: "Point", coordinates: [lon, lat] },
    })),
  };
}

/**
 * Source cluster properties: the lowest (`lo`) and highest (`hi`) gate in a group, by sort key.
 * A group reads as the range of gates it holds, never a count (a count looks like a gate number).
 */
export const GATE_CLUSTER_PROPERTIES = {
  lo: [
    ["case", ["<", ["get", "lo"], ["accumulated"]], ["get", "lo"], ["accumulated"]],
    ["get", "range"],
  ],
  hi: [
    ["case", [">", ["get", "hi"], ["accumulated"]], ["get", "hi"], ["accumulated"]],
    ["get", "range"],
  ],
} as const;

const rangeLabel = (prop: "lo" | "hi"): unknown[] => [
  "slice",
  ["get", prop],
  ["+", ["index-of", RANGE_SEP, ["get", prop]], 1],
];

/** The group badge's text: `B20-B25`, or just `B20` when the group's lowest and highest match. */
export const GATE_CLUSTER_TEXT: unknown[] = [
  "case",
  ["==", ["get", "lo"], ["get", "hi"]],
  rangeLabel("lo"),
  ["concat", rangeLabel("lo"), "-", rangeLabel("hi")],
];

/** The group badges: the source's own cluster points. */
export const GATE_CLUSTER_FILTER: unknown[] = ["has", "point_count"];

/**
 * The single-gate layer's filter: gates that are not part of a group, except the highlighted
 * ones, so the flight's own gate is not also printed small and grey under its accent marker (it
 * may still be counted in a group badge).
 */
export function gateLayerFilter(highlighted: readonly string[]): unknown[] {
  const single = ["!", ["has", "point_count"]];
  if (highlighted.length === 0) return single;
  return ["all", single, ["!", ["in", ["get", "ref"], ["literal", [...highlighted]]]]];
}

/**
 * The single-gate layer's filter for the current switches: the flight's own gate is left out of
 * the small labels only while its accent highlight is shown (`ownGate`); with the switch off the
 * label stays, so that gate does not vanish altogether.
 */
export function gateFilterFor(
  prefs: { ownGate: boolean },
  found: readonly { ref: string }[],
): unknown[] {
  return gateLayerFilter(prefs.ownGate ? found.map((g) => g.ref) : []);
}

/* ---- Layer specs ---- */

const sizeByZoom = (z1: number, s1: number, z2: number, s2: number) => [
  "interpolate",
  ["linear"],
  ["zoom"],
  z1,
  s1,
  z2,
  s2,
];

/**
 * Specs that sit under the routes. Gates come from our own clustered source (`GATE_SOURCE`), so
 * they are the same on the online and the outline map.
 *
 * Look: everything in the map's label
 * grey with the land-coloured halo, a step below the city names. Navaids are one symbol each
 * (glyph + ident), so a beacon whose ident loses a collision disappears whole instead of leaving a
 * bare ring that reads as an airport dot.
 */
export function airportLayerSpecs(p: MapPalette) {
  const navaid = (
    id: string,
    filter: unknown[],
    minzoom: number,
    icon: unknown,
    iconSize: number,
    textSize: number,
  ) => ({
    id,
    type: "symbol",
    source: NAVAID_SOURCE,
    minzoom,
    filter,
    layout: {
      "icon-image": icon,
      "icon-size": iconSize,
      "icon-allow-overlap": false,
      "text-field": ["get", "ident"],
      "text-font": [...MAP_FONT.regular],
      "text-size": textSize,
      "text-anchor": "left",
      "text-offset": [0.75, 0],
      "text-letter-spacing": 0.04,
      "text-allow-overlap": false,
      "text-optional": false,
      "icon-optional": false,
    },
    paint: {
      "icon-color": p.label,
      "icon-halo-color": p.halo,
      "icon-halo-width": 1,
      "icon-opacity": 0.8,
      "text-color": p.label,
      "text-halo-color": p.halo,
      "text-halo-width": 1.2,
      "text-opacity": 0.8,
    },
  });
  /** The yellow badge fitted round a symbol's text. */
  const yellowBadge = {
    "icon-image": BADGE_IMAGE.yellow,
    "icon-text-fit": "both",
    "icon-text-fit-padding": [1, 3, 1, 3],
    "icon-allow-overlap": false,
    "icon-optional": false,
  };
  const under: object[] = [
    {
      id: AIRPORT_LAYER.runway,
      type: "symbol",
      source: RUNWAY_SOURCE,
      minzoom: ZOOM.runway,
      layout: {
        "text-field": ["get", "ident"],
        "text-font": [...MAP_FONT.semibold],
        "text-size": ["interpolate", ["linear"], ["zoom"], ZOOM.runway, 8, 12, 9, 16, 14],
        "text-rotate": ["get", "rot"],
        "text-rotation-alignment": "map",
        "text-pitch-alignment": "map",
        "text-keep-upright": false,
        "text-allow-overlap": false,
        "text-ignore-placement": false,
        ...yellowBadge,
        "icon-rotate": ["get", "rot"],
        "icon-rotation-alignment": "map",
        "icon-pitch-alignment": "map",
      },
      paint: { "text-color": BADGE_TEXT },
    },
    navaid(AIRPORT_LAYER.vor, ["==", ["get", "kind"], "vor"], ZOOM.vor, NAVAID_IMAGE.vor, 0.75, 10),
    navaid(
      AIRPORT_LAYER.ndb,
      ["!=", ["get", "kind"], "vor"],
      ZOOM.ndb,
      ["match", ["get", "kind"], "ndb", NAVAID_IMAGE.ndb, NAVAID_IMAGE.vor],
      0.6,
      9,
    ),
    {
      id: AIRPORT_LAYER.tag,
      type: "symbol",
      source: AIRPORT_TAG_SOURCE,
      minzoom: ZOOM.airportTag,
      layout: {
        "text-field": ["get", "iata"],
        "text-font": [...MAP_FONT.semibold],
        "text-size": sizeByZoom(ZOOM.airportTag, 10, 14, 12),
        "text-letter-spacing": 0.04,
        "text-allow-overlap": false,
        "icon-image": BADGE_IMAGE.tag,
        "icon-text-fit": "both",
        "icon-text-fit-padding": [1, 4, 1, 4],
        "icon-allow-overlap": false,
        "icon-optional": false,
      },
      paint: {
        "text-color": p.labelStrong,
        "icon-color": p.aptFill,
        "icon-halo-color": p.aptRing,
        "icon-halo-width": 1,
      },
    },
    {
      // Groups of gates: one badge with the range of gate names (B20-B25), biggest first when badges collide.
      id: AIRPORT_LAYER.gateCluster,
      type: "symbol",
      source: GATE_SOURCE,
      minzoom: ZOOM.gateCluster,
      filter: GATE_CLUSTER_FILTER,
      layout: {
        "text-field": GATE_CLUSTER_TEXT,
        "text-font": [...MAP_FONT.semibold],
        "text-size": sizeByZoom(ZOOM.gateCluster, 10, 15, 13),
        "symbol-sort-key": ["-", ["get", "point_count"]],
        "text-allow-overlap": false,
        ...yellowBadge,
        "icon-text-fit-padding": [2, 4, 2, 4],
      },
      paint: { "text-color": BADGE_TEXT },
    },
    {
      id: AIRPORT_LAYER.gate,
      type: "symbol",
      source: GATE_SOURCE,
      minzoom: ZOOM.gate,
      filter: gateLayerFilter([]),
      layout: {
        "text-field": ["get", "ref"],
        "text-font": [...MAP_FONT.regular],
        "text-size": sizeByZoom(ZOOM.gate, 9, 17, 11),
        "text-allow-overlap": false,
        ...yellowBadge,
      },
      paint: { "text-color": BADGE_TEXT },
    },
  ];
  /**
   * The flight's own gate: a solid accent dot with a land-coloured rim and a bold accent label,
   * above the routes' dots, from the zoom where the terminal can be told apart (before that it
   * would sit on the airport's own dot).
   */
  const highlight: object[] = [
    {
      id: AIRPORT_LAYER.gateHlRing,
      type: "circle",
      source: GATE_HL_SOURCE,
      minzoom: ZOOM.gateLookup,
      paint: {
        "circle-radius": 5.5,
        "circle-color": p.route,
        "circle-stroke-color": p.halo,
        "circle-stroke-width": 2,
      },
    },
    {
      id: AIRPORT_LAYER.gateHlLabel,
      type: "symbol",
      source: GATE_HL_SOURCE,
      minzoom: ZOOM.gateLookup,
      layout: {
        "text-field": ["get", "ref"],
        "text-font": [...MAP_FONT.semibold],
        "text-size": 14,
        "text-anchor": "bottom",
        "text-offset": [0, -0.7],
        "text-allow-overlap": true,
        "text-ignore-placement": true,
      },
      paint: {
        "text-color": p.route,
        "text-halo-color": p.halo,
        "text-halo-width": 2,
      },
    },
  ];
  return { under, highlight };
}

/** Theme change: [layer, paint property, value] for setPaintProperty. */
export function airportPaintOps(p: MapPalette): [string, string, unknown][] {
  const ops: [string, string, unknown][] = [];
  const navaidOps = (color: string, halo: string) => {
    for (const id of [AIRPORT_LAYER.vor, AIRPORT_LAYER.ndb]) {
      ops.push([id, color, p.label], [id, halo, p.halo]);
    }
  };
  // Runway and gate numbers sit on a yellow badge in both themes: nothing to recolour.
  navaidOps("text-color", "text-halo-color");
  ops.push(
    [AIRPORT_LAYER.tag, "text-color", p.labelStrong],
    [AIRPORT_LAYER.tag, "icon-color", p.aptFill],
    [AIRPORT_LAYER.tag, "icon-halo-color", p.aptRing],
  );
  navaidOps("icon-color", "icon-halo-color");
  ops.push(
    [AIRPORT_LAYER.gateHlRing, "circle-color", p.route],
    [AIRPORT_LAYER.gateHlRing, "circle-stroke-color", p.halo],
    [AIRPORT_LAYER.gateHlLabel, "text-color", p.route],
    [AIRPORT_LAYER.gateHlLabel, "text-halo-color", p.halo],
  );
  return ops;
}

/** The id of the vector source that carries `aeroway`, from a style's layers; null if none. */
export function aerowaySourceId(
  layers: readonly { source?: string; "source-layer"?: string }[],
): string | null {
  return layers.find((l) => l["source-layer"] === "aeroway" && l.source)?.source ?? null;
}
