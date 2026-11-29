import { describe, expect, it } from "vitest";
import { easePress, glintX } from "../src/ui/rim-math.ts";

describe("glintX", () => {
  it("is the lens centre measured from the bar's left edge", () => {
    expect(glintX({ left: 124, width: 100 }, { left: 14, width: 300 })).toBe(160);
  });

  it("does not move when the lens swells around its centre", () => {
    const rest = glintX({ left: 100, width: 100 }, { left: 0, width: 300 });
    const swollen = glintX({ left: 92, width: 116 }, { left: 0, width: 300 });
    expect(swollen).toBe(rest);
  });

  it("is -1 (no glint) without a lens", () => {
    expect(glintX(null, { left: 0, width: 300 })).toBe(-1);
  });
});

describe("easePress", () => {
  it("moves a fraction of the way towards the target", () => {
    expect(easePress(0, 1, 0.5)).toBe(0.5);
    expect(easePress(1, 0, 0.5)).toBe(0.5);
  });

  it("snaps to the target once close, so the frame loop can stop", () => {
    let v = 0;
    for (let i = 0; i < 40; i++) v = easePress(v, 1);
    expect(v).toBe(1);
  });

  it("stays put at the target", () => {
    expect(easePress(0, 0)).toBe(0);
  });
});
