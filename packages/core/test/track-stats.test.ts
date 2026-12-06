import { describe, expect, it } from "vitest";
import { fixAt, type TrackFix, trackStats } from "../src/track.ts";

const AMS = { lat: 52.31, lon: 4.76 };
const LHR = { lat: 51.47, lon: -0.45 };
const T = 1_800_000_000;

/** AMS → LHR every 5 min, climbing to 30,000 ft and back down. */
const path: TrackFix[] = [
  { at: T, lat: 52.3, lon: 4.6, altFt: 3000 },
  { at: T + 300, lat: 52.2, lon: 3.6, altFt: 20000 },
  { at: T + 600, lat: 52.0, lon: 2.6, altFt: 30000 },
  { at: T + 900, lat: 51.8, lon: 1.4, altFt: 30000 },
  { at: T + 1200, lat: 51.6, lon: 0.4, altFt: 12000 },
  { at: T + 1500, lat: 51.48, lon: -0.35, altFt: 1500 },
];

describe("track stats", () => {
  it("sums a complete path and compares it with the direct line", () => {
    const st = trackStats(path, AMS, LHR);
    expect(st.directKm).toBe(369);
    expect(st.flownKm).toBeGreaterThan(st.directKm);
    expect(st.detourPct).toBeGreaterThanOrEqual(0);
    expect(st.detourPct).toBeLessThan(10);
    expect(st.topFt).toBe(30000);
    expect(st.fastestKmh).toBeGreaterThan(700);
    expect(st.seenSec).toBe(1500);
  });

  it("a hole over 15 min, or a path starting far out, gives no flown distance", () => {
    const holed = path.filter((_, i) => i !== 2 && i !== 3 && i !== 4);
    expect(trackStats(holed, AMS, LHR).flownKm).toBeNull();
    expect(trackStats(path.slice(2), AMS, LHR).flownKm).toBeNull();
    expect(trackStats(path.slice(2), AMS, LHR).detourPct).toBeNull();
  });

  it("finds the plane between two fixes, with altitude and heading", () => {
    const p = fixAt(path, T + 450);
    expect(p?.lat).toBeCloseTo(52.1, 5);
    expect(p?.lon).toBeCloseTo(3.1, 5);
    expect(p?.altFt).toBe(25000);
    expect(p?.headingDeg).toBeGreaterThan(250);
    expect(p?.headingDeg).toBeLessThan(290);
    // Before the first fix and after the last: clamped to the ends.
    expect(fixAt(path, T - 100)?.lat).toBe(52.3);
    expect(fixAt(path, T + 9999)?.lat).toBe(51.48);
  });

  it("interpolates across the antimeridian", () => {
    const p = fixAt(
      [
        { at: 0, lat: 40, lon: 179, altFt: 35000 },
        { at: 100, lat: 40, lon: -179, altFt: 35000 },
      ],
      50,
    );
    expect(Math.abs(p?.lon ?? 0)).toBeCloseTo(180, 5);
  });
});
