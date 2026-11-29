import { describe, expect, it } from "vitest";
import {
  clampZoom,
  GLOBE_CENTER_LAT,
  GLOBE_FILL,
  globeCenter,
  globeConstrain,
  globeFocus,
  globeMinZoom,
  globeView,
  globeZoomFor,
  greatCirclePoint,
  MAP_MAX_ZOOM,
  zoomForRadius,
} from "../../src/map/camera.ts";
import { STAR_DENSITY, spaceKind, starField } from "../../src/map/space.ts";

/* The globe's camera and the space behind it. */

const phone = { width: 390, height: 844, safeTop: 47, sheetTop: 506, wide: false, panelWidth: 0 };
/** The diameter MapLibre draws for a zoom: 512 * 2^zoom / pi. */
const diameter = (zoom: number) => (512 * 2 ** zoom) / Math.PI;

describe("the globe's world view", () => {
  /** Where the disc lands on screen for a view: centred in the padded area, MapLibre's diameter. */
  function disc(m: typeof phone) {
    const v = globeView(m);
    const d = diameter(v.zoom);
    const cx = v.padding.left + (m.width - v.padding.left - v.padding.right) / 2;
    const cy = v.padding.top + (m.height - v.padding.top - v.padding.bottom) / 2;
    return { d, left: cx - d / 2, right: cx + d / 2, top: cy - d / 2, bottom: cy + d / 2 };
  }

  it("fits the whole disc in the room: below the button row, above the sheet, 16 px from the sides", () => {
    for (const m of [
      phone,
      { ...phone, sheetTop: 420 }, // a taller sheet
      { ...phone, width: 320, height: 568, sheetTop: 341, safeTop: 20 },
      { ...phone, width: 430, height: 932, sheetTop: 560 },
    ]) {
      const r = disc(m);
      expect(r.top).toBeGreaterThanOrEqual(m.safeTop + 8 + 44 + 12 - 0.01);
      expect(r.bottom).toBeLessThanOrEqual(m.sheetTop - 16 + 0.01);
      expect(r.left).toBeGreaterThanOrEqual(16 - 0.01);
      expect(r.right).toBeLessThanOrEqual(m.width - 16 + 0.01);
    }
  });

  it("is as big as that room allows: width-limited on a phone, height-limited when the sheet is tall", () => {
    const a = disc(phone);
    expect(a.d).toBeCloseTo(390 - 32, 5); // the room is 358 wide and 379 high
    const tall = { ...phone, sheetTop: 420 };
    const b = disc(tall);
    expect(b.d).toBeCloseTo(tall.sheetTop - 16 - (tall.safeTop + 64), 5);
    expect(b.d).toBeLessThan(390 - 32);
  });

  it("derives the zoom from the room's width and height", () => {
    const narrow = globeView({ ...phone, width: 320, height: 568, sheetTop: 341, safeTop: 20 });
    const wide = globeView({ ...phone, width: 430, height: 932, sheetTop: 560 });
    expect(wide.zoom).toBeGreaterThan(globeView(phone).zoom);
    expect(narrow.zoom).toBeLessThan(globeView(phone).zoom);
    expect(globeZoomFor(390, 10_000)).toBeCloseTo(
      Math.log2((GLOBE_FILL * 390 * Math.PI) / 512),
      10,
    );
    expect(globeZoomFor(390, 200)).toBeCloseTo(Math.log2((200 * Math.PI) / 512), 10);
  });

  it("recomputes with the sheet: a higher detent makes a smaller globe", () => {
    expect(globeView({ ...phone, sheetTop: 400 }).zoom).toBeLessThan(globeView(phone).zoom);
  });

  it("keeps the panel's width out of the room in the wide layout", () => {
    const v = globeView({
      width: 1280,
      height: 800,
      safeTop: 0,
      sheetTop: 0,
      wide: true,
      panelWidth: 420,
    });
    expect(v.padding.left).toBe(432);
    expect(v.padding.right).toBe(0);
  });

  it("opens tilted north, on the box's middle longitude", () => {
    expect(globeCenter(null)[1]).toBe(GLOBE_CENTER_LAT);
    expect(
      globeCenter([
        [10, 0],
        [50, 60],
      ]),
    ).toEqual([30, 35]);
    expect(
      globeCenter([
        [200, 0],
        [220, 10],
      ])[0],
    ).toBe(-150);
  });
});

