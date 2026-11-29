import { BADGE_IMAGE, NAVAID_IMAGE } from "./airport-layers.ts";
import { alphaMaskFromRgba } from "./alpha-mask.ts";
import { sdfFromMask } from "./plane-icon.ts";

/*
 * Navaid glyphs: our own drawings, as signed-distance-field images so
 * `icon-color` and the halo follow the theme. A VOR is a hexagon with a centre dot (the usual
 * chart convention), an NDB a small dot. Neither looks like our airport dot (a white disc with a
 * dark ring), which the old plain circles did.
 */

const SIZE = 32;

type Draw = (ctx: CanvasRenderingContext2D, c: number) => void;

/** Flat-topped hexagon outline, radius 11 px, plus a centre dot. */
const vor: Draw = (ctx, c) => {
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i;
    const x = c + 11 * Math.cos(a);
    const y = c + 11 * Math.sin(a);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(c, c, 2.5, 0, Math.PI * 2);
  ctx.fill();
};

/** A plain dot, radius 6 px. */
const ndb: Draw = (ctx, c) => {
  ctx.beginPath();
  ctx.arc(c, c, 6, 0, Math.PI * 2);
  ctx.fill();
};

type Img = { width: number; height: number; data: Uint8ClampedArray };
const cache = new Map<string, Img | null>();

function render(draw: Draw): Img | null {
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.fillStyle = "#000";
  ctx.strokeStyle = "#000";
  draw(ctx, SIZE / 2);
  const px = ctx.getImageData(0, 0, SIZE, SIZE).data;
  const mask = alphaMaskFromRgba(px, SIZE * SIZE);
  return { width: SIZE, height: SIZE, data: sdfFromMask(mask, SIZE) };
}

interface AddOptions {
  sdf?: boolean;
  pixelRatio?: number;
  stretchX?: [number, number][];
  stretchY?: [number, number][];
  content?: [number, number, number, number];
}
interface ImageHost {
  hasImage(id: string): boolean;
  addImage(id: string, image: Img, options?: AddOptions): unknown;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * The yellow label badge: 24 px square at pixel ratio 2, a rounded rectangle with a thin darker
 * edge. Only its middle 8 px stretch, so the corners stay round at any text length.
 */
function renderBadge(): Img | null {
  const n = 24;
  const canvas = document.createElement("canvas");
  canvas.width = n;
  canvas.height = n;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  roundRect(ctx, 1, 1, n - 2, n - 2, 6);
  ctx.fillStyle = "#ffd60a";
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "#c49a00";
  ctx.stroke();
  const d = ctx.getImageData(0, 0, n, n);
  return { width: n, height: n, data: d.data };
}

/**
 * The airport code tag: an SDF pill (so the theme sets its colour), 32 px at pixel ratio 2 with an
 * 8 px margin for the halo. The shape is the 8..24 square, rounded; the middle 2 px stretch.
 */
function renderTag(): Img | null {
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.fillStyle = "#000";
  roundRect(ctx, 8, 8, 16, 16, 7);
  ctx.fill();
  const px = ctx.getImageData(0, 0, SIZE, SIZE).data;
  const mask = alphaMaskFromRgba(px, SIZE * SIZE);
  return { width: SIZE, height: SIZE, data: sdfFromMask(mask, SIZE) };
}

/** After each `style.load`: the stretchable label backgrounds, if missing. */
export function ensureBadgeIcons(map: ImageHost) {
  if (!map.hasImage(BADGE_IMAGE.yellow)) {
    if (!cache.has(BADGE_IMAGE.yellow)) cache.set(BADGE_IMAGE.yellow, renderBadge());
    const img = cache.get(BADGE_IMAGE.yellow);
    if (img) {
      map.addImage(BADGE_IMAGE.yellow, img, {
        pixelRatio: 2,
        stretchX: [[9, 15]],
        stretchY: [[9, 15]],
        content: [7, 7, 17, 17],
      });
    }
  }
  if (!map.hasImage(BADGE_IMAGE.tag)) {
    if (!cache.has(BADGE_IMAGE.tag)) cache.set(BADGE_IMAGE.tag, renderTag());
    const img = cache.get(BADGE_IMAGE.tag);
    if (img) {
      map.addImage(BADGE_IMAGE.tag, img, {
        sdf: true,
        pixelRatio: 2,
        stretchX: [[15, 17]],
        stretchY: [[15, 17]],
        content: [8, 8, 24, 24],
      });
    }
  }
}

/** After each `style.load` (a new style drops images): add the two glyphs if missing. */
export function ensureNavaidIcons(map: ImageHost) {
  for (const [id, draw] of [
    [NAVAID_IMAGE.vor, vor],
    [NAVAID_IMAGE.ndb, ndb],
  ] as const) {
    if (map.hasImage(id)) continue;
    if (!cache.has(id)) cache.set(id, render(draw));
    const img = cache.get(id);
    if (img) map.addImage(id, img, { sdf: true, pixelRatio: 2 });
  }
}
