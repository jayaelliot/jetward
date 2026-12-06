import type { Coord } from "./geo-split.ts";

/*
 * Camera framing: which box to fit and how much of the frame the map really has once
 * the sheet, the map buttons and the side panel are taken away. Pure, so test/camera.test.ts can
 * check the numbers.
 */

export type Bounds = [Coord, Coord];

/** Europe, for an empty home: [west, south, east, north]. */
export const EUROPE: Bounds = [
  [-12, 34],
  [32, 62],
];

/** Fitting never zooms in closer than this (a short hop would fill the screen with streets). */
export const MAX_ZOOM = { home: 6, detail: 7, passport: 5, visa: 5 } as const;

/** MapLibre's own zoom ceiling (its default maxZoom); the custom constraint must keep it. */
export const MAP_MAX_ZOOM = 22;

/**
 * The lowest zoom for a map this wide: the world (512 px per tile at zoom 0) is never narrower
 * than the map, so zooming out stops at one whole world instead of shrinking into a strip of tiny
 * copies.
 */
export function minZoomFor(width: number): number {
  return width > 0 ? Math.log2(width / 512) : 0;
}

/**
 * The highest centre latitude that keeps the world's north edge at or above the top of the map
 * (owner, 2026-11-09: swiping down pushed Europe off and left the land colour above the pole,
 * which reads as grey next to the Arctic sea). `topPx` is how far the map's centre point sits below
 * its top edge. The south needs no such limit: beyond 85° S the sea colour joins the sea
 * where Antarctica used to be (it is not drawn).
 * When the world is shorter than that, the centre goes as far south as allowed (85° S).
 */
export function northCenterLimit(zoom: number, topPx: number): number {
  const world = 512 * 2 ** zoom;
  const f = topPx / world; // the centre's Mercator y (0 = north edge, 1 = south) with the edge at the top
  if (!(f < 1)) return -85;
  if (f <= 0) return 85;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * f))) * 180) / Math.PI;
  return Math.max(-85, Math.min(85, lat));
}

/** Keeps a zoom between the floor for this width and MapLibre's ceiling. */
export function clampZoom(zoom: number, minZoom: number): number {
  return Math.min(MAP_MAX_ZOOM, Math.max(minZoom, zoom));
}

/** Map left between the paddings, at the least; paddings shrink to keep it. */
export const MIN_MAP_PX = 120;

export interface FrameMetrics {
  width: number;
  height: number;
  safeTop: number;
  /** The sheet's top at its current low detent; ignored in the wide layout. */
  sheetTop: number;
  /** Wide layout (720 px and up): a floating left panel instead of a bottom sheet. */
  wide: boolean;
  /** Panel width in the wide layout. */
  panelWidth: number;
  /** Desktop Passport: in the wide layout honour `sheetTop` (the stats strip) instead of the flat 32 px. */
  desktop?: boolean;
  /**
   * Desktop Passport: px from the frame top to the bottom of the top-centre chrome plus air
   * (measured, since the Visa legend can wrap to two rows). Falls back to `safeTop + 96`.
   */
  desktopTop?: number | undefined;
}