describe("what the world view centres on", () => {
  it("is the plane while it is in the air, with the latitude held to +-35", () => {
    expect(globeFocus([-150, 30], [[-122, 37]])).toEqual([-150, 30]);
    expect(globeFocus([30, 60], null)).toEqual([30, 35]);
    expect(globeFocus([30, -60], null)).toEqual([30, -35]);
  });

  it("is the route's midpoint when no plane is up", () => {
    const route: [number, number][] = [
      [4.7, 52.3],
      [30, 45],
      [60, 40],
      [90, 35],
      [116.6, 40.1],
    ];
    expect(globeFocus(null, route)).toEqual([60, 35]);
  });

  it("wraps the longitude and says nothing when there is no flight", () => {
    expect(globeFocus([190, 10], null)).toEqual([-170, 10]);
    expect(globeFocus(null, null)).toBeNull();
    expect(globeFocus(null, [])).toBeNull();
  });
});

describe("calibrating the world view's zoom against the drawn rim", () => {
  it("scales the zoom by the ratio of the wanted and the measured radius", () => {
    expect(zoomForRadius(1, 200, 100)).toBeCloseTo(0, 10);
    expect(zoomForRadius(1, 100, 200)).toBeCloseTo(2, 10);
    expect(zoomForRadius(1.1, 179, 179)).toBeCloseTo(1.1, 10);
  });

  it("keeps the zoom when nothing could be measured", () => {
    expect(zoomForRadius(1.2, 0, 100)).toBe(1.2);
    expect(zoomForRadius(1.2, Number.NaN, 100)).toBe(1.2);
  });

  it("finds the point 89 degrees out along a bearing, on the rim", () => {
    const east = greatCirclePoint([0, 0], 89, 90);
    expect(east[0]).toBeCloseTo(89, 6);
    expect(east[1]).toBeCloseTo(0, 6);
    const north = greatCirclePoint([10, 35], 89, 0);
    // 35 + 89 = 124: over the pole, 56 N on the far side.
    expect(north[1]).toBeCloseTo(56, 6);
    expect(north[0]).toBeCloseTo(-170, 6);
    const [lon, lat] = greatCirclePoint([10, 35], 89, 90);
    expect(lat).toBeGreaterThan(0);
    expect(lon).toBeGreaterThan(10);
  });
});

describe("the globe's limits", () => {
  it("floors the zoom below the opening view and keeps MapLibre's ceiling", () => {
    const floor = globeMinZoom(phone);
    expect(floor).toBeLessThan(globeView(phone).zoom);
    expect(globeConstrain(0, 0, floor - 3, floor).zoom).toBe(floor);
    expect(globeConstrain(0, 0, 30, floor).zoom).toBe(MAP_MAX_ZOOM);
    expect(clampZoom(5, floor)).toBe(5);
  });

  it("keeps the centre off the poles but does not lock the north edge", () => {
    expect(globeConstrain(10, 90, 3, 1).lat).toBe(85);
    expect(globeConstrain(10, -90, 3, 1).lat).toBe(-85);
    // Mercator would pull this centre south to keep the world's edge at the top.
    expect(globeConstrain(10, 80, 1.2, 1).lat).toBe(80);
    expect(globeConstrain(190, 10, 3, 1).lng).toBe(190);
  });
});

describe("spaceKind", () => {
  it("is dark space on the globe, pale only for the Map mode in the light theme", () => {
    expect(spaceKind({ flat: false, satellite: true, dark: true })).toBe("dark");
    expect(spaceKind({ flat: false, satellite: true, dark: false })).toBe("dark");
    expect(spaceKind({ flat: false, satellite: false, dark: true })).toBe("dark");
    expect(spaceKind({ flat: false, satellite: false, dark: false })).toBe("pale");
  });

  it("is none on the flat visa map, whatever the theme", () => {
    expect(spaceKind({ flat: true, satellite: false, dark: true })).toBe("none");
    expect(spaceKind({ flat: true, satellite: true, dark: false })).toBe("none");
  });
});

describe("starField", () => {
  const stars = starField(230);

  it("makes ~230 stars on a 390 x 844 area, the same every time", () => {
    expect(Math.round(STAR_DENSITY * 390 * 844)).toBe(230);
    expect(stars).toHaveLength(230);
    expect(starField(230)).toEqual(stars);
  });

  it("keeps alpha in 0.15-0.9 and radius in 0.5-1.8, mostly faint and small", () => {
    for (const s of stars) {
      expect(s.alpha).toBeGreaterThanOrEqual(0.15);
      expect(s.alpha).toBeLessThanOrEqual(0.9);
      expect(s.radius).toBeGreaterThanOrEqual(0.5);
      expect(s.radius).toBeLessThanOrEqual(1.8);
      expect(s.x).toBeGreaterThanOrEqual(0);
      expect(s.x).toBeLessThan(1);
      expect(s.y).toBeGreaterThanOrEqual(0);
      expect(s.y).toBeLessThan(1);
    }
    expect(stars.filter((s) => s.alpha < 0.4).length).toBeGreaterThan(stars.length / 2);
  });
});
