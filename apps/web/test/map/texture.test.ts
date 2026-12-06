import { describe, expect, it } from "vitest";
import { type MapPalette, recolourBasemap, type StyleLike } from "../../src/map/basemap-style.ts";
import { satelliteBasemap } from "../../src/map/satellite-style.ts";
import {
  DEM_ATTRIBUTION,
  hillshadePaint,
  isDarkPalette,
  TEXTURE,
  texturePaintOps,
  withTexture,
} from "../../src/map/texture.ts";
import fixture from "../fixtures/positron-trimmed.json";

const style = fixture as unknown as StyleLike;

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
const DARK: MapPalette = { ...LIGHT, land: "#2b3039", line: "#4a515c", sea: "#1b1f26" };

describe("withTexture", () => {
  const out = withTexture(recolourBasemap(style, LIGHT), LIGHT);
  const ids = out.layers.map((l) => l.id);

  it("puts landcover and relief right over the background, under the sea", () => {
    const bg = ids.indexOf("background");
    expect(ids.slice(bg + 1, bg + 3)).toEqual([TEXTURE.landcover, TEXTURE.hillshade]);
    expect(ids.indexOf(TEXTURE.hillshade)).toBeLessThan(ids.indexOf("water"));
  });

  it("adds the elevation source with its credit and keeps the vector source", () => {
    const dem = out.sources[TEXTURE.demSource] as {
      type: string;
      encoding: string;
      attribution: string;
    };
    expect(dem.type).toBe("raster-dem");
    expect(dem.encoding).toBe("terrarium");
    expect(dem.attribution).toBe(DEM_ATTRIBUTION);
    expect(out.sources.openmaptiles).toBeDefined();
  });

  it("does not touch the input, and the satellite style stays free of it", () => {
    expect(style.layers.some((l) => l.id === TEXTURE.landcover)).toBe(false);
    const sat = satelliteBasemap(style, LIGHT, { dark: false, now: Date.UTC(2026, 10, 14) });
    expect(sat.layers.some((l) => l.id.startsWith("lf-land") || l.id === TEXTURE.hillshade)).toBe(
      false,
    );
    expect(sat.sources[TEXTURE.demSource]).toBeUndefined();
  });

  it("gives only the relief when the style has no vector source", () => {
    const bare = withTexture(
      { version: 8, sources: {}, layers: [{ id: "b", type: "background" }] },
      LIGHT,
    );
    expect(bare.layers.map((l) => l.id)).toEqual(["b", TEXTURE.hillshade]);
  });
});

describe("theme", () => {
  it("tells the dark palette from the light one", () => {
    expect(isDarkPalette(LIGHT)).toBe(false);
    expect(isDarkPalette(DARK)).toBe(true);
  });

  it("uses plain colours MapLibre can parse, and a stronger relief on dark", () => {
    const l = hillshadePaint(LIGHT);
    const d = hillshadePaint(DARK);
    expect(l["hillshade-shadow-color"]).toBe(LIGHT.label);
    expect(d["hillshade-shadow-color"]).toBe("#000000");
    expect(d["hillshade-exaggeration"] as number).toBeGreaterThan(
      l["hillshade-exaggeration"] as number,
    );
  });

  it("repaints both layers on a theme change", () => {
    const ops = texturePaintOps(DARK);
    expect(ops.some(([id, prop]) => id === TEXTURE.landcover && prop === "fill-color")).toBe(true);
    expect(
      ops.some(([id, prop]) => id === TEXTURE.hillshade && prop === "hillshade-shadow-color"),
    ).toBe(true);
  });
});
