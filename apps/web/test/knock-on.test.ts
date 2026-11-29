import { CONFIG, type FlightView, type PositionFix } from "@jetward/core";
import { describe, expect, it } from "vitest";
import { knockOn } from "../src/flights/knock-on.ts";
import { DEP, flight } from "./fixture.ts";

const TURN = CONFIG.alerts.inboundTurnaround;
const MIN = 60;

/** Our flight leaves at DEP; the inbound leg is due at our origin at `arr` (or has no time). */
function withInbound(
  arr: number | null,
  over: Partial<NonNullable<FlightView["inbound"]>> = {},
): FlightView {
  const f = flight();
  f.inbound = { flight: "KL 1002", origin: "LHR", status: "departed", arr, ...over };
  return f;
}

/** A fix 200 km west of AMS heading east at 400 kt: lands in about 28 min, plus the approach. */
const NOW = DEP - 3600;
const FIX: PositionFix = {
  lat: 52.3,
  lon: 1.9,
  at: NOW - 30,
  gsKt: 400,
  altFt: 20000,
  onGround: false,
  trackDeg: 90,
};

describe("knockOn", () => {
  it("says nothing without any estimate", () => {
    expect(knockOn(withInbound(null), null, NOW)).toBeNull();
    // A stale fix is no estimate either.
    expect(knockOn(flight(), { ...FIX, at: NOW - 15 * MIN }, NOW)).toBeNull();
  });

  it("says nothing once we are off the gate, or without a departure time", () => {
    const f = withInbound(DEP - 60 * MIN);
    f.state.times.gateDep.actual = DEP + MIN;
    expect(knockOn(f, FIX, NOW)).toBeNull();
    const g = withInbound(DEP - 60 * MIN);
    g.state.times.gateDep = {};
    expect(knockOn(g, FIX, NOW)).toBeNull();
  });

  it("on time: lands well before we need it", () => {
    const k = knockOn(withInbound(DEP - 60 * MIN), null, NOW);
    expect(k).toMatchObject({
      source: "aerodatabox",
      lands: DEP - 60 * MIN,
      leaves: DEP - 60 * MIN + TURN,
      dep: DEP,
      late: false,
    });
    expect(k?.lateBy).toBe(-25 * MIN);
  });

  it("late by 4 minutes is not worth a warning, by 5 it is", () => {
    // leaves - dep = arr + 35 min - DEP.
    const four = knockOn(withInbound(DEP - TURN + 4 * MIN), null, NOW);
    expect(four?.lateBy).toBe(4 * MIN);
    expect(four?.late).toBe(false);
    const five = knockOn(withInbound(DEP - TURN + 5 * MIN), null, NOW);
    expect(five?.lateBy).toBe(5 * MIN);
    expect(five?.late).toBe(true);
  });

  it("late by 40 minutes", () => {
    const k = knockOn(withInbound(DEP - TURN + 40 * MIN), null, NOW);
    expect(k?.late).toBe(true);
    expect(k?.lateBy).toBe(40 * MIN);
    expect(k?.leaves).toBe(DEP + 40 * MIN);
  });

  it("uses our current best departure, not the timetable", () => {
    const f = withInbound(DEP - TURN + 20 * MIN);
    f.state.times.gateDep.estimated = DEP + 20 * MIN;
    const k = knockOn(f, null, NOW);
    expect(k?.dep).toBe(DEP + 20 * MIN);
    expect(k?.late).toBe(false);
  });

  it("across midnight the sums still hold", () => {
    const dep = Date.parse("2026-11-10T23:50:00Z") / 1000;
    const f = withInbound(dep - TURN + 25 * MIN);
    f.state.times.gateDep = { scheduled: dep };
    const k = knockOn(f, null, dep - 3600);
    expect(k?.leaves).toBe(dep + 25 * MIN); // 00:15 the next day
    expect(new Date((k?.leaves ?? 0) * 1000).toISOString()).toBe("2026-11-11T00:15:00.000Z");
    expect(k?.lateBy).toBe(25 * MIN);
    expect(k?.late).toBe(true);
  });

  it("AeroDataBox wins over the plane's own fix", () => {
    const k = knockOn(withInbound(DEP - 50 * MIN), FIX, NOW);
    expect(k?.source).toBe("aerodatabox");
    expect(k?.lands).toBe(DEP - 50 * MIN);
  });

  it("falls back to the plane's fix without an AeroDataBox arrival", () => {
    const k = knockOn(withInbound(null, {}), FIX, NOW);
    expect(k?.source).toBe("adsb");
    expect(k?.lands).toBeGreaterThan(NOW);
    expect(k?.lands).toBeLessThan(NOW + 60 * MIN);
    expect(k?.leaves).toBe((k?.lands ?? 0) + TURN);
  });

  it("falls back to the fix when the inbound leg is cancelled", () => {
    const k = knockOn(withInbound(DEP - 50 * MIN, { status: "cancelled" }), FIX, NOW);
    expect(k?.source).toBe("adsb");
  });

  it("a flight with no inbound leg at all uses the fix too", () => {
    expect(knockOn(flight(), FIX, NOW)?.source).toBe("adsb");
  });
});
