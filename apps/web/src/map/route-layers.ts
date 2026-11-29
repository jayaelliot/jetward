import {
  bestTime,
  type FlightView,
  greatCirclePath,
  isAirborne,
  type Phase,
  planePosition,
} from "@jetward/core";
import { inboundInAir, inboundPlane } from "../flights/inbound-plane.ts";
import { isPast, phaseOf } from "../lib/describe.ts";
import { MAP_FONT, type MapPalette } from "./basemap-style.ts";
import { type Coord, splitRouteAt } from "./geo-split.ts";
import { positionInput, resolveEndpoints } from "./route-input.ts";
import { isFreshFix, trackDrawing } from "./track-path.ts";

/*
 * Our layers on the shared map: routes as great circles, dotted where still to fly
 * and solid where flown, airport dots with their codes, and the plane. The data side is pure
 * (test/route-layers.test.ts); the layer specs are plain objects the stage adds to MapLibre.
 */

/**
 * "passport": the Passport's full-screen route map; "visa": the Where-can-I-go map.
 * Home and detail layers sit empty in both.
 */
export type StageMode = "home" | "detail" | "passport" | "visa";

export const ROUTE_SOURCE = "lf-routes";
export const APT_SOURCE = "lf-apts";
export const PLANE_SOURCE = "lf-plane";
export const PLANE_IMAGE = "lf-plane";
/** A blank square the size of an airport disc: it only reserves the disc's place for labels. */
export const APT_HIT_IMAGE = "lf-apt-hit";
export const APT_HIT_PX = 16;

export const LAYER = {
  todo: "lf-route-todo",
  gap: "lf-route-gap",
  done: "lf-route-done",
  /** Inbound focus: the remaining leg of our aircraft to our origin. */
  inbound: "lf-route-inbound",
  apt: "lf-apt",
  aptLabel: "lf-apt-label",
  aptHit: "lf-apt-hit",
  plane: "lf-plane",
} as const;

/** Home shows the next 30 days of routes, at most 8, plus anything under way. */
const HOME_WINDOW_S = 30 * 86_400;
export const HOME_MAX_ROUTES = 8;

/** Left the gate and not yet down: these always get a route on home. */
const UNDER_WAY = new Set<Phase>([
  "left_gate",
  "takeoff_due",
  "took_off_just_now",
  "took_off_minutes_ago",
  "in_air",
  "landing",
  "landing_due",
]);

function isUnderWay(f: FlightView, now: number): boolean {
  return UNDER_WAY.has(phaseOf(f, now).phase);
}

const depOf = (f: FlightView) => bestTime(f.state.times.gateDep) ?? Number.POSITIVE_INFINITY;

/** The flights the home map draws, in departure order. Cancelled flights get no route. */
export function selectHomeFlights(flights: readonly FlightView[], now: number): FlightView[] {
  const live = flights.filter((f) => isUnderWay(f, now));
  const soon = flights
    .filter(
      (f) =>
        f.state.status !== "cancelled" &&
        !isPast(f, now) &&
        !isUnderWay(f, now) &&
        depOf(f) <= now + HOME_WINDOW_S,
    )
    .sort((a, b) => depOf(a) - depOf(b))
    .slice(0, HOME_MAX_ROUTES);
  return [...live, ...soon].sort((a, b) => depOf(a) - depOf(b));
}

/** The flight the home map puts first: the one under way, else the next to leave. */
export function emphasisOf(flights: readonly FlightView[], now: number): string | null {
  return (flights.find((f) => isUnderWay(f, now)) ?? flights[0])?.id ?? null;
}

/** todo: still to fly (dotted). done: flown and seen (solid). gap: flown, not seen (dashed). */
type LineKind = "todo" | "done" | "gap" | "inbound";

interface LineFeature {
  type: "Feature";
  properties: { id: string; kind: LineKind; dim: boolean };
  geometry: { type: "LineString"; coordinates: Coord[] };
}
interface PointFeature<P> {
  type: "Feature";
  properties: P;
  geometry: { type: "Point"; coordinates: Coord };
}
/** `hollow`: the position is estimated (no fix in the last 10 min, or offline). */
interface PlaneProps {
  id: string;
  heading: number;
  hollow: boolean;
}

