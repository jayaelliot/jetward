import { distanceKm, greatCirclePath } from "@jetward/core";
import { describe, expect, it } from "vitest";
import { type Coord, splitRouteAt, unwrapLonNear } from "../../src/map/geo-split.ts";

const AMS = { lat: 52.3086, lon: 4.7639 };
const JFK = { lat: 40.6413, lon: -73.7781 };
const HND = { lat: 35.5494, lon: 139.7798 };
const LAX = { lat: 33.9416, lon: -118.4085 };

describe("unwrapLonNear", () => {
  it("moves a longitude next to its reference", () => {
    expect(unwrapLonNear(-175, 185)).toBe(185);
    expect(unwrapLonNear(175, -185)).toBe(-185);
    expect(unwrapLonNear(10, 20)).toBe(10);
  });
});

describe("splitRouteAt", () => {
  const path = greatCirclePath(AMS, JFK);

  it("without a position the whole route is the dashed rest", () => {
    const s = splitRouteAt(path, null);
    expect(s.flown).toEqual([]);
    expect(s.rest).toEqual(path);
    expect(s.plane).toBeNull();
  });

  it("cuts mid-route and joins the two parts at one point", () => {
    const mid = path[Math.floor(path.length / 2)] as Coord;
    const s = splitRouteAt(path, { lat: mid[1], lon: mid[0] });
    expect(s.flown.length).toBeGreaterThan(1);
    expect(s.rest.length).toBeGreaterThan(1);
    expect(s.flown[0]).toEqual(path[0]);
    expect(s.rest.at(-1)).toEqual(path.at(-1));
    expect(s.flown.at(-1)).toEqual(s.rest[0]);
    expect(s.plane?.[0]).toBeCloseTo(mid[0], 4);
    expect(s.plane?.[1]).toBeCloseTo(mid[1], 4);
  });

  it("at the origin nothing is flown yet; at the destination nothing is left", () => {
    const start = splitRouteAt(path, AMS);
    expect(start.flown).toEqual([]);
    expect(start.rest.length).toBeGreaterThan(1);
    const end = splitRouteAt(path, JFK);
    expect(end.rest).toEqual([]);
    expect(end.flown.length).toBeGreaterThan(1);
  });

  it("keeps the plane next to an unwrapped path across the antimeridian", () => {
    const p = greatCirclePath(HND, LAX);
    const max = Math.max(...p.map((c) => c[0]));
    const min = Math.min(...p.map((c) => c[0]));
    // The path leaves [-180, 180] on one side; find a point past +/-180 and ask for it wrapped.
    const beyond = p.find((c) => c[0] > 180 || c[0] < -180) as Coord;
    expect(beyond).toBeDefined();
    const wrapped = { lat: beyond[1], lon: unwrapLonNear(beyond[0], 0) };
    const s = splitRouteAt(p, wrapped);
    expect(s.plane?.[0]).toBeCloseTo(beyond[0], 4);
    expect(s.plane?.[0]).toBeGreaterThanOrEqual(min);
    expect(s.plane?.[0]).toBeLessThanOrEqual(max);
    // Cut is continuous: the join is on the path, not 360 degrees away.
    const join = s.flown.at(-1) as Coord;
    expect(distanceKm({ lat: join[1], lon: join[0] }, wrapped)).toBeLessThan(5);
  });

  it("tolerates a fix a little off the route", () => {
    const mid = path[Math.floor(path.length / 2)] as Coord;
    const s = splitRouteAt(path, { lat: mid[1] + 0.2, lon: mid[0] });
    expect(s.flown.at(-1)).toEqual(s.rest[0]);
    expect(s.plane?.[1]).toBeCloseTo(mid[1] + 0.2, 6);
  });
});
