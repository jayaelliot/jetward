import { describe, expect, it } from "vitest";
import { headingText, liveAltitudeText, speedKtText, verticalRateText } from "../src/lib/units.ts";

const FT = { distance: "km", altitude: "ft", speed: "kt" } as const;
const M = { distance: "km", altitude: "m", speed: "kmh" } as const;
const MPH = { distance: "mi", altitude: "ft", speed: "mph" } as const;

describe("liveAltitudeText", () => {
  it("rounds to 100 ft above 10,000 ft and to 50 ft below", () => {
    expect(liveAltitudeText(37_024, FT)).toBe("37,000 ft");
    expect(liveAltitudeText(37_051, FT)).toBe("37,100 ft");
    expect(liveAltitudeText(10_000, FT)).toBe("10,000 ft");
    expect(liveAltitudeText(9_980, FT)).toBe("10,000 ft");
    expect(liveAltitudeText(9_949, FT)).toBe("9,950 ft");
    expect(liveAltitudeText(3_024, FT)).toBe("3,000 ft");
    expect(liveAltitudeText(3_026, FT)).toBe("3,050 ft");
  });
  it("rounds metres to 10", () => {
    expect(liveAltitudeText(37_000, M)).toBe("11,280 m");
    expect(liveAltitudeText(2_000, M)).toBe("610 m");
  });
  it("never goes below zero", () => {
    expect(liveAltitudeText(-40, FT)).toBe("0 ft");
  });
});

describe("speedKtText", () => {
  it("knots, km/h and mph", () => {
    expect(speedKtText(472, FT)).toBe("472 kt");
    expect(speedKtText(472, M)).toBe("874 km/h");
    expect(speedKtText(472, MPH)).toBe("543 mph");
  });
});

describe("verticalRateText", () => {
  it("is Level under 200 ft/min either way", () => {
    expect(verticalRateText(0, FT)).toBe("Level");
    expect(verticalRateText(199, FT)).toBe("Level");
    expect(verticalRateText(-199, FT)).toBe("Level");
  });
  it("climbs and descends to the nearest 100", () => {
    expect(verticalRateText(200, FT)).toBe("↑ 200 ft/min");
    expect(verticalRateText(-200, FT)).toBe("↓ 200 ft/min");
    expect(verticalRateText(1_840, FT)).toBe("↑ 1,800 ft/min");
    expect(verticalRateText(-949, FT)).toBe("↓ 900 ft/min");
    expect(verticalRateText(2_960, FT)).toBe("↑ 3,000 ft/min");
  });
  it("metres per second, one decimal", () => {
    expect(verticalRateText(1_800, M)).toBe("↑ 9.1 m/s");
    expect(verticalRateText(-900, M)).toBe("↓ 4.6 m/s");
    expect(verticalRateText(200, M)).toBe("↑ 1.0 m/s");
    expect(verticalRateText(150, M)).toBe("Level");
  });
});

describe("headingText", () => {
  it("the 8-point compass with whole degrees", () => {
    expect(headingText(274)).toBe("274° W");
    expect(headingText(0)).toBe("0° N");
    expect(headingText(5)).toBe("5° N");
    expect(headingText(90)).toBe("90° E");
    expect(headingText(180)).toBe("180° S");
    expect(headingText(315)).toBe("315° NW");
  });
  it("the edges between points go to the next point round", () => {
    expect(headingText(22)).toBe("22° N");
    expect(headingText(22.5)).toBe("23° NE");
    expect(headingText(67)).toBe("67° NE");
    expect(headingText(68)).toBe("68° E");
    expect(headingText(337)).toBe("337° NW");
    expect(headingText(338)).toBe("338° N");
    expect(headingText(359)).toBe("359° N");
  });
  it("wraps 360 and negatives", () => {
    expect(headingText(359.6)).toBe("0° N");
    expect(headingText(360)).toBe("0° N");
    expect(headingText(-90)).toBe("270° W");
  });
});
