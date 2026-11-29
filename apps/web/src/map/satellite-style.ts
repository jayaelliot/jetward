import {
  antarcticaMaskVisibility,
  LABEL_NAME,
  MAP_FONT,
  type MapPalette,
  maskIndex,
  recolourBasemap,
  type StyleLayerLike,
  type StyleLike,
} from "./basemap-style.ts";
import { NIGHT_SOURCE, NIGHT_TOTAL, nightLayer, nightSource } from "./night.ts";

/*
 * The Satellite style: imagery under the same OpenFreeMap labels and borders.
 * Built from the fetched Positron style after `recolourBasemap` has done its work, so the layer
 * ids, the local fonts and the Antarctica mask are the same ones. Everything that paints land is
 * hidden (fills, roads, water, buildings), the country borders and labels are redrawn in white with
 * a dark halo, and two raster sources go at the bottom: NASA's Blue Marble up close to zoom 4.5,
 * crossing over to EOX Sentinel-2 cloudless by zoom 6. Pure (no MapLibre import at runtime), so
 * test/map/satellite-style.test.ts can run it on the same fixture.
 */

/** NASA GIBS Blue Marble shaded relief + bathymetry: public domain, CORS `*` (checked 2026-11-13). */
export const BLUE_MARBLE_URL =
  "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg";
/** EOX Sentinel-2 cloudless 2025, CC BY-NC-SA 4.0, CORS ok (checked 2026-11-13). */
export const EOX_URL =
  "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2025_3857/default/g/{z}/{y}/{x}.jpg";

export const SAT = {
  bmSource: "lf-bm",
  bmLayer: "lf-bm",
  eoxSource: "lf-eox",
  eoxLayer: "lf-eox",
  /** The sea colour behind the imagery, until a tile arrives. */
  sea: "#0b2a4a",
  /** Where EOX fades in: transparent at 4.5, opaque at 6. */
  eoxFrom: 4.5,
  eoxTo: 6,
} as const;

/** What MapCredit adds in Satellite. */
export const SATELLITE_ATTRIBUTIONS = [
  "EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2025)",
  "NASA GIBS Blue Marble",
] as const;

const WHITE = "#ffffff";
const BORDER = "rgba(255,255,255,0.45)";
const HALO = "rgba(0,0,0,0.72)";
const OCEAN_TEXT = "#a8d8ff";

/** The raster layers' brightness ceiling: a touch under full in the dark theme. */
export const eoxBrightness = (dark: boolean) => (dark ? 0.95 : 1);

/** Layers we keep from Positron, and how they are redrawn. Everything else is hidden. */
const BOUNDARIES = ["boundary_2", "boundary_disputed"];
const COUNTRY_LABEL = /^label_country_[123]$/;
const CITY_LABELS = ["label_city", "label_city_capital"];
const OCEAN_LABEL = "water_name_point_label";

const zoomRamp = (...stops: number[]) => ["interpolate", ["linear"], ["zoom"], ...stops];

/** Positron's own filter and one more condition, as expressions. */
function andFilter(filter: unknown, extra: unknown): unknown {
  if (filter == null) return extra;
  return ["all", filter, extra];
}

function hide(layer: StyleLayerLike): StyleLayerLike {
  return { ...layer, layout: { ...(layer.layout ?? {}), visibility: "none" } };
}

function redraw(layer: StyleLayerLike): StyleLayerLike {
  const visible = { visibility: "visible" };
  const { id } = layer;
  if (BOUNDARIES.includes(id) && layer.type === "line") {
    return {
      ...layer,
      layout: { ...(layer.layout ?? {}), ...visible },
      paint: {
        "line-color": BORDER,
        "line-width": zoomRamp(1, 0.5, 6, 1.1),
        ...(id === "boundary_disputed" ? { "line-dasharray": [2, 2] } : {}),
      },
    };
  }
  if (COUNTRY_LABEL.test(id) && layer.type === "symbol") {
    return {
      ...layer,
      layout: {
        ...(layer.layout ?? {}),
        ...visible,
        "text-font": [...MAP_FONT.regular],
        "text-field": LABEL_NAME,
        "text-transform": "uppercase",
        "text-letter-spacing": 0.1,
        "text-max-width": 7,
        "text-size": zoomRamp(1, 9.5, 5, 13),
      },
      paint: {
        "text-color": WHITE,
        "text-halo-color": HALO,
        "text-halo-width": 1.2,
        "text-opacity": 0.9,
      },
    };
  }
  if (CITY_LABELS.includes(id) && layer.type === "symbol") {
    return {
      ...layer,
      minzoom: Math.max(layer.minzoom ?? 0, 3.2),
      layout: {
        ...(layer.layout ?? {}),
        ...visible,
        "text-font": [...MAP_FONT.semibold],
        "text-field": LABEL_NAME,
        "text-size": zoomRamp(3, 11, 7, 15),
        "symbol-sort-key": ["get", "rank"],
      },
      paint: { "text-color": WHITE, "text-halo-color": HALO, "text-halo-width": 1.3 },
    };
  }
  if (id === OCEAN_LABEL && layer.type === "symbol") {
    return {
      ...layer,
      maxzoom: 5,
      filter: andFilter(layer.filter, ["==", ["get", "class"], "ocean"]),
      layout: {
        ...(layer.layout ?? {}),
        ...visible,
        "text-font": [...MAP_FONT.regular],
        "text-field": LABEL_NAME,
        "text-size": 11,
        "text-letter-spacing": 0.08,
        "text-max-width": 6,
      },
      paint: {
        "text-color": OCEAN_TEXT,
        "text-halo-color": HALO,
        "text-halo-width": 1,
        "text-opacity": 0.8,
      },
    };
  }
  return hide(layer);
}

