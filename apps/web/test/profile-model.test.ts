import { encodeTrack, type TrackFix } from "@jetward/core";
import { describe, expect, it } from "vitest";
import { profileModel, readoutAt } from "../src/flights/profile-model.ts";
import { altitudeText, distanceText, speedText } from "../src/lib/units.ts";
import { buildRouteData } from "../src/map/route-layers.ts";
import { DEP, flight } from "./fixture.ts";

const U = { distance: "km", altitude: "ft", speed: "kmh" } as const;

function landed(fixes: TrackFix[]) {
  const f = flight();
  f.state.status = "landed";
  f.state.times.gateDep.actual = DEP;
  f.state.times.rwyDep.actual = DEP + 600;
  f.state.times.rwyArr.actual = DEP + 3000;
  f.track = encodeTrack(fixes, "adsb");
  return f;
}

const PATH: TrackFix[] = [
  { at: DEP + 700, lat: 52.28, lon: 4.6, altFt: 3000 },
  { at: DEP + 1000, lat: 52.2, lon: 3.6, altFt: 20000 },
  { at: DEP + 1300, lat: 52.0, lon: 2.6, altFt: 30000 },
  { at: DEP + 1600, lat: 51.8, lon: 1.4, altFt: 30000 },
  { at: DEP + 1900, lat: 51.6, lon: 0.4, altFt: 12000 },
  { at: DEP + 2200, lat: 51.48, lon: -0.35, altFt: 1500 },
];

describe("flight profile", () => {
  it("gives the flown distance, top of climb, fastest and time seen", () => {
    const m = profileModel(landed(PATH), U);
    expect(m?.stats.map((s) => s.key)).toEqual(["flown", "top", "fast", "seen"]);
    expect(m?.stats[0]?.label).toBe("Flown");
    expect(m?.stats[1]?.value).toBe("30,000 ft");
    expect(m?.stats[3]?.value).toBe("25m");
    expect(m?.runs.map((r) => r.kind)).toEqual(["seen"]);
  });

  it("a holed path shows the direct distance and a dashed run", () => {
    const m = profileModel(
      landed([PATH[0], PATH[1], { ...(PATH[5] as TrackFix), at: DEP + 2500 }] as TrackFix[]),
      U,
    );
    expect(m?.stats[0]?.label).toBe("Direct");
    expect(m?.runs.map((r) => r.kind)).toEqual(["seen", "gap"]);
  });

  it("in the air: stats so far, no detour against the whole route", () => {
    const f = flight();
    f.state.status = "departed";
    f.state.times.rwyDep.actual = DEP + 600;
    f.track = encodeTrack(PATH.slice(0, 4), "adsb");
    const m = profileModel(f, U, { live: true });
    expect(m?.stats.map((s) => s.label)).toEqual([
      "Flown so far",
      "Highest so far",
      "Fastest",
      "Seen for",
    ]);
    expect(m?.stats[0]?.note).toBeNull();
    expect(m?.stats[0]?.value).toMatch(/^\d{3} km$/);
    expect(m?.runs.length).toBeGreaterThan(0);
  });

  it("no profile with fewer than three fixes", () => {
    expect(profileModel(landed(PATH.slice(0, 2)), U)).toBeNull();
  });

  it("reads altitude and speed under the scrubber", () => {
    const m = profileModel(landed(PATH), U);
    if (!m) throw new Error("no model");
    const r = readoutAt(m, DEP + 1150);
    expect(r?.altFt).toBe(25000);
    expect(r?.kmh).toBeGreaterThan(600);
    expect(r?.x).toBeCloseTo(0.3, 2);
  });

  it("formats units", () => {
    expect(distanceText(1000, { ...U, distance: "mi" })).toBe("621 mi");
    expect(altitudeText(38_049, { ...U, altitude: "m" })).toBe("11,600 m");
    expect(speedText(1000, { ...U, speed: "kt" })).toBe("540 kt");
  });

  it("replay puts a filled plane on the path and dots the rest", () => {
    const f = landed(PATH);
    const d = buildRouteData([f], DEP + 4000, "f1", { id: "f1", at: DEP + 1450 });
    expect(d.planes.features).toHaveLength(1);
    expect(d.planes.features[0]?.properties.hollow).toBe(false);
    const kinds = d.lines.features.map((x) => x.properties.kind).sort();
    expect(kinds).toEqual(["done", "todo"]);
    const todo = d.lines.features.find((x) => x.properties.kind === "todo")?.geometry.coordinates;
    expect(todo?.at(-1)).toEqual([-0.45, 51.47]);
    // Another flight's replay doesn't touch this one.
    expect(buildRouteData([f], DEP + 4000, "f1", { id: "x", at: DEP }).planes.features).toEqual([]);
  });
});