interface FC<F> {
  type: "FeatureCollection";
  features: F[];
}

export interface RouteData {
  lines: FC<LineFeature>;
  apts: FC<PointFeature<{ iata: string; sort: number }>>;
  planes: FC<PointFeature<PlaneProps>>;
  /** Every coordinate drawn, for the camera. */
  coords: Coord[];
  /** Changes whenever anything drawn changes (skip setData otherwise). */
  key: string;
}

const line = (id: string, kind: LineKind, dim: boolean, coords: Coord[]): LineFeature => ({
  type: "Feature",
  properties: { id, kind, dim },
  geometry: { type: "LineString", coordinates: coords },
});

/**
 * Build the GeoJSON for `flights` at `now`. `emphasis` is the flight drawn at full strength on
 * home; the others get opacity 0.5. On detail pass the one flight and its id. `inboundFocus` is
 * the id of the flight whose aircraft is in focus: while that aircraft is in the air
 * before take-off, only it and our origin are framed, with a dashed great circle between them.
 */
export function buildRouteData(
  flights: readonly FlightView[],
  now: number,
  emphasis: string | null,
  replay: { id: string; at: number } | null = null,
  inboundFocus: string | null = null,
): RouteData {
  const lines: LineFeature[] = [];
  const apts = new Map<string, PointFeature<{ iata: string; sort: number }>>();
  const planes: PointFeature<PlaneProps>[] = [];
  const coords: Coord[] = [];
  const keyParts: string[] = [];

  for (const f of flights) {
    const ep = resolveEndpoints(f);
    if (!ep) continue;
    const dim = emphasis != null && f.id !== emphasis;
    let ends: [string, Coord][];

    // A recorded path replaces the arc; without one, today's arc stays.
    const trk = trackDrawing(f, ep, now, replay?.id === f.id ? replay.at : null);
    if (trk) {
      for (const seg of trk.flown) {
        if (seg.coords.length >= 2) {
          lines.push(line(f.id, seg.kind === "gap" ? "gap" : "done", dim, seg.coords));
        }
      }
      if (trk.todo.length >= 2) lines.push(line(f.id, "todo", dim, trk.todo));
      if (trk.plane) {
        planes.push({
          type: "Feature",
          properties: {
            id: f.id,
            heading: Math.round(trk.plane.heading),
            hollow: trk.plane.hollow,
          },
          geometry: { type: "Point", coordinates: trk.plane.at },
        });
        coords.push(trk.plane.at);
      }
      coords.push(...trk.done, ...trk.todo);
      keyParts.push(`${trk.key}:${ep.originIata}-${ep.destIata}:${dim ? 1 : 0}`);
      ends = [
        [ep.originIata, trk.origin],
        [ep.destIata, trk.dest],
      ];
    } else {
      const path = greatCirclePath(ep.origin, ep.dest);
      if (path.length < 2) continue;
      let focused: Coord | null = null;
      const phase = phaseOf(f, now).phase;
      const pos = isAirborne(phase) ? planePosition(positionInput(f, ep), now) : null;
      const plane = pos && pos.source !== "arrived" ? pos : null;
      if (plane) {
        const split = splitRouteAt(path, plane);
        if (split.flown.length >= 2) lines.push(line(f.id, "done", dim, split.flown));
        if (split.rest.length >= 2) lines.push(line(f.id, "todo", dim, split.rest));
        if (split.plane) {
          const hollow = !isFreshFix(f, now);
          planes.push({
            type: "Feature",
            properties: { id: f.id, heading: Math.round(plane.headingDeg), hollow },
            geometry: { type: "Point", coordinates: split.plane },
          });
          coords.push(split.plane);
          keyParts.push(
            `${f.id}@${split.plane.map((n) => n.toFixed(3)).join(",")}${hollow ? "o" : ""}`,
          );
        }
      } else {
        lines.push(line(f.id, "todo", dim, path));
        // Before take-off: the aircraft that will fly it, where it is now.
        const inbound = inboundPlane(f, now);
        const fix = f.adsb?.lastFix;
        if (inbound && inbound.kind !== "parked" && fix) {
          const at: Coord = [fix.lon, fix.lat];
          planes.push({
            type: "Feature",
            properties: { id: f.id, heading: Math.round(fix.trackDeg ?? 0), hollow: false },
            geometry: { type: "Point", coordinates: at },
          });
          coords.push(at);
          keyParts.push(`${f.id}:in@${at.map((n) => n.toFixed(3)).join(",")}`);
          if (inboundFocus === f.id && inboundInAir(f, now)) {
            const rest = greatCirclePath({ lat: fix.lat, lon: fix.lon }, ep.origin);
            if (rest.length >= 2) {
              lines.push(line(f.id, "inbound", dim, rest));
              focused = rest[rest.length - 1] as Coord;
              keyParts.push(`${f.id}:inf`);
            }
          }
        }
      }
      // Focused on the inbound aircraft: the camera frames it and our origin, not the whole route.
      if (focused) coords.push(focused);
      else coords.push(...path);
      keyParts.push(`${f.id}:${ep.originIata}-${ep.destIata}:${dim ? 1 : 0}:${plane ? 1 : 0}`);
      ends = [
        [ep.originIata, path[0] as Coord],
        [ep.destIata, path[path.length - 1] as Coord],
      ];
    }
    for (const [iata, at] of ends) {
      // The same airport may sit at lon+360 on an unwrapped path; keep each copy it's drawn at.
      const k = `${iata}@${Math.round(at[0])}`;
      const sort = dim ? 1 : 0;
      const prev = apts.get(k);
      if (!prev || prev.properties.sort > sort) {
        apts.set(k, {
          type: "Feature",
          properties: { iata, sort },
          geometry: { type: "Point", coordinates: at },
        });
      }
    }
  }

  return {
    lines: { type: "FeatureCollection", features: lines },
    apts: { type: "FeatureCollection", features: [...apts.values()] },
    planes: { type: "FeatureCollection", features: planes },
    coords,
    key: keyParts.join("|"),
  };
}

