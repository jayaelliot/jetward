import { describe, expect, it } from "vitest";
import {
  bandOpacity,
  NIGHT_COLOR,
  NIGHT_DEPRESSIONS,
  NIGHT_LAYER,
  NIGHT_SOURCE,
  NIGHT_TOTAL,
  nightBands,
  nightLayer,
  nightPaintOps,
  nightPolygon,
  subsolar,
} from "../../src/map/night.ts";

/* The night side: the sun's position and the bands drawn around the dark pole. */

/** Ray casting on the lon/lat plane: is the point inside the polygon's outer ring? */
function inside(ring: number[][], lon: number, lat: number): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi = 0, yi = 0] = ring[i] ?? [];
    const [xj = 0, yj = 0] = ring[j] ?? [];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}
const wrap = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180;

describe("subsolar", () => {
  it("has the sun over the Tropic of Cancer at the June solstice and Capricorn in December", () => {
    expect(subsolar(Date.UTC(2026, 5, 21, 12)).dec).toBeCloseTo(23.4, 0);
    expect(subsolar(Date.UTC(2026, 11, 21, 12)).dec).toBeCloseTo(-23.4, 0);
  });

  it("is near the equator at the March equinox", () => {
    expect(Math.abs(subsolar(Date.UTC(2026, 2, 20, 12)).dec)).toBeLessThan(1);
  });

  it("has the sun near longitude 0 at 12:00 UTC, within the equation of time", () => {
    for (const month of [0, 3, 6, 9]) {
      const { lon } = subsolar(Date.UTC(2026, month, 15, 12));
      expect(Math.abs(lon)).toBeLessThan(5);
    }
  });

  it("moves west by 15 degrees an hour", () => {
    const a = subsolar(Date.UTC(2026, 5, 1, 12)).lon;
    const b = subsolar(Date.UTC(2026, 5, 1, 13)).lon;
    expect(wrap(a - b)).toBeCloseTo(15, 0);
  });
});

describe("nightBands", () => {
  const when = Date.UTC(2026, 5, 21, 12);
  const sun = subsolar(when);
  const bands = nightBands(when);

  it("is thirteen polygons from -1 to 11 degrees below the horizon, step 1", () => {
    expect(bands.features).toHaveLength(13);
    expect(bands.features.map((f) => f.properties.h)).toEqual([...NIGHT_DEPRESSIONS]);
    expect(NIGHT_DEPRESSIONS[0]).toBe(-1);
    expect(NIGHT_DEPRESSIONS[12]).toBe(11);
  });

  it("closes every ring and samples every 2 degrees of longitude", () => {
    for (const f of bands.features) {
      const ring = f.geometry.coordinates[0] ?? [];
      expect(ring[0]).toEqual(ring[ring.length - 1]);
      // 181 samples from -180 to 180, then the two pole corners and the closing point.
      expect(ring).toHaveLength(181 + 3);
      expect(ring[0]?.[0]).toBe(-180);
      expect(ring[180]?.[0]).toBe(180);
    }
  });

  it("closes over the north pole when the sun is south of the equator, else the south pole", () => {
    const dec = (when: number) => ({ dec: subsolar(when).dec, lon: subsolar(when).lon });
    const winter = nightPolygon(dec(Date.UTC(2026, 11, 21, 12)), 5).geometry.coordinates[0] ?? [];
    expect(winter.at(-3)?.[1]).toBe(90);
    expect(winter.at(-2)?.[1]).toBe(90);
    const summer = nightPolygon(dec(Date.UTC(2026, 5, 21, 12)), 5).geometry.coordinates[0] ?? [];
    expect(summer.at(-3)?.[1]).toBe(-90);
  });

  it("covers local midnight in the first band and leaves local noon out", () => {
    const first = bands.features[0]?.geometry.coordinates[0] ?? [];
    for (const lat of [-40, 0, 40]) {
      expect(inside(first, wrap(sun.lon + 180), lat)).toBe(true);
      expect(inside(first, wrap(sun.lon), lat)).toBe(false);
    }
  });

  it("shrinks from band to band: a deeper night covers less of the globe", () => {
    const area = (f: { geometry: { coordinates: number[][][] } }) => {
      let n = 0;
      const ring = f.geometry.coordinates[0] ?? [];
      for (let lon = -179; lon <= 179; lon += 4) {
        for (let lat = -89; lat <= 89; lat += 4) if (inside(ring, lon, lat)) n++;
      }
      return n;
    };
    const first = bands.features[0];
    const last = bands.features[12];
    if (!first || !last) throw new Error("no bands");
    expect(area(first)).toBeGreaterThan(area(last));
  });
});

describe("the night layer", () => {
  it("stacks 13 bands to the asked total", () => {
    for (const total of Object.values(NIGHT_TOTAL)) {
      expect(1 - (1 - bandOpacity(total)) ** 13).toBeCloseTo(total, 10);
    }
    expect(NIGHT_TOTAL).toEqual({ satellite: 0.78, mapDark: 0.68, mapLight: 0.453 });
  });

  it("is one antialias-free fill in #000814 on the night source", () => {
    const l = nightLayer(NIGHT_TOTAL.satellite);
    expect(l).toMatchObject({
      id: NIGHT_LAYER,
      type: "fill",
      source: NIGHT_SOURCE,
      paint: { "fill-color": NIGHT_COLOR, "fill-antialias": false },
    });
    expect(NIGHT_COLOR).toBe("#000814");
    expect(nightPaintOps(NIGHT_TOTAL.mapLight)).toEqual([
      [NIGHT_LAYER, "fill-opacity", bandOpacity(NIGHT_TOTAL.mapLight)],
    ]);
  });
});
