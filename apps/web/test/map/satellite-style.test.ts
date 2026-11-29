import { describe, expect, it } from "vitest";
import {
  ANTARCTICA_MASK,
  type MapPalette,
  type StyleLayerLike,
  type StyleLike,
} from "../../src/map/basemap-style.ts";
import { NIGHT_LAYER, NIGHT_SOURCE, NIGHT_TOTAL } from "../../src/map/night.ts";
import { PP, passportLayerSpecs } from "../../src/map/passport-layers.ts";
import { LAYER } from "../../src/map/route-layers.ts";
import {
  CASE,
  casingOf,
  satelliteCaseLayers,
  satelliteModeOps,
  satelliteOverlayOps,
  satellitePalette,
} from "../../src/map/satellite-overlay.ts";
import {
  BLUE_MARBLE_URL,
  EOX_URL,
  SAT,
  SATELLITE_ATTRIBUTIONS,
  satelliteBasemap,
  satelliteThemeOps,
} from "../../src/map/satellite-style.ts";
import fixture from "../fixtures/positron-trimmed.json";

/* The Satellite style: imagery under the OpenFreeMap borders and labels, built on the
 * same trimmed Positron fixture as test/basemap-style.test.ts. */

const style = fixture as unknown as StyleLike;
const P: MapPalette = {
  sea: "#e2e6eb",
  land: "#fafafa",
  line: "#cbd0d6",
  grid: "rgba(28, 28, 30, 0.060)",
  label: "#636366",
  labelStrong: "#1c1c1e",
  halo: "#fafafa",
  route: "#007aff",
  routeTodo: "#76767a",
  aptFill: "#ffffff",
  aptRing: "#1c1c1e",
};
const NOW = Date.UTC(2026, 10, 13, 15);
const out = satelliteBasemap(style, P, { dark: true, now: NOW });
const light = satelliteBasemap(style, P, { dark: false, now: NOW });
const ids = out.layers.map((l) => l.id);
const layer = (id: string, from: StyleLike = out): StyleLayerLike => {
  const l = from.layers.find((x) => x.id === id);
  if (!l) throw new Error(`missing ${id}`);
  return l;
};
const visible = (l: StyleLayerLike) => l.layout?.visibility !== "none";
const theirs = out.layers.filter((l) => !l.id.startsWith("lf-"));
const source = (id: string) => out.sources[id] as Record<string, unknown>;

describe("the imagery sources", () => {
  it("has NASA Blue Marble (z8, 256 px) and EOX Sentinel-2 cloudless 2025 (z14, 256 px)", () => {
    expect(source(SAT.bmSource)).toEqual({
      type: "raster",
      tiles: [
        "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg",
      ],
      tileSize: 256,
      maxzoom: 8,
    });
    expect(source(SAT.eoxSource)).toEqual({
      type: "raster",
      tiles: [
        "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2025_3857/default/g/{z}/{y}/{x}.jpg",
      ],
      tileSize: 256,
      maxzoom: 14,
    });
    expect(BLUE_MARBLE_URL).toContain("BlueMarble_ShadedRelief_Bathymetry");
    expect(EOX_URL).toContain("s2cloudless-2025_3857");
  });

  it("keeps the vector source for the labels, drops the raster hillshade and adds the night source", () => {
    expect(out.sources.openmaptiles).toBeDefined();
    expect(out.sources.ne2_shaded).toBeUndefined();
    const night = source(NIGHT_SOURCE) as { data: { features: unknown[] } };
    expect(night.data.features).toHaveLength(13);
  });

  it("does not change the style it was given", () => {
    expect(style.glyphs).toBeDefined();
    expect(style.sources.ne2_shaded).toBeDefined();
    expect(style.layers.some((l) => l.id.startsWith("lf-"))).toBe(false);
  });

  it("drops the glyph server and the sprite, like the Map style (local fonts)", () => {
    expect(out.glyphs).toBeUndefined();
    expect(out.sprite).toBeUndefined();
  });
});