/** Sizes that differ between home and detail. */
export function modeSizes(mode: StageMode) {
  const apt = mode === "home" ? 5 : 3.5;
  // The label collider covers the disc and its 1.5 px ring, plus 0.75 px of air on each side.
  const hit = (2 * (apt + 0.75 + 0.75)) / APT_HIT_PX;
  return mode === "home"
    ? { todo: 1.6, gap: 1.6, done: 2.6, apt, plane: 0.85, hit }
    : { todo: 2, gap: 2, done: 3, apt, plane: 1, hit };
}

const dimmed = ["case", ["get", "dim"], 0.5, 1];

/** Layer specs, bottom to top. Routes go under `beforeId` (the first label layer). */
export function routeLayerSpecs(p: MapPalette, mode: StageMode) {
  const z = modeSizes(mode);
  const routes = [
    {
      id: LAYER.todo,
      type: "line",
      source: ROUTE_SOURCE,
      filter: ["==", ["get", "kind"], "todo"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": p.routeTodo,
        "line-width": z.todo,
        "line-dasharray": [0.1, 3],
        "line-opacity": dimmed,
      },
    },
    /*
     * Flown but not seen: the accent of the solid line, as thin as the dots,
     * in short dashes. Reads as "we know it went this way" without claiming we watched it.
     */
    {
      id: LAYER.gap,
      type: "line",
      source: ROUTE_SOURCE,
      filter: ["==", ["get", "kind"], "gap"],
      layout: { "line-cap": "butt", "line-join": "round" },
      paint: {
        "line-color": p.route,
        "line-width": z.gap,
        "line-dasharray": [2.5, 2],
        "line-opacity": dimmed,
      },
    },
    /* The inbound aircraft's remaining leg: thin and dashed, in the route's accent. */
    {
      id: LAYER.inbound,
      type: "line",
      source: ROUTE_SOURCE,
      filter: ["==", ["get", "kind"], "inbound"],
      layout: { "line-cap": "butt", "line-join": "round" },
      paint: {
        "line-color": p.route,
        "line-width": z.gap,
        "line-dasharray": [2.5, 2],
        "line-opacity": dimmed,
      },
    },
    {
      id: LAYER.done,
      type: "line",
      source: ROUTE_SOURCE,
      filter: ["==", ["get", "kind"], "done"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": p.route, "line-width": z.done, "line-opacity": dimmed },
    },
  ];
  const top = [
    {
      id: LAYER.apt,
      type: "circle",
      source: APT_SOURCE,
      paint: {
        "circle-radius": z.apt,
        "circle-color": p.aptFill,
        "circle-stroke-color": p.aptRing,
        "circle-stroke-width": 1.5,
      },
    },
    {
      id: LAYER.aptLabel,
      type: "symbol",
      source: APT_SOURCE,
      layout: {
        "text-field": ["get", "iata"],
        "text-font": [...MAP_FONT.semibold],
        "text-size": 12,
        "text-variable-anchor": ["right", "left", "top", "bottom"],
        // 1 em, not 0.8: the label's box has to clear its own disc collider below.
        "text-radial-offset": 1,
        "text-justify": "auto",
        "symbol-sort-key": ["get", "sort"],
      },
      paint: {
        "text-color": p.labelStrong,
        "text-halo-color": p.halo,
        "text-halo-width": 2,
      },
    },
    /*
     * Circle layers take no part in label placement, so a code could land on a neighbour's disc
     * (AMS over LHR). This invisible icon sits above the labels, is placed first (MapLibre places
     * symbol layers top-down) and always shows, and reserves each disc's square: every code then
     * tries its four anchors around the discs, and a code with no free anchor is left out.
     */
    {
      id: LAYER.aptHit,
      type: "symbol",
      source: APT_SOURCE,
      layout: {
        "icon-image": APT_HIT_IMAGE,
        "icon-size": z.hit,
        "icon-padding": 0,
        "icon-allow-overlap": true,
        "icon-ignore-placement": false,
      },
      paint: { "icon-opacity": 0 },
    },
    {
      id: LAYER.plane,
      type: "symbol",
      source: PLANE_SOURCE,
      layout: {
        "icon-image": PLANE_IMAGE,
        "icon-size": z.plane,
        "icon-rotate": ["get", "heading"],
        "icon-rotation-alignment": "map",
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
      },
      paint: planePaint(p),
    },
  ];
  return { routes, top };
}

/**
 * The plane: filled accent with a map-coloured halo at a fresh fix; hollow (the
 * same silhouette filled with the map colour, outlined in accent by its SDF halo) at an
 * estimated position. One image, so both follow the theme and the size per mode.
 */
const HOLLOW_RING = 1.5;
export function planePaint(p: MapPalette) {
  const hollow = ["get", "hollow"];
  return {
    "icon-color": ["case", hollow, p.halo, p.route],
    "icon-halo-color": ["case", hollow, p.route, p.halo],
    "icon-halo-width": ["case", hollow, HOLLOW_RING, 2],
  };
}

/** Theme change: [layer, paint property, value] for setPaintProperty. */
export function routePaintOps(p: MapPalette): [string, string, unknown][] {
  const plane = planePaint(p);
  return [
    [LAYER.todo, "line-color", p.routeTodo],
    [LAYER.gap, "line-color", p.route],
    [LAYER.done, "line-color", p.route],
    [LAYER.apt, "circle-color", p.aptFill],
    [LAYER.apt, "circle-stroke-color", p.aptRing],
    [LAYER.aptLabel, "text-color", p.labelStrong],
    [LAYER.aptLabel, "text-halo-color", p.halo],
    [LAYER.plane, "icon-color", plane["icon-color"]],
    [LAYER.plane, "icon-halo-color", plane["icon-halo-color"]],
  ];
}
