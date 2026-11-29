import { describe, expect, it } from "vitest";
import { isoDay } from "../src/ui/Field.tsx";

describe("isoDay", () => {
  it("gives the local calendar day for the Today and Tomorrow chips", () => {
    const now = new Date(2026, 10, 8, 23, 30);
    expect(isoDay(0, now)).toBe("2026-11-08");
    expect(isoDay(1, now)).toBe("2026-11-09");
  });
  it("rolls over month and year ends", () => {
    expect(isoDay(1, new Date(2026, 11, 31, 9))).toBe("2027-01-01");
    expect(isoDay(1, new Date(2028, 1, 28, 9))).toBe("2028-02-29");
  });
});
