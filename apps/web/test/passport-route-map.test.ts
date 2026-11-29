import { describe, expect, it } from "vitest";
import {
  buildRouteMap,
  centralLon,
  fitView,
  landCopies,
  landPaths,
  landTransform,
  type MapAirport,
  type MapDot,
  type MapRoute,
  mercY,
  pathData,
  placeLabels,
  project,
  projectLine,
  wrapLon,
} from "../src/pages/passport/route-map.ts";

const route = (over: Partial<MapRoute> = {}): MapRoute => ({
  a: "AMS",
  b: "LHR",
  aLatLon: { lat: 52.3, lon: 4.76 },
  bLatLon: { lat: 51.47, lon: -0.45 },
  count: 2,
  widthPx: 2,
  touchesHome: true,
  ...over,
});

const airport = (iata: string, lat: number, lon: number, weight = 1): MapAirport => ({
  iata,
  lat,
  lon,
  weight,
});

describe("route-map projection", () => {
  it("wraps longitude into the half-open world interval", () => {
    expect(wrapLon(180)).toBe(-180);
    expect(wrapLon(-181)).toBe(179);
    expect(wrapLon(541)).toBe(-179);
  });

  it("clamps Mercator latitude at the supported polar limit", () => {
    expect(mercY(90)).toBe(mercY(82));
    expect(mercY(-90)).toBe(mercY(-82));
    expect(mercY(0)).toBeCloseTo(0);
  });

  it("centres none, one, European and Pacific longitude sets correctly", () => {
    expect(centralLon([], 205)).toBe(-155);
    expect(centralLon([12, 12], 0)).toBe(12);
    expect(centralLon([0, 10, 20, 30, 40], 0)).toBeCloseTo(20);
    expect(Math.abs(Math.abs(centralLon([170, -170, 178, -178], 0)) - 180)).toBeLessThan(1e-9);
  });

  it("projects relative to the central meridian and splits at the seam", () => {
    expect(project(0, 10, 0).x).toBeCloseTo((10 * Math.PI) / 180);
    expect(project(0, 10, 0).y).toBeCloseTo(0);
    expect(project(90, 0, 0).y).toBeCloseTo(-mercY(82));
    const parts = projectLine(
      [
        [170, 0],
        [179, 5],
        [-179, 6],
        [-170, 0],
      ],
      0,
    );
    expect(parts).toHaveLength(2);
    expect(parts.map((part) => part.length)).toEqual([2, 2]);
    expect(parts.every((part) => part.length < 3)).toBe(true);
  });
});

describe("route-map view and land placement", () => {
  it("honours the minimum longitude span and never zooms closer than one world", () => {
    const point = { x: 0, y: 0 };
    const cap = fitView([point], 400, 300, 0, { padX: 0, padY: 0, minSpanDeg: 60 });
    expect(cap.s).toBeCloseTo(400 / ((60 * Math.PI) / 180));
    const worldFloor = fitView(
      [
        { x: -0.01, y: -0.01 },
        { x: 0.01, y: 0.01 },
      ],
      400,
      300,
      0,
      { padX: 0, padY: 0, minSpanDeg: 360 },
    );
    expect(worldFloor.s).toBeGreaterThanOrEqual(400 / (2 * Math.PI));
  });

  it("keeps the vertical view inside the clamped world and gives an empty map a Europe view", () => {
    const top = -mercY(82);
    const bottom = mercY(82);
    const northView = fitView([{ x: 0, y: top }], 400, 300, 18, {
      padX: 0,
      padY: 0,
      minSpanDeg: 30,
    });
    expect(-northView.ty / northView.s).toBeCloseTo(top);
    const view = fitView([{ x: 0, y: bottom }], 400, 300, 18, { padX: 0, padY: 0, minSpanDeg: 30 });
    expect(-view.ty / view.s).toBeGreaterThanOrEqual(top - 1e-9);
    expect((300 - view.ty) / view.s).toBeLessThanOrEqual(bottom + 1e-9);
    const empty = fitView([], 400, 300, 18);
    expect(empty.centerLon).toBe(18);
    expect((-empty.ty / empty.s + (300 - empty.ty) / empty.s) / 2).toBeCloseTo(-mercY(50));
  });

  it("formats screen paths and computes visible land copies and transforms", () => {
    expect(
      pathData([
        [
          { x: 1.24, y: -2.26 },
          { x: 3, y: 4.04 },
        ],
        [{ x: 9, y: 8 }],
      ]),
    ).toBe("M1.2 -2.3L3 4M9 8");
    const view = { s: 100, tx: 200, ty: 100, centerLon: 0 };
    expect(landCopies(view, 400)).toEqual([0]);
    expect(landTransform(view, Math.PI * 2)).toBe("translate(828.319 100) scale(100)");
    expect(landCopies({ s: 25, tx: 200, ty: 100, centerLon: 170 }, 400).length).toBeGreaterThan(1);
  });
});

