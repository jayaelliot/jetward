import { describe, expect, it } from "vitest";
import {
  boundsOf,
  cameraPadding,
  centerLatRange,
  clampZoom,
  EUROPE,
  fitDuration,
  globeRoom,
  MAP_MAX_ZOOM,
  MIN_MAP_PX,
  minZoomFor,
  northCenterLimit,
  passportBand,
  visaRoom,
} from "../src/map/camera.ts";

const phone = { width: 390, height: 844, safeTop: 47, sheetTop: 506, wide: false, panelWidth: 0 };

describe("cameraPadding", () => {
  it("clears the map buttons on top, and the sheet and the map credit below", () => {
    expect(cameraPadding(phone)).toEqual({
      top: 47 + 8 + 44 + 24,
      bottom: 844 - 506 + 40,
      left: 48,
      right: 48,
    });
  });

  it("adds the panel on the left in the wide layout and ignores the sheet", () => {
    const p = cameraPadding({
      ...phone,
      width: 1280,
      height: 800,
      safeTop: 0,
      wide: true,
      panelWidth: 420,
    });
    expect(p).toEqual({ top: 76, bottom: 32, left: 48 + 420 + 12, right: 48 });
  });

  it("stays at 32 px at the bottom in the wide layout without the desktop flag", () => {
    const p = cameraPadding({
      width: 1440,
      height: 900,
      safeTop: 0,
      sheetTop: 900 - 12 - 96,
      wide: true,
      panelWidth: 420,
    });
    expect(p.bottom).toBe(32);
  });

  it("keeps the desktop Passport's fixed bottom slot clear while retaining the left panel", () => {
    const p = cameraPadding({
      width: 1440,
      height: 900,
      safeTop: 0,
      sheetTop: 900 - 12 - 96,
      wide: true,
      panelWidth: 420,
      desktop: true,
    });
    expect(p).toEqual({ top: 96, bottom: 12 + 96 + 40, left: 48 + 420 + 12, right: 48 });
  });

  it("uses the measured desktop top when given, else the safe area plus 96", () => {
    const m = {
      width: 1440,
      height: 900,
      safeTop: 0,
      sheetTop: 900 - 12 - 96,
      wide: true,
      panelWidth: 420,
      desktop: true,
    };
    expect(cameraPadding({ ...m, desktopTop: 140 }).top).toBe(140);
    expect(cameraPadding({ ...m, safeTop: 20 }).top).toBe(116);
    // Ignored off the desktop tier.
    expect(cameraPadding({ ...m, desktop: false, desktopTop: 140 }).top).toBe(8 + 44 + 24);
  });

  it("shrinks the paddings so at least 120 px of map stays", () => {
    const tiny = { ...phone, width: 320, height: 300, safeTop: 20, sheetTop: 200 };
    const p = cameraPadding(tiny);
    expect(tiny.height - p.top - p.bottom).toBeGreaterThanOrEqual(MIN_MAP_PX);
    expect(p.top).toBeGreaterThan(0);
    const narrow = cameraPadding({ ...phone, width: 600, wide: true, panelWidth: 460 });
    expect(600 - narrow.left - narrow.right).toBeGreaterThanOrEqual(MIN_MAP_PX);
  });

  it("works at 320 × 568 with the low detent at 60%", () => {
    const p = cameraPadding({ ...phone, width: 320, height: 568, safeTop: 20, sheetTop: 341 });
    expect(568 - p.top - p.bottom).toBe(568 - 96 - 267);
  });
});

describe("boundsOf", () => {
  it("boxes every coordinate", () => {
    expect(
      boundsOf([
        [4.76, 52.3],
        [116.6, 40.1],
        [-0.45, 51.47],
      ]),
    ).toEqual([
      [-0.45, 40.1],
      [116.6, 52.3],
    ]);
  });
  it("returns null for nothing or a single point (never fit a box of no size)", () => {
    expect(boundsOf([])).toBeNull();
    expect(
      boundsOf([
        [4, 52],
        [4, 52],
      ]),
    ).toBeNull();
  });
  it("keeps unwrapped longitudes and clamps latitude", () => {
    expect(
      boundsOf([
        [170, 89],
        [200, -10],
      ]),
    ).toEqual([
      [170, -10],
      [200, 85],
    ]);
  });
  it("Europe is the empty frame", () => {
    expect(EUROPE).toEqual([
      [-12, 34],
      [32, 62],
    ]);
  });
});

describe("fitDuration", () => {
  it("600 ms, none under Reduce Motion or for the first fit", () => {
    expect(fitDuration(false, false)).toBe(600);
    expect(fitDuration(true, false)).toBe(0);
    expect(fitDuration(false, true)).toBe(0);
  });
});

