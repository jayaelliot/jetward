/*
 * The space behind the globe: the stage's container shows through outside the globe.
 * Dark space is near-black with a faint star field of our own; the Map mode in the light theme
 * uses a pale space with no stars. Satellite is always dark space. A flat map keeps the sea
 * colour. Pure except `starsDataUrl`, which draws once to a canvas.
 */

export type SpaceKind = "none" | "dark" | "pale";

export const SPACE_DARK = "#05070b";
export const SPACE_PALE = "linear-gradient(#eef1f5, #dfe4ea)";

/** Which space the stage shows: none on a flat map, pale for the Map mode in the light theme. */
export function spaceKind(o: { flat: boolean; satellite: boolean; dark: boolean }): SpaceKind {
  if (o.flat) return "none";
  return o.satellite || o.dark ? "dark" : "pale";
}

export interface Star {
  /** 0-1 across and down the field. */
  x: number;
  y: number;
  /** Alpha 0.15-0.9 and radius 0.5-1.8 px, most stars faint and small. */
  alpha: number;
  radius: number;
}

/** Stars on a 390 x 844 field; other sizes scale with their area. */
export const STAR_DENSITY = 230 / (390 * 844);

/** A seeded field: the same stars every time (a small Lehmer generator). */
export function starField(count: number, seed = 7): Star[] {
  let s = seed;
  const rnd = () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
  const out: Star[] = [];
  for (let i = 0; i < count; i++) {
    const alpha = 0.15 + rnd() ** 3 * 0.75;
    const radius = 0.5 + rnd() ** 4 * 1.3;
    out.push({ x: rnd(), y: rnd(), alpha, radius });
  }
  return out;
}

/** The field as a PNG data URL, drawn at 2x for sharp dots. Null when there is no canvas. */
export function starsDataUrl(width: number, height: number): string | null {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const canvas = document.createElement("canvas");
  canvas.width = w * 2;
  canvas.height = h * 2;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  for (const star of starField(Math.round(STAR_DENSITY * w * h))) {
    ctx.fillStyle = `rgba(235,240,255,${star.alpha.toFixed(2)})`;
    ctx.beginPath();
    // The radius is in canvas pixels (half a CSS pixel at 2x), as in the approved lab.
    ctx.arc(star.x * canvas.width, star.y * canvas.height, star.radius, 0, Math.PI * 2);
    ctx.fill();
  }
  return canvas.toDataURL();
}