export interface Padding {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/** Map buttons: 8 px under the safe area, 44 tall, then 24 px of air. */
const MAP_BUTTONS = 8 + 44 + 24;
/**
 * Above the sheet: the map credit sits 8 px over the sheet and is about 20 px tall on one
 * line, so 40 px keeps an airport at the bottom of the box clear of it (audit 2026-11-08: a
 * north–south route put its end disc under the credit). Was 24.
 */
const SHEET_AIR = 40;

/** Shrink a pair of paddings in proportion so `size − a − b` is at least `MIN_MAP_PX`. */
function fitPair(size: number, a: number, b: number): [number, number] {
  const room = size - MIN_MAP_PX;
  if (a + b <= room) return [a, b];
  if (room <= 0 || a + b <= 0) return [0, 0];
  const k = room / (a + b);
  return [Math.floor(a * k), Math.floor(b * k)];
}

/**
 * Side padding: 48, not the default 32, so an airport code placed beside a disc at the edge of
 * the box (LHR left of its dot) stays on screen.
 */
const SIDE_PX = 48;

/** The desktop Passport's top chrome: the Routes | Visa switch and the chips under it (96 px, as the Visa view's). */
const DESKTOP_TOP = 96;

/** Where the desktop Passport's map room starts: the measured chrome, else one row of chips. */
export function desktopTopOf(m: Pick<FrameMetrics, "safeTop" | "desktopTop">): number {
  return m.desktopTop ?? m.safeTop + DESKTOP_TOP;
}

export function cameraPadding(m: FrameMetrics): Padding {
  const top = m.desktop ? desktopTopOf(m) : m.safeTop + MAP_BUTTONS;
  const bottom = m.wide && !m.desktop ? 32 : Math.max(0, m.height - m.sheetTop) + SHEET_AIR;
  const left = SIDE_PX + (m.wide ? m.panelWidth + 12 : 0);
  const right = SIDE_PX;
  const [t, b] = fitPair(m.height, top, bottom);
  const [l, r] = fitPair(m.width, left, right);
  return { top: t, bottom: b, left: l, right: r };
}

/**
 * The box around every coordinate (paths are unwrapped, so longitudes may leave ±180), or null
 * when there is nothing to frame or the box has no size: a fit to a point would zoom in all the way.
 */
export function boundsOf(coords: readonly Coord[]): Bounds | null {
  if (coords.length === 0) return null;
  let w = Number.POSITIVE_INFINITY;
  let s = Number.POSITIVE_INFINITY;
  let e = Number.NEGATIVE_INFINITY;
  let n = Number.NEGATIVE_INFINITY;
  for (const [lon, lat] of coords) {
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    w = Math.min(w, lon);
    e = Math.max(e, lon);
    s = Math.min(s, lat);
    n = Math.max(n, lat);
  }
  if (!Number.isFinite(w) || !Number.isFinite(s)) return null;
  if (e - w < 1e-6 && n - s < 1e-6) return null;
  // More than a whole turn can't be framed; show the world's width instead.
  if (e - w > 360) {
    w = -180;
    e = 180;
  }
  return [
    [w, Math.max(-85, s)],
    [e, Math.min(85, n)],
  ];
}

/** Fit duration: 600 ms, none under Reduce Motion or for the first framing. */
export function fitDuration(reduceMotion: boolean, first: boolean, ms = 600): number {
  return reduceMotion || first ? 0 : ms;
}

/** A stamp's fly-to (desktop Passport). */
export const COUNTRY_FLY_MS = 900;

/** The Passport map's refit when the year changes. */
export const PASSPORT_FIT_MS = 400;

export interface PassportBand {
  /** The lowest zoom: the world (+-85 degrees) is never shorter than the band between the chips and the card. */
  minZoom: number;
  /** Pixels from the map's centre up to the top of the band, and down to its bottom. */
  above: number;
  below: number;
}

/**
 * The Passport map's vertical limits. The world's north edge stays at the top of the screen
 * (the chips float over it, so no strip of void shows between them) and its south edge at or
 * below the info card's top. Zooming out stops where the world just fills that height, which is
 * never less than the band between the chips and the card, so a tall phone never shows void past
 * the poles; `centerLatRange` stops panning past them.
 */
export function passportBand(
  m: FrameMetrics,
  applied?: Partial<Pick<Padding, "top" | "bottom">>,
): PassportBand {
  const p = cameraPadding(m);
  const visible = Math.max(1, m.height - p.bottom);
  // MapLibre puts the centre point halfway between the paddings, not at the middle of the screen
  // (owner, 2026-11-12: on a phone the south edge stopped about 60 px above the card, leaving a
  // dark band under Antarctica). `applied` is the padding the map really has right now.
  const above = (m.height + (applied?.top ?? p.top) - (applied?.bottom ?? p.bottom)) / 2;
  return {
    minZoom: Math.max(minZoomFor(m.width), Math.log2(visible / 512)),
    above,
    below: m.height - p.bottom - above,
  };
}

/** Centre latitudes [south, north] that keep the world's edges outside the band (or at its edge). */
export function centerLatRange(
  zoom: number,
  band: Pick<PassportBand, "above" | "below">,
): [number, number] {
  const north = northCenterLimit(zoom, band.above);
  const south = -northCenterLimit(zoom, band.below);
  return south <= north ? [south, north] : [(south + north) / 2, (south + north) / 2];
}

/* ---- The visa map on the desktop Passport ----------------------------------------------------- */

/**
 * The room the flat visa map has beside the desktop Passport's left panel: below the switch and the chips, clear of the panel and 14 px from the right edge. `padding`
 * is what the camera is given; `width` and `height` are the free box the zoom floor and the limits
 * are worked out from. Only used when `m.desktop` is true; the phone and the wide layout keep the
 * whole container (padding none).
 */
export function visaRoom(m: FrameMetrics): { padding: Padding; width: number; height: number } {
  const padding = {
    top: desktopTopOf(m),
    left: m.panelWidth + 24,
    right: 14,
    bottom: 12,
  };
  return {
    padding,
    width: Math.max(1, m.width - padding.left - padding.right),
    height: Math.max(1, m.height - padding.top - padding.bottom),
  };
}

/* ---- The globe ---------------------------------------------------------------------- */

/** The whole disc fits the room exactly: the margins below are the only air around it. */
export const GLOBE_FILL = 1;
/** Zooming out stops where the globe is this share of the room: a little smaller than the opening view. */
export const GLOBE_MIN_FILL = 0.7;
/** The world view is tilted north: Antarctica rarely shows. */
export const GLOBE_CENTER_LAT = 35;
/** Longitude the world view centres on when there is nothing to centre on (Europe, Asia and Africa). */
export const GLOBE_DEFAULT_LON = 20;
/** Air between the globe and the screen's sides, the button row above it and the sheet below it. */
export const GLOBE_SIDE_PX = 16;
const GLOBE_TOP_AIR = 12;
const GLOBE_SHEET_AIR = 16;

/**
 * The zoom at which the globe's diameter is `fill` of the smaller of `width` and `availHeight`.
 * MapLibre draws the globe with a radius of `512 * 2^zoom / (2 pi)` px, so its diameter is
 * `512 * 2^zoom / pi`.
 */
export function globeZoomFor(width: number, availHeight: number, fill = GLOBE_FILL): number {
  const room = Math.max(1, Math.min(width, availHeight));
  return Math.log2((fill * room * Math.PI) / 512);
}

/**
 * What the globe's room is: below the button row (safe area, 8 + 44 px of buttons, 12 px of air),
 * 16 px above the sheet's top, 16 px from the screen's sides (beside the panel in the wide layout).
 * `padding` centres the globe in that room; `width` and `height` are the room's size.
 */
export function globeRoom(m: FrameMetrics): { padding: Padding; width: number; height: number } {
  const left = m.wide ? m.panelWidth + 12 : 0;
  const top = m.desktop ? desktopTopOf(m) : m.safeTop + 8 + 44 + GLOBE_TOP_AIR;
  const bottom = m.wide && !m.desktop ? 32 : Math.max(0, m.height - m.sheetTop) + GLOBE_SHEET_AIR;
  return {
    padding: { top, bottom, left, right: 0 },
    width: Math.max(1, m.width - left - 2 * GLOBE_SIDE_PX),
    height: Math.max(1, m.height - top - bottom),
  };
}

/** The world view: zoom and padding that put the whole globe in the room above the sheet. */
export function globeView(m: FrameMetrics, fill = GLOBE_FILL): { zoom: number; padding: Padding } {
  const room = globeRoom(m);
  return { zoom: globeZoomFor(room.width, room.height, fill), padding: room.padding };
}

/** The lowest zoom on the globe: a smaller globe than the opening view, never a speck. */
export function globeMinZoom(m: FrameMetrics): number {
  return globeView(m, GLOBE_MIN_FILL).zoom;
}

/**
 * A point `distDeg` away from `from` along a great circle at `bearingDeg` (0 north, 90 east). The
 * engine projects the point 89 degrees out to read the globe's apparent radius on screen: MapLibre
 * draws the globe larger than `512 * 2^zoom / (2 pi)` away from the equator at low zoom, by an
 * amount that depends on the latitude and the zoom, so the zoom is calibrated against it.
 */
export function greatCirclePoint(from: Coord, distDeg: number, bearingDeg: number): Coord {
  const r = Math.PI / 180;
  const [lon, lat] = [from[0] * r, from[1] * r];
  const d = distDeg * r;
  const b = bearingDeg * r;
  const lat2 = Math.asin(Math.sin(lat) * Math.cos(d) + Math.cos(lat) * Math.sin(d) * Math.cos(b));
  const lon2 =
    lon +
    Math.atan2(
      Math.sin(b) * Math.sin(d) * Math.cos(lat),
      Math.cos(d) - Math.sin(lat) * Math.sin(lat2),
    );
  return [((((lon2 / r + 180) % 360) + 360) % 360) - 180, lat2 / r];
}

/** The zoom that turns an apparent radius of `measured` px at `zoom` into `target` px (size is about 2^zoom). */
export function zoomForRadius(zoom: number, measured: number, target: number): number {
  if (!(measured > 0) || !Number.isFinite(measured) || !(target > 0)) return zoom;
  return zoom + Math.log2(target / measured);
}

/** The world view's latitude stays within this of the equator, so the globe still opens north-tilted. */
export const GLOBE_FOCUS_LAT = 35;

/**
 * Where the world view looks when there is a flight to show: the plane's position while it is in
 * the air, else the middle of the flight's route (a great-circle sample, so its middle sample is
 * its midpoint), else null. Latitude is clamped to +-35 degrees.
 */
export function globeFocus(plane: Coord | null, route: readonly Coord[] | null): Coord | null {
  const at =
    plane ?? (route && route.length > 0 ? (route[Math.floor(route.length / 2)] ?? null) : null);
  if (!at) return null;
  const lon = ((((at[0] + 180) % 360) + 360) % 360) - 180;
  return [lon, Math.max(-GLOBE_FOCUS_LAT, Math.min(GLOBE_FOCUS_LAT, at[1]))];
}

/**
 * A box that spans more than 50 degrees of longitude or 35 of latitude is framed as the world on the
 * globe: a flat fit of such a box (MapLibre's `cameraForBounds`) would zoom in on the middle of it
 * and lose its ends over the horizon.
 */
export function wideBox(b: Bounds): boolean {
  return b[1][0] - b[0][0] > 50 || b[1][1] - b[0][1] > 35;
}

/** Where the world view looks: the box's middle longitude (or Europe-Asia), 35 N. */
export function globeCenter(bounds: Bounds | null): Coord {
  if (!bounds) return [GLOBE_DEFAULT_LON, GLOBE_CENTER_LAT];
  const lon = (bounds[0][0] + bounds[1][0]) / 2;
  return [((((lon + 180) % 360) + 360) % 360) - 180, GLOBE_CENTER_LAT];
}

/**
 * The globe's limits: the zoom between the floor and MapLibre's ceiling, and a centre that stays
 * off the poles. Nothing else: the north edge is not held (that was a Mercator problem), and a
 * globe has no world copies.
 */
export function globeConstrain(
  lng: number,
  lat: number,
  zoom: number,
  minZoom: number,
): { lng: number; lat: number; zoom: number } {
  return { lng, lat: Math.max(-85, Math.min(85, lat)), zoom: clampZoom(zoom, minZoom) };
}