describe("route-map geometry", () => {
  it("draws less-flown arcs first, puts home last and skips routes without both coordinates", () => {
    const geometry = buildRouteMap(
      [
        route({ a: "AMS", b: "NRT", count: 5 }),
        route({ a: "AMS", b: "CDG", count: 1 }),
        route({ a: "AMS", b: "XXX", bLatLon: null, count: 8 }),
      ],
      [airport("AMS", 52.3, 4.76), airport("CDG", 49, 2.5), airport("NRT", 35.77, 140.39)],
      "AMS",
      400,
      240,
    );
    expect(geometry.arcs.map((arc) => arc.key)).toEqual(["AMS-CDG", "AMS-NRT"]);
    expect(geometry.dots.at(-1)).toMatchObject({ iata: "AMS", home: true, r: 4.5 });
  });

  it("splits a Tokyo–San Francisco arc so it never draws across the map", () => {
    const geometry = buildRouteMap(
      [
        route({
          a: "NRT",
          b: "SFO",
          aLatLon: { lat: 35.77, lon: 140.39 },
          bLatLon: { lat: 37.62, lon: -122.38 },
          touchesHome: false,
        }),
      ],
      [airport("NRT", 35.77, 140.39), airport("SFO", 37.62, -122.38)],
      null,
      500,
      280,
    );
    const commands = geometry.arcs[0]?.d.match(/[ML]-?\d+(?:\.\d+)? -?\d+(?:\.\d+)?/g) ?? [];
    let previous: number | null = null;
    for (const command of commands) {
      const x = Number(command.match(/[ML](-?\d+(?:\.\d+)?)/)?.[1]);
      if (command.startsWith("M")) previous = x;
      else {
        expect(previous).not.toBeNull();
        expect(Math.abs(x - (previous ?? x))).toBeLessThanOrEqual(250);
        previous = x;
      }
    }
  });
});

describe("airport labels", () => {
  const dot = (iata: string, x: number, y: number, over: Partial<MapDot> = {}): MapDot => ({
    iata,
    x,
    y,
    home: false,
    r: 2.75,
    weight: 1,
    ...over,
  });

  it("places home before a busier airport and drops labels with no inset-safe position", () => {
    const dots = [
      dot("BUS", 145, 90, { weight: 50 }),
      dot("HOME", 35, 40, { home: true, weight: 1, r: 4.5 }),
      dot("EDGE", 4, 4, { weight: 100 }),
    ];
    const labels = placeLabels(dots, 220, 140);
    expect(labels.map((label) => label.iata)).toEqual(["HOME", "BUS"]);
    expect(labels.some((label) => label.iata === "EDGE")).toBe(false);
    expect(placeLabels(dots.slice(0, 2), 220, 140)[0]?.home).toBe(true);
  });

  it("drops labels when every candidate collides with a label already placed", () => {
    const cluster = Array.from({ length: 6 }, (_, i) => dot(`C${i}X`, 110, 70, { weight: 6 - i }));
    const labels = placeLabels(cluster, 220, 140);
    expect(labels.length).toBeGreaterThan(0);
    expect(labels.length).toBeLessThan(cluster.length);
  });

  it("keeps labels within the inset and honours the maximum label count", () => {
    const dots = Array.from({ length: 5 }, (_, i) =>
      dot(`A${i}B`, 30 + i * 35, 70, { weight: 5 - i }),
    );
    const labels = placeLabels(dots, 220, 140, { charW: 5, capH: 8, gap: 4, inset: 10, max: 2 });
    expect(labels).toHaveLength(2);
    expect(labels.every((label) => label.x >= 10 && label.x <= 210)).toBe(true);
    expect(labels.map((label) => label.iata)).toEqual(["A0B", "A1B"]);
  });
});

describe("bundled land paths", () => {
  it("builds polygon and multipolygon fill and coast paths without antimeridian edges", () => {
    const paths = landPaths({
      features: [
        {
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [179, 0],
                [180, 0],
                [180, 10],
                [179, 10],
                [179, 0],
              ],
            ],
          },
        },
        {
          geometry: {
            type: "MultiPolygon",
            coordinates: [
              [
                [
                  [1, 1],
                  [2, 1],
                  [2, 2],
                  [1, 1],
                ],
              ],
              [
                [
                  [10, 0],
                  [11, 0],
                  [11, 1],
                  [10, 0],
                ],
              ],
            ],
          },
        },
      ],
    });
    expect(paths.fill.match(/M/g)).toHaveLength(3);
    expect(paths.coast.match(/M/g)).toHaveLength(4);
    expect(paths.coast).not.toContain("M3.1416 0L3.1416 -0.1754");
    expect(paths.coast).toContain("M0.0175");
  });
});

describe("route map from recorded paths", () => {
  it("a route with paths draws one thinner strand per path instead of its arc", () => {
    const route = {
      a: "AMS",
      b: "LHR",
      aLatLon: { lat: 52.3, lon: 4.76 },
      bLatLon: { lat: 51.47, lon: -0.45 },
      count: 2,
      widthPx: 3,
      touchesHome: true,
      paths: [
        [
          [4.76, 52.3],
          [2.6, 52.0],
          [-0.45, 51.47],
        ],
        [
          [-0.45, 51.47],
          [2.0, 51.2],
          [4.76, 52.3],
        ],
      ] as [number, number][][],
    };
    const apts = [
      { iata: "AMS", lat: 52.3, lon: 4.76, weight: 2 },
      { iata: "LHR", lat: 51.47, lon: -0.45, weight: 1 },
    ];
    const g = buildRouteMap([route], apts, "AMS", 360, 220);
    expect(g.arcs.map((a) => a.flown)).toEqual([true, true]);
    expect(g.arcs[0]?.widthPx).toBeCloseTo(2.1, 5);
    const plain = buildRouteMap([{ ...route, paths: [] }], apts, "AMS", 360, 220);
    expect(plain.arcs.map((a) => a.flown)).toEqual([false]);
    expect(plain.arcs[0]?.widthPx).toBe(3);
  });
});