describe("zoom floor", () => {
  it("stops zooming out when the world is as wide as the map", () => {
    expect(minZoomFor(512)).toBe(0);
    expect(minZoomFor(1024)).toBe(1);
    expect(minZoomFor(390)).toBeCloseTo(-0.393, 3);
    expect(minZoomFor(0)).toBe(0);
  });

  it("clamps between the floor and MapLibre's ceiling", () => {
    expect(clampZoom(-3, minZoomFor(390))).toBeCloseTo(minZoomFor(390));
    expect(clampZoom(4, 1)).toBe(4);
    expect(clampZoom(30, 1)).toBe(MAP_MAX_ZOOM);
  });
});

describe("northCenterLimit (north edge held at the top)", () => {
  it("puts the centre on the equator when the world is exactly twice the half-height", () => {
    // world 1024 px (zoom 1), centre 512 px below the top: the north edge sits at the top.
    expect(northCenterLimit(1, 512)).toBeCloseTo(0, 6);
  });
  it("allows about 66.5° N when the half-height is a quarter of the world", () => {
    expect(northCenterLimit(1, 256)).toBeCloseTo(66.513, 2);
  });
  it("sends the centre to 85° S when the world is too short", () => {
    expect(northCenterLimit(0, 600)).toBe(-85);
  });
  it("never goes past 85° N", () => {
    expect(northCenterLimit(10, 10)).toBe(85);
  });
});

describe("passportBand", () => {
  const frame = { ...phone, sheetTop: 844 - 12 - 132 };
  it("never lets the world be shorter than the band between the chips and the card", () => {
    const b = passportBand(frame);
    const pad = cameraPadding(frame);
    const visible = 844 - pad.bottom;
    // The world's height at the minimum zoom runs from the screen top to the card's top (a tall
    // phone: higher than the width floor), and so is taller than the band between chips and card.
    expect(512 * 2 ** b.minZoom).toBeCloseTo(visible, 3);
    expect(512 * 2 ** b.minZoom).toBeGreaterThan(844 - pad.top - pad.bottom);
    expect(b.minZoom).toBeGreaterThan(minZoomFor(390));
    // The centre sits halfway between the paddings; the band spans screen top to the card's top.
    expect(b.above).toBe((844 + pad.top - pad.bottom) / 2);
    expect(b.above + b.below).toBe(844 - pad.bottom);
  });
  it("on a wide window the width floor is the one that bites", () => {
    const wide = {
      width: 1280,
      height: 800,
      safeTop: 0,
      sheetTop: 650,
      wide: true,
      panelWidth: 360,
    };
    expect(passportBand(wide).minZoom).toBe(minZoomFor(1280));
  });
  it("reserves the desktop Passport stats slot below the globe", () => {
    const desktop = passportBand({
      width: 1440,
      height: 900,
      safeTop: 0,
      sheetTop: 900 - 12 - 96,
      wide: true,
      panelWidth: 420,
      desktop: true,
    });
    expect(desktop.minZoom).toBe(minZoomFor(1440));
    expect(desktop.below).toBeLessThan(900 - (12 + 96 + 40));
  });
  it("at the minimum zoom the centre can only sit where the world fills the band", () => {
    const b = passportBand(frame);
    const [south, north] = centerLatRange(b.minZoom, b);
    expect(south).toBeLessThanOrEqual(north);
    expect(north - south).toBeLessThan(0.01);
  });
  it("zoomed in, the centre is limited by the poles", () => {
    const b = passportBand(frame);
    const [south, north] = centerLatRange(4, b);
    expect(north).toBeLessThan(85);
    expect(south).toBeGreaterThan(-85);
    expect(south).toBeLessThan(north);
  });
});

describe("visaRoom (desktop Passport)", () => {
  const m = {
    width: 1440,
    height: 900,
    safeTop: 0,
    sheetTop: 0,
    wide: true,
    panelWidth: 420,
    desktop: true,
  };
  it("pads past the panel, under the chips and 14 px from the right", () => {
    const room = visaRoom(m);
    expect(room.padding).toEqual({ top: 96, left: 444, right: 14, bottom: 12 });
    expect(room.width).toBe(1440 - 444 - 14);
    expect(room.height).toBe(900 - 96 - 12);
  });
  it("adds the safe area to the top", () => {
    expect(visaRoom({ ...m, safeTop: 20 }).padding.top).toBe(116);
  });
  it("uses the measured desktop top (the legend wrapped to two rows)", () => {
    const room = visaRoom({ ...m, desktopTop: 142 });
    expect(room.padding.top).toBe(142);
    expect(room.height).toBe(900 - 142 - 12);
  });
  it("the globe's room honours it too", () => {
    expect(globeRoom({ ...m, desktopTop: 142 }).padding.top).toBe(142);
    expect(globeRoom(m).padding.top).toBe(96);
  });
  it("never reports an empty box", () => {
    const room = visaRoom({ ...m, width: 300, height: 50 });
    expect(room.width).toBe(1);
    expect(room.height).toBe(1);
  });
});
