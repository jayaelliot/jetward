import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ANTARCTICA_MASK,
  ANTARCTICA_SOURCE,
  antarcticaMaskPaintOps,
  antarcticaMaskVisibility,
  type MapPalette,
  recolourBasemap,
  type StyleLike,
  withAntarcticaMask,
} from "../../src/map/basemap-style.ts";
import { offlineStyle } from "../../src/map/offline-style.ts";
import fixture from "../fixtures/positron-trimmed.json";

/* No Antarctica on the stage: the online style gets our own sea-coloured mask, the outline
 * map's bundled land file has no Antarctic polygons at all. */

const LIGHT: MapPalette = {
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
const DARK: MapPalette = { ...LIGHT, sea: "#0b0d10", land: "#16191d" };

const style = fixture as unknown as StyleLike;

describe("the Antarctica mask on the online style", () => {
  for (const [theme, p] of [
    ["light", LIGHT],
    ["dark", DARK],
  ] as const) {
    it(`is a sea-coloured fill with no antialias seam (${theme})`, () => {
      const out = recolourBasemap(style, p);
      const mask = out.layers.find((l) => l.id === ANTARCTICA_MASK);
      expect(mask).toMatchObject({
        type: "fill",
        source: ANTARCTICA_SOURCE,
        paint: { "fill-color": p.sea, "fill-antialias": false },
      });
      expect(mask?.layout?.visibility).toBe("visible");
      expect(mask?.paint).not.toHaveProperty("fill-outline-color");
    });
  }

  it("sits above every fill the style draws and below the first boundary or symbol layer", () => {
    const out = recolourBasemap(style, LIGHT);
    const ids = out.layers.map((l) => l.id);
    const at = ids.indexOf(ANTARCTICA_MASK);
    expect(at).toBeGreaterThan(-1);
    const drawn = out.layers.filter((l) => l.layout?.visibility !== "none");
    const maskPos = drawn.findIndex((l) => l.id === ANTARCTICA_MASK);
    for (const l of drawn.slice(0, maskPos)) {
      expect(l.type === "line" && l["source-layer"] === "boundary", l.id).toBe(false);
      expect(l.type, l.id).not.toBe("symbol");
    }
    for (const l of drawn.filter(
      (x) => x.id !== ANTARCTICA_MASK && (x.type === "fill" || x.type === "background"),
    )) {
      expect(ids.indexOf(l.id), l.id).toBeLessThan(at);
    }
    // Every fill of the upstream style, hidden ones included (land, landcover, landuse, water).
    for (const l of out.layers.filter((x) => x.type === "fill" && x.id !== ANTARCTICA_MASK)) {
      expect(ids.indexOf(l.id), l.id).toBeLessThan(at);
    }
    const firstTop = out.layers.findIndex(
      (l) =>
        l.layout?.visibility !== "none" &&
        (l.type === "symbol" || l["source-layer"] === "boundary"),
    );
    expect(at).toBeLessThan(firstTop);
  });

  it("owns a GeoJSON polygon over lon -180..180, lat -90..-60 and keeps its source", () => {
    const out = recolourBasemap(style, LIGHT);
    const src = out.sources[ANTARCTICA_SOURCE] as {
      type: string;
      data: { geometry: { type: string; coordinates: number[][][] } };
    };
    expect(src.type).toBe("geojson");
    expect(src.data.geometry.type).toBe("Polygon");
    const ring = src.data.geometry.coordinates[0] as number[][];
    expect(Math.min(...ring.map((c) => c[0] as number))).toBe(-180);
    expect(Math.max(...ring.map((c) => c[0] as number))).toBe(180);
    expect(Math.min(...ring.map((c) => c[1] as number))).toBe(-90);
    expect(Math.max(...ring.map((c) => c[1] as number))).toBe(-60); // South Georgia (54 S) stays
    expect(ring[0]).toEqual(ring[ring.length - 1]);
  });

  it("repaints from the palette on a theme change and can be switched off", () => {
    expect(antarcticaMaskPaintOps(LIGHT)).toEqual([[ANTARCTICA_MASK, "fill-color", LIGHT.sea]]);
    expect(antarcticaMaskPaintOps(DARK)).toEqual([[ANTARCTICA_MASK, "fill-color", DARK.sea]]);
    expect(antarcticaMaskVisibility(false)).toEqual([ANTARCTICA_MASK, "visibility", "none"]);
    expect(antarcticaMaskVisibility(true)).toEqual([ANTARCTICA_MASK, "visibility", "visible"]);
  });
});

describe("the outline map leaves Antarctica out", () => {
  const land = JSON.parse(
    readFileSync(new URL("../../public/map/land-110m.json", import.meta.url), "utf8"),
  ) as { features: { geometry: { coordinates: number[][][][] } }[] };
  const lats = land.features.flatMap((f) =>
    f.geometry.coordinates.flatMap((poly) =>
      poly.flatMap((ring) => ring.map((c) => c[1] as number)),
    ),
  );

  it("ships no land south of the Antarctic Treaty line, but keeps Tierra del Fuego", () => {
    expect(Math.min(...lats)).toBeGreaterThan(-60);
    expect(Math.min(...lats)).toBeLessThan(-52);
    expect(land.features.length).toBeGreaterThan(100);
  });

  it("draws that land file, and nothing is added for the pole", () => {
    const s = offlineStyle("/map/land-110m.json", {
      ocean: LIGHT.sea,
      land: LIGHT.land,
      coast: LIGHT.line,
      grid: LIGHT.grid,
    });
    expect(s.layers.map((l) => l.id)).toEqual(["ocean", "graticule", "land", "coast"]);
  });
});

describe("Antarctica on the globes (the mask is for flat maps only)", () => {
  it("switches the mask on for a flat map and off for a globe, touching nothing else", () => {
    const base = recolourBasemap(style, LIGHT);
    const flat = withAntarcticaMask(base, true);
    const globe = withAntarcticaMask(base, false);
    expect(flat.layers.find((l) => l.id === ANTARCTICA_MASK)?.layout?.visibility).toBe("visible");
    expect(globe.layers.find((l) => l.id === ANTARCTICA_MASK)?.layout?.visibility).toBe("none");
    expect(globe.layers.map((l) => l.id)).toEqual(base.layers.map((l) => l.id));
    expect(globe.layers.filter((l) => l.id !== ANTARCTICA_MASK)).toEqual(
      base.layers.filter((l) => l.id !== ANTARCTICA_MASK),
    );
  });

  const palette = { ocean: LIGHT.sea, land: LIGHT.land, coast: LIGHT.line, grid: LIGHT.grid };

  it("the outline globe adds the Antarctic land under its coast; a flat outline map does not", () => {
    const globe = offlineStyle("/map/land-110m.json", palette, "/map/land-aq-110m.json");
    expect(globe.layers.map((l) => l.id)).toEqual([
      "ocean",
      "graticule",
      "land",
      "antarctica",
      "coast",
      "antarctica-coast",
    ]);
    expect(globe.sources).toHaveProperty("antarctica");
    const flat = offlineStyle("/map/land-110m.json", palette);
    expect(flat.layers.map((l) => l.id)).toEqual(["ocean", "graticule", "land", "coast"]);
    expect(flat.sources).not.toHaveProperty("antarctica");
  });

  it("ships the Antarctic land in its own file, reaching the pole", () => {
    const aq = JSON.parse(
      readFileSync(new URL("../../public/map/land-aq-110m.json", import.meta.url), "utf8"),
    ) as { features: { geometry: { coordinates: number[][][][] } }[] };
    const lats = aq.features.flatMap((f) =>
      f.geometry.coordinates.flatMap((poly) =>
        poly.flatMap((ring) => ring.map((c) => c[1] as number)),
      ),
    );
    expect(Math.max(...lats)).toBeLessThanOrEqual(-60);
    expect(Math.min(...lats)).toBeLessThan(-85);
  });
});
