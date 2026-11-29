import { describe, expect, it } from "vitest";
import { cardMapGeometry, defaultShareYear, MAP_SCALE } from "../src/pages/passport/year-card.ts";

describe("share a year", () => {
  it("offers last year during January, else the latest", () => {
    expect(defaultShareYear([2024, 2025, 2026], new Date(2026, 0, 12))).toBe(2025);
    expect(defaultShareYear([2024, 2025, 2026], new Date(2026, 5, 12))).toBe(2026);
    expect(defaultShareYear([2024], new Date(2026, 0, 12))).toBe(2024);
    expect(defaultShareYear([], new Date())).toBeNull();
  });
});

describe("the share card's route map", () => {
  const A = {
    AMS: { lat: 52.31, lon: 4.76 },
    PEK: { lat: 40.08, lon: 116.58 },
    HKG: { lat: 22.31, lon: 113.92 },
  };
  const route = (a: "AMS" | "PEK", b: "PEK" | "HKG") => ({
    a,
    b,
    aLatLon: A[a],
    bLatLon: A[b],
    count: 1,
    widthPx: 2,
    touchesHome: a === "AMS",
  });
  const airports = Object.entries(A).map(([iata, c]) => ({ iata, ...c, weight: 1 }));

  it("keeps every dot and label inside the frame, with room around them", () => {
    const g = cardMapGeometry([route("AMS", "PEK"), route("PEK", "HKG")], airports, "AMS");
    const room = 24; // logical px, about 50 px on the card
    for (const d of g.dots) {
      expect(d.x - d.r).toBeGreaterThan(room);
      expect(d.x + d.r).toBeLessThan(g.w - room);
      expect(d.y - d.r).toBeGreaterThan(room);
      expect(d.y + d.r).toBeLessThan(g.h - room);
    }
    // Every airport keeps its label, and the text (3 capitals) stays inside the frame.
    expect(g.labels.map((l) => l.iata).sort()).toEqual(["AMS", "HKG", "PEK"]);
    const textW = 3 * 8.4;
    for (const l of g.labels) {
      const x0 = l.anchor === "start" ? l.x : l.anchor === "end" ? l.x - textW : l.x - textW / 2;
      expect(x0).toBeGreaterThanOrEqual(0);
      expect(x0 + textW).toBeLessThanOrEqual(g.w);
      expect(l.y).toBeLessThanOrEqual(g.h);
      expect(l.y - 9).toBeGreaterThanOrEqual(0);
    }
  });

  it("is laid out at 1/MAP_SCALE of the frame", () => {
    const g = cardMapGeometry([route("AMS", "PEK")], airports, "AMS");
    expect(g.w * MAP_SCALE).toBeCloseTo(936);
    expect(g.h * MAP_SCALE).toBeCloseTo(560);
  });
});
