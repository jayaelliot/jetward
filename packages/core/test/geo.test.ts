import { describe, expect, it } from "vitest";
import { destinationPoint, distanceKm, greatCirclePath } from "../src/geo.ts";
import { planePosition } from "../src/position.ts";

const times = (dep: number, arr: number) => ({
  gateDep: {},
  gateArr: {},
  rwyDep: { actual: dep },
  rwyArr: { estimated: arr },
});

describe("geo", () => {
  it("destinationPoint goes the right distance", () => {
    const p = destinationPoint({ lat: 0, lon: 0 }, 90, 100);
    expect(distanceKm({ lat: 0, lon: 0 }, p)).toBeCloseTo(100, 3);
    expect(p.lat).toBeCloseTo(0, 6);
  });

  it("greatCirclePath stays continuous across the antimeridian", () => {
    const path = greatCirclePath({ lat: 35.55, lon: 139.78 }, { lat: 37.62, lon: -122.38 });
    for (let i = 1; i < path.length; i++) {
      const d = Math.abs((path[i]?.[0] ?? 0) - (path[i - 1]?.[0] ?? 0));
      expect(d).toBeLessThan(10);
    }
    expect(path.at(-1)?.[0]).toBeCloseTo(-122.38 + 360, 4);
  });
});

describe("planePosition", () => {
  const base = {
    status: "departed" as const,
    origin: { lat: 0, lon: 0 },
    dest: { lat: 0, lon: 10 },
  };

  it("dead-reckons a 5 min old fix along its track", () => {
    const fix = { lat: 0, lon: 2, at: 2000, gsKt: 360, trackDeg: 90 };
    const p = planePosition({ ...base, times: times(1000, 9000), fix }, 2300);
    expect(p?.source).toBe("dead_reckoning");
    // 360 kt for 300 s = 55.56 km east
    expect(distanceKm({ lat: 0, lon: 2 }, p ?? { lat: 0, lon: 0 })).toBeCloseTo(55.56, 1);
  });

  it("moves along the great circle for a 10 min old fix", () => {
    const fix = { lat: 0, lon: 2, at: 2000, gsKt: 360, trackDeg: 90 };
    const p = planePosition({ ...base, times: times(1000, 3200), fix }, 2600);
    expect(p?.source).toBe("great_circle");
    expect(p?.lon).toBeCloseTo(2 + 8 * (600 / 1200), 3);
  });

  it("falls back to the timetable for an old fix", () => {
    const fix = { lat: 0, lon: 2, at: 1000, gsKt: 360, trackDeg: 90 };
    const p = planePosition({ ...base, times: times(1000, 3000), fix }, 2000);
    expect(p?.source).toBe("schedule");
    expect(p?.lon).toBeCloseTo(5, 4);
  });

  it("ignores a ground fix older than 30 s", () => {
    const fix = { lat: 0, lon: 0.01, at: 1900, onGround: true };
    const p = planePosition({ ...base, times: times(1000, 3000), fix }, 2000);
    expect(p?.source).toBe("schedule");
  });
});
