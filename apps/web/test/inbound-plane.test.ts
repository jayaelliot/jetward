import { describe, expect, it } from "vitest";
import { inboundInAir, inboundPlane } from "../src/flights/inbound-plane.ts";
import { buildRouteData } from "../src/map/route-layers.ts";
import { DEP, flight } from "./fixture.ts";

/** AMS→LHR, not yet left; the aircraft seen `ago` seconds before `now`. */
function upcoming(fix: { lat: number; lon: number; onGround?: boolean; trackDeg?: number }) {
  const f = flight();
  f.state.tail = "PH-BXA";
  f.adsb = {
    takeoffAt: null,
    landedAt: null,
    lastFix: { at: DEP - 3600, gsKt: 400, altFt: 20000, onGround: false, trackDeg: 90, ...fix },
  };
  return f;
}

describe("where is my plane", () => {
  const now = DEP - 3600 + 60;

  it("parked at our origin", () => {
    const f = upcoming({ lat: 52.31, lon: 4.77, onGround: true });
    expect(inboundPlane(f, now)?.kind).toBe("parked");
  });

  it("in the air and heading our way, with an arrival estimate", () => {
    // Over the North Sea west of AMS, flying east.
    const p = inboundPlane(upcoming({ lat: 52.5, lon: 2.0, trackDeg: 90 }), now);
    expect(p?.kind).toBe("inbound");
    if (p?.kind !== "inbound") return;
    expect(p.km).toBeGreaterThan(150);
    expect(p.eta).toBeGreaterThan(now);
    expect(p.tail).toBe("PH-BXA");
  });

  it("flying somewhere else", () => {
    expect(inboundPlane(upcoming({ lat: 52.5, lon: 2.0, trackDeg: 270 }), now)?.kind).toBe("away");
  });

  it("nothing once we took off, or with an old fix", () => {
    const f = upcoming({ lat: 52.5, lon: 2.0 });
    expect(inboundPlane(f, DEP - 3600 + 40 * 60)).toBeNull();
    f.state.times.rwyDep.actual = DEP + 600;
    expect(inboundPlane(f, now)).toBeNull();
  });

  it("the map shows the aircraft where it is", () => {
    const d = buildRouteData([upcoming({ lat: 52.5, lon: 2.0 })], now, "f1");
    expect(d.planes.features[0]?.geometry.coordinates).toEqual([2.0, 52.5]);
    expect(d.planes.features[0]?.properties.hollow).toBe(false);
  });

  it("in the air before our take-off (the inbound view applies)", () => {
    expect(inboundInAir(upcoming({ lat: 52.5, lon: 2.0 }), now)).toBe(true);
    // Heading away still counts: it is in the air.
    expect(inboundInAir(upcoming({ lat: 52.5, lon: 2.0, trackDeg: 270 }), now)).toBe(true);
    expect(inboundInAir(upcoming({ lat: 52.31, lon: 4.77, onGround: true }), now)).toBe(false);
    expect(inboundInAir({ ...upcoming({ lat: 52.5, lon: 2.0 }), manual: true }, now)).toBe(false);
    expect(inboundInAir(flight(), now)).toBe(false);
  });

  it("inbound focus: a dashed leg from the plane to our origin, and the camera frames only those", () => {
    const f = upcoming({ lat: 52.5, lon: 2.0 });
    const plain = buildRouteData([f], now, "f1");
    expect(plain.lines.features.some((l) => l.properties.kind === "inbound")).toBe(false);
    const d = buildRouteData([f], now, "f1", null, "f1");
    const leg = d.lines.features.find((l) => l.properties.kind === "inbound");
    expect(leg?.geometry.coordinates[0]).toEqual([2.0, 52.5]);
    const end = leg?.geometry.coordinates.at(-1);
    expect(end?.[0]).toBeCloseTo(4.76, 1);
    expect(end?.[1]).toBeCloseTo(52.3, 1);
    // The fit covers the plane and our origin, not LHR.
    expect(d.coords).toHaveLength(2);
    expect(d.key).not.toBe(plain.key);
    // Not our flight, or no longer in the air: no focus.
    expect(buildRouteData([f], now, "f1", null, "other").coords.length).toBeGreaterThan(2);
    const g = upcoming({ lat: 52.31, lon: 4.77, onGround: true });
    expect(
      buildRouteData([g], now, "f1", null, "f1").lines.features.some(
        (l) => l.properties.kind === "inbound",
      ),
    ).toBe(false);
  });
});
