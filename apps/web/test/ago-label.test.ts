import { describe, expect, it } from "vitest";
import { agoLabel } from "../src/lib/format.ts";

const NOW = 1_800_000_000;

describe("agoLabel", () => {
  it("steps from seconds to days", () => {
    expect(agoLabel(NOW - 20, NOW)).toBe("just now");
    expect(agoLabel(NOW - 5 * 60, NOW)).toBe("5 min ago");
    expect(agoLabel(NOW - 2 * 3600 - 10, NOW)).toBe("2 h ago");
    expect(agoLabel(NOW - 30 * 3600, NOW)).toBe("yesterday");
    expect(agoLabel(NOW - 4 * 86400, NOW)).toBe("4 days ago");
  });
  it("never reads negative when the clocks disagree", () => {
    expect(agoLabel(NOW + 500, NOW)).toBe("just now");
  });
  it("falls back to a date after two weeks", () => {
    expect(agoLabel(NOW - 30 * 86400, NOW)).toMatch(/\d{1,2} \w{3}/);
  });
});
