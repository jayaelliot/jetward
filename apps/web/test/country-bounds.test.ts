import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type CountryShapes, countryBounds, flyTarget } from "../src/map/country-bounds.ts";
import { VISA_DOTS } from "../src/ref/visa-dots.ts";

const shapes = JSON.parse(
  readFileSync(new URL("../public/map/countries-110m.json", import.meta.url), "utf8"),
) as CountryShapes;

function boundsOfId(id: string) {
  const t = flyTarget(id, shapes, VISA_DOTS);
  if (t?.kind !== "bounds") throw new Error(`${id} is not a bounds target`);
  return t.bounds;
}

describe("countryBounds", () => {
  it("a polygon's own box", () => {
    expect(
      countryBounds({
        type: "Polygon",
        coordinates: [
          [
            [2, 50],
            [7, 50],
            [7, 54],
            [2, 54],
            [2, 50],
          ],
        ],
      }),
    ).toEqual([
      [2, 50],
      [7, 54],
    ]);
  });
  it("a multi-polygon country without a crossing keeps every part (Japan)", () => {
    const [[w, s], [e, n]] = boundsOfId("JP");
    expect(w).toBeLessThan(131);
    expect(e).toBeGreaterThan(145);
    expect(s).toBeLessThan(32);
    expect(n).toBeGreaterThan(44);
  });
  it("Fiji, split at the antimeridian, is its main island's box", () => {
    const [[w, s], [e, n]] = boundsOfId("FJ");
    expect(w).toBeGreaterThan(176);
    expect(e).toBeLessThan(180);
    expect(e - w).toBeLessThan(5);
    expect(s).toBeLessThan(n);
  });
  it("Russia and the United States are one landmass's box, not the world's", () => {
    const [[rw], [re]] = boundsOfId("RU");
    expect(re - rw).toBeLessThanOrEqual(180);
    expect(rw).toBeGreaterThan(0);
    const [[uw], [ue]] = boundsOfId("US");
    expect(ue - uw).toBeLessThanOrEqual(180);
    expect(uw).toBeLessThan(-100);
  });
  it("a geometry with no rings has no box", () => {
    expect(countryBounds({ type: "MultiPolygon", coordinates: [] })).toBeNull();
  });
});

describe("flyTarget", () => {
  it("a noShape country flies to its dot at zoom 5", () => {
    expect(shapes.noShape).toContain("SG");
    const dot = VISA_DOTS.find((d) => d.id === "SG");
    expect(flyTarget("sg", shapes, VISA_DOTS)).toEqual({
      kind: "point",
      center: [dot?.lon, dot?.lat],
      zoom: 5,
    });
  });
  it("an unknown country is no target", () => {
    expect(flyTarget("ZZ", shapes, VISA_DOTS)).toBeNull();
  });
});
