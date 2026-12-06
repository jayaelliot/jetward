import { encodeTrack, type FlightView, type TrackFix, trackFixes } from "@jetward/core";
import { describe, expect, it } from "vitest";
import { buildRouteData, planePaint } from "../src/map/route-layers.ts";
import { trackDrawing } from "../src/map/track-path.ts";
import { DEP, flight } from "./fixture.ts";

const M = 60;

/** AMS→LHR airborne since DEP + 10 min, with recorded fixes up to `lastAt`. */
function live(lastAt: number, fixAge = 30): FlightView {
  const f = flight();
  f.state.status = "departed";
  f.state.times.gateDep.actual = DEP;
  f.state.times.rwyDep.actual = DEP + 600;
  const fixes: TrackFix[] = [
    { at: DEP + 700, lat: 52.32, lon: 4.5, altFt: 2000 },
    { at: DEP + 1000, lat: 52.2, lon: 3.6, altFt: 20000 },
    { at: lastAt, lat: 52.0, lon: 2.6, altFt: 30000 },
  ];
  f.track = encodeTrack(fixes, "adsb");
  f.adsb = {
    takeoffAt: DEP + 600,
    landedAt: null,
    lastFix: {
      lat: 52.0,
      lon: 2.6,
      at: lastAt + fixAge - 30,
      gsKt: 420,
      trackDeg: 250,
      altFt: 30000,
      onGround: false,
    },
  };
  return f;
}

const kinds = (d: ReturnType<typeof buildRouteData>) =>
  d.lines.features.map((x) => x.properties.kind).sort();

