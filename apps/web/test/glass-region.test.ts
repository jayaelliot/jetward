import { describe, expect, it } from "vitest";
import {
  attachStageCanvas,
  detachStageCanvas,
  emitStageFrame,
  getStageCanvas,
  onStageFrame,
  requestStageFrame,
} from "../src/map/stage.ts";
import { glassRegion } from "../src/ui/glass-region.ts";

const BTN = { left: 100, top: 60, width: 44, height: 44 };

describe("glassRegion", () => {
  it("takes the button box plus padding, scaled to the map's pixels", () => {
    const r = glassRegion(BTN, 40, 3, 1200, 2400, 2);
    // x: (100 - 40) * 3 = 180, y: (60 - 40) * 3 = 60, size (44 + 80) * 3 = 372 -> 248 in the copy
    expect(r).toEqual({ sx: 180, sy: 60, sw: 372, sh: 372, dx: 0, dy: 0, dw: 248, dh: 248 });
  });

  it("fills the copy canvas exactly when fully inside the map", () => {
    const r = glassRegion(BTN, 40, 2, 2000, 2000, 2);
    expect(r?.dw).toBe((44 + 80) * 2);
    expect(r?.dh).toBe((44 + 80) * 2);
  });

  it("clips at the top and left edge and moves the destination to match", () => {
    const r = glassRegion({ left: 14, top: 8, width: 44, height: 44 }, 40, 2, 800, 800, 2);
    // wanted starts at (-26, -32) css = (-52, -64) map px
    expect(r?.sx).toBe(0);
    expect(r?.sy).toBe(0);
    expect(r?.dx).toBe(52);
    expect(r?.dy).toBe(64);
    expect(r?.sw).toBe(248 - 52);
  });

  it("clips at the bottom and right edge", () => {
    const r = glassRegion({ left: 330, top: 0, width: 44, height: 44 }, 40, 1, 390, 700, 1);
    expect(r?.sx).toBe(290);
    expect(r?.sw).toBe(100); // 390 - 290
    expect(r?.dw).toBe(100);
  });

  it("keeps the ratio when the map pixel ratio differs from the copy's", () => {
    const r = glassRegion({ left: 0, top: 0, width: 44, height: 44 }, 40, 3, 3000, 3000, 2);
    expect(r?.sw).toBe((44 + 40) * 3);
    expect(r?.dw).toBe((44 + 40) * 2);
    expect(r?.dx).toBe(80);
  });

  it("is null when the button is off the map or has no size", () => {
    const off = { left: 5000, top: 0, width: 44, height: 44 };
    expect(glassRegion(off, 40, 1, 400, 400, 1)).toBeNull();
    expect(glassRegion({ left: 0, top: 0, width: 0, height: 0 }, 0, 1, 400, 400, 1)).toBeNull();
  });
});

describe("stage canvas hub", () => {
  it("wakes the map on attach, forwards frames and tells subscribers on detach", () => {
    let repaints = 0;
    let frames = 0;
    const off = onStageFrame(() => frames++);
    const cv = {} as HTMLCanvasElement;
    attachStageCanvas(cv, () => repaints++);
    expect(getStageCanvas()).toBe(cv);
    expect(repaints).toBe(1);
    requestStageFrame();
    expect(repaints).toBe(2);
    emitStageFrame();
    expect(frames).toBe(1);
    detachStageCanvas();
    expect(getStageCanvas()).toBeNull();
    expect(frames).toBe(2);
    requestStageFrame(); // no repaint registered: a no-op
    expect(repaints).toBe(2);
    off();
    emitStageFrame();
    expect(frames).toBe(2);
  });
});