describe("the imagery layers", () => {
  it("puts Blue Marble down with its saturation and no fade", () => {
    const bm = layer(SAT.bmLayer);
    expect(bm.type).toBe("raster");
    expect(bm.source).toBe(SAT.bmSource);
    expect(bm.paint).toMatchObject({ "raster-saturation": 0.05, "raster-fade-duration": 0 });
  });

  it("crosses over to EOX between zoom 4.5 and 6", () => {
    const eox = layer(SAT.eoxLayer);
    expect(eox.source).toBe(SAT.eoxSource);
    expect(eox.minzoom).toBe(4.5);
    expect(eox.paint?.["raster-opacity"]).toEqual([
      "interpolate",
      ["linear"],
      ["zoom"],
      4.5,
      0,
      6,
      1,
    ]);
    expect(eox.paint).toMatchObject({
      "raster-saturation": 0.04,
      "raster-contrast": 0.08,
      "raster-fade-duration": 0,
    });
  });

  it("caps EOX's brightness at 0.95 in the dark theme and 1 in the light one", () => {
    expect(layer(SAT.eoxLayer).paint?.["raster-brightness-max"]).toBe(0.95);
    expect(layer(SAT.eoxLayer, light).paint?.["raster-brightness-max"]).toBe(1);
    expect(satelliteThemeOps(true)).toEqual([[SAT.eoxLayer, "raster-brightness-max", 0.95]]);
    expect(satelliteThemeOps(false)).toEqual([[SAT.eoxLayer, "raster-brightness-max", 1]]);
  });

  it("keeps the same imagery in both themes", () => {
    const strip = (s: StyleLike) =>
      s.layers.map((l) => (l.id === SAT.eoxLayer ? { ...l, paint: {} } : l));
    expect(strip(out)).toEqual(strip(light));
  });

  it("has a deep blue sea behind the imagery", () => {
    expect(layer("background").paint).toEqual({ "background-color": "#0b2a4a" });
  });
});

describe("what stays of the vector style", () => {
  it("hides every fill and every road (only ours, the night side, draws a fill)", () => {
    for (const l of theirs.filter((x) => x.type === "fill")) expect(visible(l)).toBe(false);
    for (const l of theirs.filter((x) => x["source-layer"] === "transportation")) {
      expect(visible(l)).toBe(false);
    }
    for (const id of ["water", "park", "landcover_glacier", "landuse_residential", "building"]) {
      expect(visible(layer(id))).toBe(false);
    }
  });

  it("shows only the country borders, the labels and our own layers", () => {
    const shown = theirs.filter(visible).map((l) => l.id);
    expect(shown.sort()).toEqual(
      [
        "background",
        "boundary_2",
        "boundary_disputed",
        "label_city",
        "label_city_capital",
        "label_country_1",
        "label_country_2",
        "label_country_3",
        "water_name_point_label",
      ].sort(),
    );
  });

  it("hides the Antarctica mask: the imagery keeps its ice", () => {
    expect(layer(ANTARCTICA_MASK).layout?.visibility).toBe("none");
  });

  it("draws borders thin and white at 45%", () => {
    const b = layer("boundary_2");
    expect(b.paint?.["line-color"]).toBe("rgba(255,255,255,0.45)");
    expect(b.paint?.["line-width"]).toEqual(["interpolate", ["linear"], ["zoom"], 1, 0.5, 6, 1.1]);
  });

  it("draws labels white with a dark halo, in the local fonts", () => {
    for (const id of ["label_country_1", "label_country_2", "label_country_3"]) {
      const l = layer(id);
      expect(l.paint).toMatchObject({
        "text-color": "#ffffff",
        "text-halo-color": "rgba(0,0,0,0.72)",
        "text-halo-width": 1.2,
      });
      expect(l.layout).toMatchObject({
        "text-transform": "uppercase",
        "text-letter-spacing": 0.1,
        "text-font": ["SF Pro Text Regular", "system-ui"],
        "text-size": ["interpolate", ["linear"], ["zoom"], 1, 9.5, 5, 13],
      });
    }
    for (const id of ["label_city", "label_city_capital"]) {
      const l = layer(id);
      expect(l.paint).toMatchObject({
        "text-color": "#ffffff",
        "text-halo-color": "rgba(0,0,0,0.72)",
        "text-halo-width": 1.3,
      });
      expect(l.layout?.["text-font"]).toEqual(["SF Pro Text Semibold", "system-ui"]);
      expect(l.minzoom).toBeGreaterThanOrEqual(3.2);
    }
  });

  it("tints ocean names light blue, and only on the ocean class", () => {
    const o = layer("water_name_point_label");
    expect(visible(o)).toBe(true);
    expect(o.paint?.["text-color"]).toBe("#a8d8ff");
    expect(o.maxzoom).toBe(5);
    expect(JSON.stringify(o.filter)).toContain('"ocean"');
    // The line labels of rivers and straits stay hidden.
    expect(visible(layer("water_name_line_label"))).toBe(false);
  });
});

