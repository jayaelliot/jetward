import { describe, expect, it } from "vitest";
import { zoomPercent } from "../src/lib/platform.ts";

describe("zoomPercent", () => {
  it("reads 85 % from measured iPhone numbers", () => {
    expect(zoomPercent(393, 462, 991)).toBe(85);
  });
  it("reads 100 % when the window matches the screen", () => {
    expect(zoomPercent(393, 393, 852)).toBe(100);
  });
  it("gives up in landscape and on empty numbers", () => {
    expect(zoomPercent(393, 852, 393)).toBeNull();
    expect(zoomPercent(0, 393, 852)).toBeNull();
  });
});
