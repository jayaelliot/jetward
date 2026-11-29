import { describe, expect, it } from "vitest";
import type { GateCandidate, GateTarget } from "../../src/map/airport-layers.ts";
import { collectGateCandidates, findGates } from "../../src/map/gate-lookup.ts";

// Written with the extraction (the engine-level behaviour is pinned by stage-engine.test.ts).
const pt = (ref: unknown, lon: number, lat: number) => ({
  properties: ref === undefined ? {} : { ref },
  geometry: { type: "Point", coordinates: [lon, lat] },
});

describe("collectGateCandidates", () => {
  it("keeps named point features, in order, as ref/lon/lat", () => {
    expect(collectGateCandidates([pt("B7", 1, 2), pt("A1", 3, 4)])).toEqual([
      { ref: "B7", lon: 1, lat: 2 },
      { ref: "A1", lon: 3, lat: 4 },
    ]);
  });

  it("skips unnamed, non-string-named and non-point features", () => {
    expect(
      collectGateCandidates([
        pt(undefined, 1, 2),
        pt(7, 1, 2),
        { properties: { ref: "A1" }, geometry: { type: "LineString", coordinates: [[1, 2]] } },
        { properties: null, geometry: { type: "Point", coordinates: [1, 2] } },
      ]),
    ).toEqual([]);
  });
});

describe("findGates", () => {
  const target = (gate: string, lat: number, lon: number): GateTarget => ({
    key: `X:${gate}`,
    gate,
    iata: "X",
    lat,
    lon,
  });

  it("adds the nearest matching gate within 3 km and reports a change", () => {
    const found = new Map<string, GateCandidate>();
    const candidates = [
      { ref: "a-12", lon: 4.95, lat: 52.5 },
      { ref: "A12", lon: 4.77, lat: 52.31 },
    ];
    expect(findGates(candidates, [target("A12", 52.3, 4.76)], found)).toBe(true);
    expect(found.get("X:A12")).toEqual({ ref: "A12", lon: 4.77, lat: 52.31 });
  });

  it("leaves found targets alone and reports no change when nothing new matches", () => {
    const old = { ref: "A12", lon: 0, lat: 0 };
    const found = new Map([["X:A12", old]]);
    const candidates = [{ ref: "A12", lon: 4.77, lat: 52.31 }];
    expect(
      findGates(candidates, [target("A12", 52.3, 4.76), target("Z9", 52.3, 4.76)], found),
    ).toBe(false);
    expect(found.get("X:A12")).toBe(old);
    expect(found.size).toBe(1);
  });
});