describe("layer order", () => {
  it("is background < Blue Marble < EOX < night < borders < labels", () => {
    const at = (id: string) => ids.indexOf(id);
    expect(at("background")).toBeLessThan(at(SAT.bmLayer));
    expect(at(SAT.bmLayer)).toBeLessThan(at(SAT.eoxLayer));
    expect(at(SAT.eoxLayer)).toBeLessThan(at(NIGHT_LAYER));
    expect(at(NIGHT_LAYER)).toBeLessThan(at("boundary_2"));
    expect(at("boundary_2")).toBeLessThan(at("label_country_1"));
    expect(at(NIGHT_LAYER)).toBeLessThan(at("label_city"));
    // The imagery is under every vector layer, hidden or not.
    const firstVector = ids.findIndex(
      (id) => style.layers.some((l) => l.id === id) && id !== "background",
    );
    expect(at(SAT.eoxLayer)).toBeLessThan(firstVector);
  });

  it("has the night layer as the one fill of ours that draws", () => {
    const night = layer(NIGHT_LAYER);
    expect(night.type).toBe("fill");
    expect(night.paint).toMatchObject({ "fill-color": "#000814", "fill-antialias": false });
    // Satellite total over thirteen bands.
    const per = night.paint?.["fill-opacity"] as number;
    expect(1 - (1 - per) ** 13).toBeCloseTo(NIGHT_TOTAL.satellite, 6);
  });
});

describe("credits", () => {
  it("names EOX and NASA GIBS", () => {
    expect(SATELLITE_ATTRIBUTIONS[0]).toBe(
      "EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2025)",
    );
    expect(SATELLITE_ATTRIBUTIONS[1]).toBe("NASA GIBS Blue Marble");
  });
});

describe("our layers on imagery", () => {
  it("wears white ink and dark halos, and keeps the accent", () => {
    const p = satellitePalette(P);
    expect(p).toMatchObject({
      routeTodo: "#ffffff",
      label: "#ffffff",
      labelStrong: "#ffffff",
      halo: "rgba(0,0,0,0.72)",
      aptFill: "#ffffff",
      aptRing: "rgba(0,0,0,0.55)",
      route: "#007aff",
    });
  });

  it("puts a white casing at 0.9 under the flown route, 2.5 px wider than the line", () => {
    const routes = passportLayerSpecs(P).routes;
    const cases = satelliteCaseLayers("detail", routes);
    const home = cases.find((c) => c.spec.id === CASE.home);
    expect(home?.before).toBe(LAYER.done);
    expect(home?.spec.paint).toMatchObject({ "line-color": "#ffffff", "line-width": 5.5 });
    expect(satelliteModeOps("home")).toEqual([[CASE.home, "line-width", 5.1]]);
    expect(JSON.stringify(home?.spec.paint)).toContain("0.9");
  });

  it("puts a dark casing under each Passport route, 2 px wider, blurred, with the route's own opacity", () => {
    const routes = passportLayerSpecs(P).routes;
    const cases = satelliteCaseLayers("passport", routes);
    for (const id of [PP.route, PP.strand]) {
      const spec = routes.find((r) => r.id === id);
      const c = cases.find((x) => x.before === id);
      expect(c?.spec.id).toBe(casingOf(id));
      expect(c?.spec.paint).toMatchObject({
        "line-color": "rgba(0,0,0,0.35)",
        "line-blur": 1,
        "line-width": ["+", spec?.paint?.["line-width"], 2],
        "line-opacity": spec?.paint?.["line-opacity"],
      });
      expect(c?.spec.layout).toEqual(spec?.layout);
    }
    expect(casingOf(PP.apt)).toBeNull();
  });

  it("paints Passport routes white and rings the home airport, bubbles and plane in white", () => {
    const ops = Object.fromEntries(
      satelliteOverlayOps(P).map(([id, prop, value]) => [`${id}/${prop}`, value]),
    );
    expect(ops[`${PP.route}/line-color`]).toBe("#ffffff");
    expect(ops[`${PP.strand}/line-color`]).toBe("#ffffff");
    expect(ops[`${PP.home}/circle-stroke-color`]).toBe("#ffffff");
    expect(ops[`${PP.bubble}/circle-stroke-color`]).toBe("#ffffff");
    expect(JSON.stringify(ops[`${LAYER.plane}/icon-halo-color`])).toContain("#ffffff");
  });
});
