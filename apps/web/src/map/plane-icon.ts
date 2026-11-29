import { PLANE_PATH } from "../ui/plane-path.ts";
import { alphaMaskFromRgba } from "./alpha-mask.ts";

/*
 * The map's plane: our own silhouette (PLANE_PATH, the same drawing as the progress
 * plane) as a signed-distance-field image, so `icon-color` and `icon-halo-*` can follow the theme.
 * It replaces the DOM Marker the old route map used.
 */

const SIZE = 48;
const PAD = 4;
/** Distance (image px) the field spans outside the edge; the halo needs room to show. */
const RADIUS = 8;
/** MapLibre reads an SDF edge at alpha 0.75 (TinySDF's cutoff 0.25). */
const CUTOFF = 0.25;

/**
 * Signed distance field from an inside/outside mask: brute force over a 48 × 48 grid, which is
 * about 5 M cheap steps once per page. Returns RGBA bytes with the field in the alpha channel.
 */
export function sdfFromMask(mask: Uint8Array, size: number): Uint8ClampedArray {
  const inside: number[] = [];
  const outside: number[] = [];
  for (let i = 0; i < mask.length; i++) (mask[i] ? inside : outside).push(i);
  const out = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < mask.length; i++) {
    const x = i % size;
    const y = (i - x) / size;
    const others = mask[i] ? outside : inside;
    let best = Number.POSITIVE_INFINITY;
    for (const j of others) {
      const dx = (j % size) - x;
      const dy = Math.floor(j / size) - y;
      const d = dx * dx + dy * dy;
      if (d < best) best = d;
    }
    // Half a pixel puts the edge between the last inside and the first outside pixel.
    const dist = (Math.sqrt(best) - 0.5) * (mask[i] ? -1 : 1);
    const a = 255 * (1 - (dist / RADIUS + CUTOFF));
    out[i * 4 + 3] = Math.max(0, Math.min(255, Math.round(a)));
  }
  return out;
}

let cached: { width: number; height: number; data: Uint8ClampedArray } | null = null;

/** The plane as an SDF image (48 × 48, 4 px padding, nose up). Null without a 2D canvas. */
function planeSdf(): { width: number; height: number; data: Uint8ClampedArray } | null {
  if (cached) return cached;
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  const k = (SIZE - PAD * 2) / 24;
  ctx.setTransform(k, 0, 0, k, PAD, PAD);
  ctx.fill(new Path2D(PLANE_PATH));
  const px = ctx.getImageData(0, 0, SIZE, SIZE).data;
  const mask = alphaMaskFromRgba(px, SIZE * SIZE);
  cached = { width: SIZE, height: SIZE, data: sdfFromMask(mask, SIZE) };
  return cached;
}

interface ImageHost {
  hasImage(id: string): boolean;
  addImage(
    id: string,
    image: { width: number; height: number; data: Uint8ClampedArray },
    options?: { sdf?: boolean; pixelRatio?: number },
  ): unknown;
}

/** After each `style.load`: add the plane once (a new style drops images). */
export function ensurePlaneIcon(map: ImageHost, id: string) {
  if (map.hasImage(id)) return;
  const img = planeSdf();
  if (img) map.addImage(id, img, { sdf: true, pixelRatio: 2 });
}
