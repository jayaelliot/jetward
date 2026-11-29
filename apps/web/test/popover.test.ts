import { describe, expect, it } from "vitest";
import { placePopover, popoverKeyAction } from "../src/ui/usePopover.ts";

const rect = (left: number, width: number, bottom = 100) => ({
  left,
  right: left + width,
  bottom,
  width,
});

describe("placePopover", () => {
  it("nearest: a button in the left half hangs from its left edge", () => {
    expect(placePopover(rect(20, 40), 400, "nearest")).toEqual({ top: 108, left: 20 });
  });

  it("nearest: a button in the right half hangs from its right edge", () => {
    expect(placePopover(rect(340, 40), 400, "nearest")).toEqual({ top: 108, right: 20 });
  });

  it("nearest: the exact middle counts as the left half", () => {
    expect(placePopover(rect(180, 40), 400, "nearest")).toEqual({ top: 108, left: 180 });
  });

  it("keeps 8 px from the viewport edge", () => {
    expect(placePopover(rect(2, 40), 400, "nearest")).toEqual({ top: 108, left: 8 });
    expect(placePopover(rect(360, 44), 400, "nearest")).toEqual({ top: 108, right: 8 });
  });

  it("end: always right-aligned, even in the left half", () => {
    expect(placePopover(rect(20, 40), 400, "end")).toEqual({ top: 108, right: 340 });
    expect(placePopover(rect(340, 40), 400, "end")).toEqual({ top: 108, right: 20 });
  });

  it("rounds fractional rects", () => {
    expect(placePopover(rect(20.4, 40, 99.6), 400, "nearest")).toEqual({ top: 108, left: 20 });
  });
});

describe("popoverKeyAction", () => {
  it("Escape closes and refocuses the button, wherever focus is", () => {
    expect(popoverKeyAction("Escape", true)).toBe("close-refocus");
    expect(popoverKeyAction("Escape", false)).toBe("close-refocus");
  });

  it("Tab closes only when focus is outside the popover", () => {
    expect(popoverKeyAction("Tab", false)).toBe("close");
    expect(popoverKeyAction("Tab", true)).toBeNull();
  });

  it("other keys do nothing", () => {
    expect(popoverKeyAction("ArrowDown", false)).toBeNull();
  });
});
