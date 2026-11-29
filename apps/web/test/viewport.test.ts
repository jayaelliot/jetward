import { describe, expect, it } from "vitest";
import { DESKTOP_MIN_PX, isDesktopWidth, panelWidth, WIDE_MIN_PX } from "../src/shell/viewport.ts";

describe("desktop viewport threshold", () => {
  it("starts the desktop tier at 1100 px without changing the wide threshold", () => {
    expect(DESKTOP_MIN_PX).toBe(1100);
    expect(isDesktopWidth(1099)).toBe(false);
    expect(isDesktopWidth(1100)).toBe(true);
    expect(WIDE_MIN_PX).toBe(720);
    expect(panelWidth(1100)).toBeGreaterThanOrEqual(360);
  });
});
