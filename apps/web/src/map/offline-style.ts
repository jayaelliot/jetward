import type { StyleSpecification } from "maplibre-gl";
import type { MapPalette } from "./basemap-style.ts";

/**
 * The offline world map. A MapLibre style with no tiles and no fonts: land polygons from
 * Natural Earth 110m (public domain, https://www.naturalearthdata.com/about/terms-of-use/),
 * bundled as /map/land-110m.json (see apps/web/scripts/map-build-land.mjs) and precached by the
 * service worker, plus a 15 degree graticule so the map still reads as a map.
 */
export interface OfflinePalette {
  ocean: string;
  land: string;
  coast: string;
  grid: string;
}

/** The outline map in the home-map tokens: sea, land, coast in --map-line, --map-grid. */
export function offlinePaletteFrom(p: MapPalette): OfflinePalette {
  return { ocean: p.sea, land: p.land, coast: p.line, grid: p.grid };
}

/** Theme change without a reload: [layer, paint property, value] for `setPaintProperty`. */
export function offlinePaintOps(p: OfflinePalette): [string, string, string][] {
  return [
    ["ocean", "background-color", p.ocean],
    ["graticule", "line-color", p.grid],
    ["land", "fill-color", p.land],
    ["coast", "line-color", p.coast],
    [ANTARCTICA_LAND, "fill-color", p.land],
    [ANTARCTICA_COAST, "line-color", p.coast],
  ];
}

/** The Antarctic land of the outline globe (drawn on globes only; flat maps leave it out). */
export const ANTARCTICA_LAND = "antarctica";
export const ANTARCTICA_COAST = "antarctica-coast";

/** Attribution for the outline map (MapCredit). */
export const OFFLINE_ATTRIBUTION = "Natural Earth";

function graticule(stepDeg: number) {
  const lines: [number, number][][] = [];
  for (let lon = -180; lon <= 180; lon += stepDeg) {
    lines.push([
      [lon, -85],
      [lon, 85],
    ]);
  }
  for (let lat = -75; lat <= 75; lat += stepDeg) {
    lines.push([
      [-180, lat],
      [180, lat],
    ]);
  }
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: { type: "MultiLineString", coordinates: lines },
      },
    ],
  };
}

/** `antarcticaUrl`: the globe's Antarctic polygons (land-aq-110m.json); a flat map passes none. */
export function offlineStyle(
  landUrl: string,
  p: OfflinePalette,
  antarcticaUrl?: string,
): StyleSpecification {
  const aq = antarcticaUrl !== undefined;
  return {
    version: 8,
    name: "jetward-offline",
    sources: {
      land: {
        type: "geojson",
        data: landUrl,
        attribution: "Land: Natural Earth (public domain)",
      },
      graticule: { type: "geojson", data: graticule(15) },
      ...(aq ? { antarctica: { type: "geojson" as const, data: antarcticaUrl } } : {}),
    },
    layers: [
      { id: "ocean", type: "background", paint: { "background-color": p.ocean } },
      {
        id: "graticule",
        type: "line",
        source: "graticule",
        paint: { "line-color": p.grid, "line-width": 0.6 },
      },
      { id: "land", type: "fill", source: "land", paint: { "fill-color": p.land } },
      // Under the coast, so the night side (inserted before "coast") covers it too.
      ...(aq
        ? [
            {
              id: ANTARCTICA_LAND,
              type: "fill" as const,
              source: "antarctica",
              paint: { "fill-color": p.land },
            },
          ]
        : []),
      {
        id: "coast",
        type: "line",
        source: "land",
        paint: { "line-color": p.coast, "line-width": 0.75 },
      },
      ...(aq
        ? [
            {
              id: ANTARCTICA_COAST,
              type: "line" as const,
              source: "antarctica",
              paint: { "line-color": p.coast, "line-width": 0.75 },
            },
          ]
        : []),
    ],
  };
}
