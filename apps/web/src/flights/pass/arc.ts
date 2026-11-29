/*
 * Geometry for the pass's route arc and its security pattern. Pure, so
 * test/pass-arc.test.ts can check it; RouteArc.tsx and SecurityPattern.tsx only draw the results.
 */

interface Pt {
  x: number;
  y: number;
}

export interface Arc {
  /** SVG path data: a quadratic curve from one code's centre to the other's. */
  d: string;
  /** Approximate length of the curve, for stroke-dasharray. */
  length: number;
  a: Pt;
  b: Pt;
  /** Point and heading (degrees, 0 = nose up, clockwise) at a share of the length. */
  at(t: number): Pt & { deg: number };
}

const SAMPLES = 64;

/**
 * The arc between x0 and x1 on a row `height` tall: both ends 4 px above the bottom, the control
 * point 2·(H − 10) above that baseline, so the curve peaks about H − 10 above it.
 */
export function routeArc(x0: number, x1: number, height: number): Arc {
  const yb = height - 4;
  const cx = (x0 + x1) / 2;
  const cy = yb - 2 * (height - 10);
  const q = (u: number): Pt => {
    const v = 1 - u;
    return {
      x: v * v * x0 + 2 * v * u * cx + u * u * x1,
      y: v * v * yb + 2 * v * u * cy + u * u * yb,
    };
  };
  const pts: Pt[] = [];
  const cum: number[] = [0];
  for (let i = 0; i <= SAMPLES; i++) pts.push(q(i / SAMPLES));
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i] as Pt;
    const o = pts[i - 1] as Pt;
    cum.push((cum[i - 1] ?? 0) + Math.hypot(p.x - o.x, p.y - o.y));
  }
  const length = cum[cum.length - 1] ?? 0;
  const at = (t: number) => {
    const target = Math.max(0, Math.min(1, t)) * length;
    let i = 1;
    while (i < cum.length - 1 && (cum[i] ?? 0) < target) i++;
    const l0 = cum[i - 1] ?? 0;
    const l1 = cum[i] ?? l0;
    const k = l1 > l0 ? (target - l0) / (l1 - l0) : 0;
    const p0 = pts[i - 1] as Pt;
    const p1 = pts[i] as Pt;
    const deg = (Math.atan2(p1.y - p0.y, p1.x - p0.x) * 180) / Math.PI + 90;
    return { x: p0.x + (p1.x - p0.x) * k, y: p0.y + (p1.y - p0.y) * k, deg };
  };
  const f = (n: number) => n.toFixed(1);
  return {
    d: `M${f(x0)} ${f(yb)} Q${f(cx)} ${f(cy)} ${f(x1)} ${f(yb)}`,
    length,
    a: { x: x0, y: yb },
    b: { x: x1, y: yb },
    at,
  };
}

/**
 * The security pattern: 12 sine bands across a 400 × 60 box, each a little wider and
 * shifted, drawn as thin lines. Our own generated drawing.
 */
export function securityBands(width = 400, height = 60, bands = 12): string[] {
  const out: string[] = [];
  for (let k = 0; k < bands; k++) {
    let d = "";
    for (let i = 0; i <= 220; i++) {
      const t = i / 220;
      const y =
        height / 2 +
        Math.sin(t * Math.PI * 8 + k * 0.55) *
          (12 + k * 1.3) *
          Math.cos(t * Math.PI * 1.6 + k * 0.8);
      d += `${i ? "L" : "M"}${(t * width).toFixed(1)} ${y.toFixed(1)}`;
    }
    out.push(d);
  }
  return out;
}
