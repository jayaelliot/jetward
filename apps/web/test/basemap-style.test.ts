import { describe, expect, it } from "vitest";
import {
  basemapPaint,
  firstSymbolLayerId,
  type MapPalette,
  recolourBasemap,
  type StyleLike,
} from "../src/map/basemap-style.ts";
import fixture from "./fixtures/positron-trimmed.json";

/* A trimmed copy of OpenFreeMap Positron (ids, source-layers, zooms, colour keys) as fetched on
 * 2026-11-08, so a renamed upstream layer shows up here. */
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

const out = recolourBasemap(style, P);
const layer = (id: string) => {
  const l = out.layers.find((x) => x.id === id);
  if (!l) throw new Error(`missing ${id}`);
  return l;
};
const visible = out.layers.filter((l) => l.layout?.visibility !== "none").map((l) => l.id);

describe("recolourBasemap", () => {
  it("drops the glyph server and the sprite (local labels)", () => {
    expect(out.glyphs).toBeUndefined();
    expect(out.sprite).toBeUndefined();
    expect(style.glyphs).toBeDefined(); // the input is not mutated
  });

  it("keeps exactly the layers the spec lists", () => {
    expect(visible.sort()).toEqual(
      [
        "background",
        "water",
        "waterway",
        "aeroway-taxiway",
        "aeroway-area",
        "aeroway-runway",
        "highway_major_inner",
        "highway_motorway_inner",
        "highway_motorway_bridge_inner",
        "boundary_2",
        "boundary_disputed",
        "label_city",
        "label_city_capital",
        "label_country_3",
        "label_country_2",
        "label_country_1",
        "lf-antarctica-mask", // ours, see test/map/antarctica-mask.test.ts
      ].sort(),
    );
  });

  it("recolours land, sea and lines from the tokens", () => {
    expect(layer("background").paint).toEqual({ "background-color": P.land });
    expect(layer("water").paint).toMatchObject({ "fill-color": P.sea, "fill-antialias": false });
    expect(layer("waterway").paint?.["line-color"]).toBe(P.sea);
    expect(layer("highway_motorway_inner").paint?.["line-color"]).toBe(P.line);
    expect(layer("boundary_2").paint?.["line-width"]).toEqual([
      "interpolate",
      ["linear"],
      ["zoom"],
      2,
      0.6,
      6,
      1.2,
    ]);
    expect(layer("boundary_disputed").paint?.["line-dasharray"]).toEqual([2, 2]);
  });

  it("never keeps an upstream colour or opacity on a kept layer", () => {
    const ours = new Set(Object.values(P));
    for (const id of visible) {
      for (const [k, v] of Object.entries(layer(id).paint ?? {})) {
        if (/color$/.test(k)) expect(ours.has(v as string), `${id} ${k}`).toBe(true);
        expect(k.endsWith("opacity"), `${id} ${k}`).toBe(false);
      }
    }
  });

  it("raises minzooms to the spec's", () => {
    expect(layer("waterway").minzoom).toBe(6);
    expect(layer("highway_major_inner").minzoom).toBe(11); // Positron's 11 already exceeds 7
    expect(layer("highway_motorway_inner").minzoom).toBe(7);
    expect(layer("aeroway-area").minzoom).toBe(10);
    expect(layer("aeroway-runway").minzoom).toBe(10); // lowered from Positron's 11: tiles have aeroway from z10
    expect(layer("aeroway-taxiway").minzoom).toBe(12);
    expect(layer("label_city").minzoom).toBe(3);
  });

  it("labels use local system fonts with token colours and a 1.2 halo", () => {
    expect(layer("label_country_1").layout?.["text-font"]).toEqual([
      "SF Pro Text Semibold",
      "system-ui",
    ]);
    expect(layer("label_city").layout?.["text-font"]).toEqual(["SF Pro Text Regular", "system-ui"]);
    expect(layer("label_city").paint).toMatchObject({
      "text-color": P.label,
      "text-halo-color": P.halo,
      "text-halo-width": 1.2,
    });
  });

  it("hides layers it doesn't recognise, and those whose source-layer moved", () => {
    const oddStyle: StyleLike = {
      version: 8,
      sources: { openmaptiles: {} },
      layers: [
        { id: "brand_new_layer", type: "fill", source: "openmaptiles", "source-layer": "x" },
        { id: "water", type: "fill", source: "openmaptiles", "source-layer": "ocean" },
      ],
    };
    const odd = recolourBasemap(oddStyle, P);
    const upstream = odd.layers.filter((l) => !l.id.startsWith("lf-"));
    expect(upstream.every((l) => l.layout?.visibility === "none")).toBe(true);
  });

  it("drops sources no visible layer reads", () => {
    expect(Object.keys(out.sources)).toEqual(["openmaptiles", "lf-antarctica"]);
  });

  it("returns the paint again for a theme change, null for hidden layers", () => {
    expect(basemapPaint(layer("water"), P)).toMatchObject({ "fill-color": P.sea });
    expect(basemapPaint(layer("building"), P)).toBeNull();
  });

  it("finds the first label layer to put routes under", () => {
    expect(firstSymbolLayerId(out)).toBe("waterway_line_label");
  });
});