/** The imagery layers, bottom first: Blue Marble everywhere, EOX over it from zoom 4.5. */
export function imageryLayers(dark: boolean): StyleLayerLike[] {
  return [
    {
      id: SAT.bmLayer,
      type: "raster",
      source: SAT.bmSource,
      paint: { "raster-saturation": 0.05, "raster-fade-duration": 0 },
    },
    {
      id: SAT.eoxLayer,
      type: "raster",
      source: SAT.eoxSource,
      minzoom: SAT.eoxFrom,
      paint: {
        "raster-opacity": zoomRamp(SAT.eoxFrom, 0, SAT.eoxTo, 1),
        "raster-saturation": 0.04,
        "raster-contrast": 0.08,
        "raster-brightness-max": eoxBrightness(dark),
        "raster-fade-duration": 0,
      },
    },
  ];
}

export function imagerySources() {
  return {
    [SAT.bmSource]: {
      type: "raster",
      tiles: [BLUE_MARBLE_URL],
      tileSize: 256,
      maxzoom: 8,
    },
    [SAT.eoxSource]: {
      type: "raster",
      tiles: [EOX_URL],
      tileSize: 256,
      maxzoom: 14,
    },
  };
}

/**
 * Rewrite a fetched Positron style as the Satellite style. `now` sets the night side drawn when
 * the style loads (the stage refreshes it every five minutes). Returns a new object.
 */
export function satelliteBasemap<T extends StyleLike>(
  style: T,
  p: MapPalette,
  opts: { dark: boolean; now: Date | number },
): T {
  const base = recolourBasemap(style, p);
  // Drop what recolourBasemap kept as land: only the borders and labels above are redrawn.
  const redrawn = base.layers.map((layer): StyleLayerLike => {
    if (layer.type === "background") {
      return { ...layer, paint: { "background-color": SAT.sea } };
    }
    if (layer.id.startsWith("lf-")) {
      // Our Antarctica mask stays in the list but is off: the imagery keeps its ice.
      const [, , visibility] = antarcticaMaskVisibility(false);
      return layer.id === "lf-antarctica-mask"
        ? { ...layer, layout: { ...(layer.layout ?? {}), visibility } }
        : layer;
    }
    return redraw(layer);
  });
  const layers = [...redrawn];
  // The imagery goes straight over the background, under everything else.
  const bg = layers.findIndex((l) => l.type === "background");
  layers.splice(bg + 1, 0, ...imageryLayers(opts.dark));
  // The night side: over the imagery, under the first border or label.
  const at = maskIndex(layers);
  layers.splice(at, 0, nightLayer(NIGHT_TOTAL.satellite) as unknown as StyleLayerLike);
  const used = new Set(
    layers
      .filter((l) => l.layout?.visibility !== "none" && l.source)
      .map((l) => l.source as string),
  );
  // The gate layers of the airport detail look up their vector source among the hidden layers too.
  for (const l of layers) {
    if (l["source-layer"] === "aeroway" && l.source) used.add(l.source);
  }
  const keep = Object.fromEntries(
    Object.entries(base.sources).filter(([id]) => used.has(id) || id.startsWith("lf-")),
  );
  const sources = {
    ...keep,
    ...imagerySources(),
    [NIGHT_SOURCE]: nightSource(opts.now),
  };
  return { ...base, sources, layers } as unknown as T;
}

/** Theme change in Satellite: only the brightness ceiling moves; the globe stays the same. */
export function satelliteThemeOps(dark: boolean): [string, string, number][] {
  return [[SAT.eoxLayer, "raster-brightness-max", eoxBrightness(dark)]];
}
