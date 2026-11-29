import { describe, expect, it } from "vitest";
import { AX_MIN_ROOT_PX, isAxRootSize } from "../src/lib/type-scale.ts";

describe("isAxRootSize", () => {
  it("stays off up to xxLarge and turns on from xxxLarge (23 px)", () => {
    expect(AX_MIN_ROOT_PX).toBe(23);
    for (const px of [14, 17, 19, 21, 22.9]) expect(isAxRootSize(px)).toBe(false);
    for (const px of [23, 28, 33, 40, 47, 53]) expect(isAxRootSize(px)).toBe(true);
  });
  it("ignores a size it couldn't read", () => {
    expect(isAxRootSize(Number.NaN)).toBe(false);
  });
});
