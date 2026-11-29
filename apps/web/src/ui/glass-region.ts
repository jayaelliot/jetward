/*
 * Which part of the map canvas a liquid-glass button copies (pure maths, so it is testable).
 * The copy is the button's box plus `pad` css px on every side: the refraction samples up to
 * ~20 px beyond the edge, and real pixels there look better than a smeared clamp.
 */

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface GlassRegion {
  /** Source rectangle in the map canvas, device px (clipped to the canvas). */
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  /** Where it lands in the copy canvas, device px. */
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

/**
 * @param button the button's box in css px, relative to the map canvas' top left
 * @param pad css px of extra margin on each side
 * @param scale map canvas device px per css px (`canvas.width / canvas.clientWidth`)
 * @param canvasW map canvas width in device px
 * @param canvasH map canvas height in device px
 * @param dpr device px per css px of the copy canvas (capped at 2 by the caller)
 * @returns null when no part of the region is on the map
 */
export function glassRegion(
  button: Box,
  pad: number,
  scale: number,
  canvasW: number,
  canvasH: number,
  dpr: number,
): GlassRegion | null {
  // The full wanted region, in map device px.
  const fx = (button.left - pad) * scale;
  const fy = (button.top - pad) * scale;
  const fw = (button.width + pad * 2) * scale;
  const fh = (button.height + pad * 2) * scale;
  if (!(fw > 0 && fh > 0)) return null;
  // Clip to the canvas ourselves; drawImage with an out-of-bounds source is not uniform in browsers.
  const x0 = Math.max(0, fx);
  const y0 = Math.max(0, fy);
  const x1 = Math.min(canvasW, fx + fw);
  const y1 = Math.min(canvasH, fy + fh);
  if (x1 <= x0 || y1 <= y0) return null;
  const k = dpr / scale; // map device px to copy device px
  return {
    sx: x0,
    sy: y0,
    sw: x1 - x0,
    sh: y1 - y0,
    dx: (x0 - fx) * k,
    dy: (y0 - fy) * k,
    dw: (x1 - x0) * k,
    dh: (y1 - y0) * k,
  };
}
