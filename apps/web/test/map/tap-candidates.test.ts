import { describe, expect, it } from "vitest";
import { pickTarget } from "../../src/map/passport-layers.ts";
import { airportCandidate, routeCandidates } from "../../src/map/tap-candidates.ts";

/** A flat world: 2 px per degree, longitudes unwrapped like MapLibre's `project` on a copy. */
const project = ([lng, lat]: [number, number]) => ({ x: lng * 2, y: -lat * 2 });

describe("airportCandidate", () => {
  it("projects the canonical copy unchanged", () => {
    const c = airportCandidate("HNL", [-157.9, 21.3], -157.9, project);
    expect(c).toEqual({ iata: "HNL", x: -315.8, y: -42.6 });
  });

  it("follows the tap onto the next world copy", () => {
    const tapLng = -157.9 + 360;
    const c = airportCandidate("HNL", [-157.9, 21.3], tapLng, project);
    expect(c.x).toBeCloseTo(tapLng * 2);
    const tap = { x: tapLng * 2, y: -42.6 };
    expect(pickTarget(tap, { apts: [c], routes: [] })).toEqual({ kind: "airport", iata: "HNL" });
  });
});

describe("routeCandidates", () => {
  it("unwraps each coordinate relative to the previous one across the antimeridian", () => {
    const parts = [
      [
        [170, 30],
        [-175, 32],
        [-170, 33],
      ],
    ];
    const [r] = routeCandidates("r", parts, 172, project);
    expect(r?.pts.map((p) => p.x)).toEqual([340, 370, 380]);
  });

  it("puts the whole line on the copy nearest the tap", () => {
    const parts = [
      [
        [-160, 20],
        [-150, 20],
      ],
    ];
    const [r] = routeCandidates("r", parts, -155 + 360, project);
    expect(r?.pts.map((p) => p.x)).toEqual([400, 420]);
    const tap = { x: 410, y: -40 };
    expect(pickTarget(tap, { apts: [], routes: r ? [r] : [] })).toEqual({
      kind: "route",
      key: "r",
    });
  });
});
