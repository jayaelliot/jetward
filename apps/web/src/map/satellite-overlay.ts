import type { MapPalette } from "./basemap-style.ts";
import { PP } from "./passport-layers.ts";
import { LAYER, modeSizes, ROUTE_SOURCE, type StageMode } from "./route-layers.ts";

/*
 * Our own layers on imagery: the same layers as on the vector map,
 * recoloured so they read on desert, sea and snow. White airports with a dark ring, white codes with
 * a dark halo, white Passport routes on a dark casing, and the focused flight in the accent colour
 * over a white casing. Applied after the normal palette ops, and only while the Satellite style is
 * loaded (the style is rebuilt when the map style changes, so the casing layers are only added then).
 * Pure: the engine feeds the results to MapLibre.
 */

const WHITE = "#ffffff";
const DARK_RING = "rgba(0,0,0,0.55)";
const DARK_HALO = "rgba(0,0,0,0.72)";
const CASING_DARK = "rgba(0,0,0,0.35)";
/** What fills a hollow (estimated) plane: the sea behind the imagery. */
const SEA = "#0b2a4a";

/** The palette our layers use over imagery: white ink, dark halos, the accent kept. */
export function satellitePalette(p: MapPalette): MapPalette {
  return {
    ...p,
    routeTodo: WHITE,
    label: WHITE,
    labelStrong: WHITE,
    halo: DARK_HALO,
    aptFill: WHITE,
    aptRing: DARK_RING,
  };
}

/** The casing layers added under their lines while Satellite is loaded. */
export const CASE = {
  home: "lf-sat-route-case",
  [PP.route]: "lf-sat-pp-route-case",
  [PP.strand]: "lf-sat-pp-strand-case",
} as const;

/** Casing of the flown route: 2.5 px wider than the line, white at 0.9 (half as strong when dimmed). */
const caseWidth = (mode: StageMode) => modeSizes(mode).done + 2.5;

interface LineSpec {
  id: string;
  type: string;
  source: string;
  filter?: unknown;
  layout?: Record<string, unknown>;
  paint?: Record<string, unknown>;
}

/** [layer, id to insert it below] for the home casing and the Passport casings. */
export function satelliteCaseLayers(
  mode: StageMode,
  passportRoutes: readonly LineSpec[],
): { spec: Record<string, unknown>; before: string }[] {
  const out: { spec: Record<string, unknown>; before: string }[] = [
    {
      before: LAYER.done,
      spec: {
        id: CASE.home,
        type: "line",
        source: ROUTE_SOURCE,
        filter: ["==", ["get", "kind"], "done"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": WHITE,
          "line-width": caseWidth(mode),
          "line-opacity": ["case", ["get", "dim"], 0.45, 0.9],
        },
      },
    },
  ];
  for (const r of passportRoutes) {
    const id = CASE[r.id as typeof PP.route | typeof PP.strand];
    if (!id) continue;
    const paint = r.paint ?? {};
    out.push({
      before: r.id,
      spec: {
        id,
        type: "line",
        source: r.source,
        filter: r.filter,
        layout: r.layout,
        paint: {
          "line-color": CASING_DARK,
          "line-width": ["+", paint["line-width"], 2],
          "line-blur": 1,
          "line-opacity": paint["line-opacity"],
        },
      },
    });
  }
  return out;
}

/** The casing that follows a Passport route layer's visibility, if there is one. */
export function casingOf(id: string): string | null {
  if (id === PP.route) return CASE[PP.route];
  if (id === PP.strand) return CASE[PP.strand];
  return null;
}

/** The home casing's width follows the map's mode (home and detail draw their lines differently). */
export function satelliteModeOps(mode: StageMode): [string, string, unknown][] {
  return [[CASE.home, "line-width", caseWidth(mode)]];
}

/**
 * Paint changes on top of the normal ones: Passport routes white, home airport and bubble rings
 * white, the plane's ring white (its hollow estimate filled with the sea). Selection and dimming
 * stay as they are: they are expressions on width and opacity, not on colour.
 */
export function satelliteOverlayOps(p: MapPalette): [string, string, unknown][] {
  const hollow = ["get", "hollow"];
  return [
    [PP.route, "line-color", WHITE],
    [PP.strand, "line-color", WHITE],
    [PP.home, "circle-stroke-color", WHITE],
    [PP.cHome, "circle-stroke-color", WHITE],
    [PP.bubble, "circle-stroke-color", WHITE],
    [LAYER.plane, "icon-color", ["case", hollow, SEA, p.route]],
    [LAYER.plane, "icon-halo-color", ["case", hollow, p.route, WHITE]],
  ];
}
