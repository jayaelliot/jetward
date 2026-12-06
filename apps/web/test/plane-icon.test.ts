import { describe, expect, it } from "vitest";
import { sdfFromMask } from "../src/map/plane-icon.ts";

describe("sdfFromMask", () => {
  it("puts the edge at alpha 0.75 and fades out over the radius", () => {
    const size = 24;
    const mask = new Uint8Array(size * size);
    // A 8 × 8 square in the middle.
    for (let y = 8; y < 16; y++) for (let x = 8; x < 16; x++) mask[y * size + x] = 1;
    const a = (x: number, y: number) => sdfFromMask(mask, size)[(y * size + x) * 4 + 3] ?? -1;
    const inside = a(11, 11);
    const edgeIn = a(8, 11);
    const edgeOut = a(7, 11);
    const far = a(0, 0);
    expect(inside).toBeGreaterThan(edgeIn);
    expect(edgeIn).toBeGreaterThan(191);
    expect(edgeOut).toBeLessThan(191);
    expect(edgeOut).toBeGreaterThan(far);
    expect(far).toBe(0);
  });
});