describe("recorded path drawing", () => {
  it("live with a fresh fix: solid along the fixes to a filled plane, dotted to the destination", () => {
    const now = DEP + 1300 + 30;
    const f = live(DEP + 1300);
    const d = buildRouteData([f], now, "f1");
    expect(kinds(d)).toEqual(["done", "todo"]);
    const done = d.lines.features.find((x) => x.properties.kind === "done")?.geometry.coordinates;
    const todo = d.lines.features.find((x) => x.properties.kind === "todo")?.geometry.coordinates;
    // Solid starts at the origin and passes through every recorded fix.
    expect(done?.[0]).toEqual([4.76, 52.3]);
    expect(done).toContainEqual([3.6, 52.2]);
    expect(done).toContainEqual([2.6, 52]);
    // The join: the solid ends where the dots start, at the plane.
    const plane = d.planes.features[0];
    expect(plane?.properties.hollow).toBe(false);
    expect(done?.at(-1)).toEqual(plane?.geometry.coordinates);
    expect(todo?.[0]).toEqual(plane?.geometry.coordinates);
    expect(todo?.at(-1)?.[0]).toBeCloseTo(-0.45, 3);
  });

  it("stale fix: solid stops at the last fix, the dots start there, the plane is hollow on them", () => {
    const last = DEP + 1300;
    const now = last + 15 * M;
    const f = live(last);
    const d = buildRouteData([f], now, "f1");
    const done = d.lines.features.find((x) => x.properties.kind === "done")?.geometry.coordinates;
    const todo = d.lines.features.find((x) => x.properties.kind === "todo")?.geometry.coordinates;
    expect(done?.at(-1)).toEqual([2.6, 52]);
    expect(todo?.[0]).toEqual([2.6, 52]);
    const plane = d.planes.features[0];
    expect(plane?.properties.hollow).toBe(true);
    // West of the last fix, towards LHR.
    expect(plane?.geometry.coordinates[0]).toBeLessThan(2.6);
    expect(plane?.geometry.coordinates[0]).toBeGreaterThan(-0.45);
  });

  it("landed: one solid line origin → fixes → destination, no dots, no plane", () => {
    const f = live(DEP + 1300);
    f.track = encodeTrack(
      [...trackFixes(f.track), { at: DEP + 2400, lat: 51.5, lon: -0.2, altFt: 1000 }],
      "adsb",
    );
    f.state.status = "landed";
    f.state.times.rwyArr.actual = DEP + 3000;
    const d = buildRouteData([f], DEP + 3600, "f1");
    expect(kinds(d)).toEqual(["done"]);
    expect(d.planes.features).toHaveLength(0);
    const done = d.lines.features[0]?.geometry.coordinates;
    expect(done?.[0]).toEqual([4.76, 52.3]);
    expect(done?.at(-1)).toEqual([-0.45, 51.47]);
  });

  it("a past flight without a path keeps today's arc, and an airborne one keeps its split", () => {
    const past = flight();
    past.state.status = "arrived";
    past.state.times.gateArr.actual = DEP + 4500;
    expect(kinds(buildRouteData([past], DEP + 86_400, "f1"))).toEqual(["todo"]);
    const air = flight();
    air.state.times.gateDep.actual = DEP;
    air.state.times.rwyDep.actual = DEP + 600;
    const d = buildRouteData([air], DEP + 2400, "f1");
    expect(kinds(d)).toEqual(["done", "todo"]);
    // On the timetable alone the plane is an estimate: hollow.
    expect(d.planes.features[0]?.properties.hollow).toBe(true);
  });

  it("bridges long gaps with a great circle and stays continuous across the antimeridian", () => {
    const f = flight({
      origin: { iata: "HND", tz: "Asia/Tokyo", lat: 35.55, lon: 139.78 },
      dest: { iata: "SFO", tz: "America/Los_Angeles", lat: 37.62, lon: -122.38 },
    });
    f.state.status = "landed";
    f.state.times.gateDep.actual = DEP;
    f.state.times.rwyDep.actual = DEP + 600;
    f.state.times.rwyArr.actual = DEP + 9 * 3600;
    f.track = encodeTrack(
      [
        { at: DEP + 1200, lat: 36.5, lon: 142, altFt: 30000 },
        { at: DEP + 8 * 3600, lat: 38.5, lon: -125, altFt: 30000 }, // 7 h ocean gap
      ],
      "adsb",
    );
    const ep = {
      origin: { lat: 35.55, lon: 139.78 },
      dest: { lat: 37.62, lon: -122.38 },
      originIata: "HND",
      destIata: "SFO",
    };
    const t = trackDrawing(f, ep, DEP + 10 * 3600);
    expect(t).not.toBeNull();
    const line = t?.done ?? [];
    expect(line.length).toBeGreaterThan(50); // the gap was densified
    for (let i = 1; i < line.length; i++) {
      expect(Math.abs((line[i]?.[0] ?? 0) - (line[i - 1]?.[0] ?? 0))).toBeLessThan(10);
    }
    expect(line.at(-1)?.[0]).toBeCloseTo(-122.38 + 360, 3); // unwrapped east of 180
    // The great circle bows north over the Pacific.
    expect(Math.max(...line.map((c) => c[1]))).toBeGreaterThan(45);
  });

  it("draws what was not seen as a gap: a long hole between fixes, and a far last fix", () => {
    const f = live(DEP + 1300);
    f.track = encodeTrack(
      [
        ...trackFixes(f.track),
        // 30 min without a fix, then seen again on the approach.
        { at: DEP + 3100, lat: 51.6, lon: 1.0, altFt: 12000 },
        { at: DEP + 3300, lat: 51.55, lon: 0.4, altFt: 6000 },
      ],
      "adsb",
    );
    f.state.status = "landed";
    f.state.times.rwyArr.actual = DEP + 3600;
    const t = trackDrawing(
      f,
      {
        origin: { lat: 52.3, lon: 4.76 },
        dest: { lat: 51.47, lon: -0.45 },
        originIata: "AMS",
        destIata: "LHR",
      },
      DEP + 4000,
    );
    expect(t?.flown.map((s) => s.kind)).toEqual(["seen", "gap", "seen"]);
    // Pieces join end to start, and together they are the whole line.
    const [a, g, b] = t?.flown ?? [];
    expect(g?.coords[0]).toEqual(a?.coords.at(-1));
    expect(b?.coords[0]).toEqual(g?.coords.at(-1));
    expect(b?.coords.at(-1)).toEqual([-0.45, 51.47]);

    const d = buildRouteData([f], DEP + 4000, "f1");
    expect(kinds(d)).toEqual(["done", "done", "gap"]);
  });

  it("a path first seen far from the origin starts with a gap", () => {
    const f = live(DEP + 1300);
    f.track = encodeTrack([{ at: DEP + 1300, lat: 52.0, lon: 2.6, altFt: 30000 }], "adsb");
    f.state.status = "landed";
    f.state.times.rwyArr.actual = DEP + 3000;
    const d = buildRouteData([f], DEP + 3600, "f1");
    // AMS → first fix is ~150 km, first fix → LHR ~215 km: neither was seen.
    expect(kinds(d)).toEqual(["gap"]);
  });

  it("the key moves when the path grows", () => {
    const a = buildRouteData([live(DEP + 1300)], DEP + 1330, "f1").key;
    const f = live(DEP + 1600);
    expect(buildRouteData([f], DEP + 1630, "f1").key).not.toBe(a);
  });

  it("the plane paint swaps fill and ring when hollow", () => {
    const p = planePaint({
      sea: "#000",
      land: "#000",
      line: "#000",
      grid: "#000",
      label: "#000",
      labelStrong: "#000",
      halo: "#fafafa",
      route: "#007aff",
      routeTodo: "#777",
      aptFill: "#fff",
      aptRing: "#000",
    });
    expect(p["icon-color"]).toEqual(["case", ["get", "hollow"], "#fafafa", "#007aff"]);
    expect(p["icon-halo-color"]).toEqual(["case", ["get", "hollow"], "#007aff", "#fafafa"]);
  });
});
