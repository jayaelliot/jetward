/*
 * Sheet physics, pure so it can be tested. y grows downward (screen px) and
 * velocities are px/s, positive when moving down. Used by the home/detail sheet (shell/) and by
 * the modal sheet's drag-to-dismiss (ui/ModalSheet.tsx).
 */

/** Rubber band past a bound: bound ± |overshoot|^0.75. */
export function rubber(y: number, min: number, max: number): number {
  if (y < min) return min - (min - y) ** 0.75;
  if (y > max) return max + (y - max) ** 0.75;
  return y;
}

/** Where a released sheet would coast to (UIScrollView-style deceleration). */
export function project(y: number, v: number, rate = 0.998): number {
  return y + ((v / 1000) * rate) / (1 - rate);
}

/** Flicks faster than this go to the next detent in their direction. */
const FLICK_PX_S = 400;

/**
 * Detent to settle on after a release. `detents` are y positions; the result is an index into
 * that array. A fast flick moves one detent in its direction; otherwise the projected landing
 * point picks the nearest.
 */
export function pickDetent(y: number, v: number, detents: readonly number[]): number {
  if (detents.length === 0) throw new Error("pickDetent: no detents");
  const order = detents.map((d, i) => [d, i] as const).sort((a, b) => a[0] - b[0]);
  if (Math.abs(v) > FLICK_PX_S) {
    if (v > 0) {
      const next = order.find(([d]) => d > y + 0.5);
      return (next ?? order[order.length - 1])?.[1] ?? 0;
    }
    const prev = [...order].reverse().find(([d]) => d < y - 0.5);
    return (prev ?? order[0])?.[1] ?? 0;
  }
  const target = project(y, v);
  let best = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  detents.forEach((d, i) => {
    const dist = Math.abs(d - target);
    if (dist < bestDist) {
      best = i;
      bestDist = dist;
    }
  });
  return best;
}

/** Modal drag-to-dismiss: past 25% of the panel height, or a downward flick over 900. */
export function shouldDismissModal(dy: number, v: number, height: number): boolean {
  return dy > height * 0.25 || v > 900;
}

export interface SpringState {
  y: number;
  v: number;
}

const SPRING_RESPONSE_S = 0.42;

/**
 * One exact step of a damped spring towards `target` (closed form, so any dt is stable; callers
 * still clamp dt to 32 ms so a stalled frame doesn't jump). ζ = 1, or 0.86 for fast releases.
 */
export function springStep(
  s: SpringState,
  target: number,
  dtMs: number,
  damping = Math.abs(s.v) > 900 ? 0.86 : 1,
): SpringState {
  const w = (2 * Math.PI) / SPRING_RESPONSE_S;
  const t = Math.min(dtMs, 32) / 1000;
  const x0 = s.y - target;
  const v0 = s.v;
  if (damping >= 1) {
    const e = Math.exp(-w * t);
    const c = v0 + w * x0;
    return { y: target + (x0 + c * t) * e, v: (c - w * (x0 + c * t)) * e };
  }
  const wd = w * Math.sqrt(1 - damping * damping);
  const a = x0;
  const b = (v0 + damping * w * x0) / wd;
  const e = Math.exp(-damping * w * t);
  const cos = Math.cos(wd * t);
  const sin = Math.sin(wd * t);
  const x = e * (a * cos + b * sin);
  const v = e * ((b * wd - damping * w * a) * cos - (a * wd + damping * w * b) * sin);
  return { y: target + x, v };
}

export function springSettled(s: SpringState, target: number): boolean {
  return Math.abs(s.y - target) < 0.4 && Math.abs(s.v) < 6;
}

export interface Sample {
  t: number;
  y: number;
}

/** Release velocity from the pointer samples of the last `windowMs` (px/s, + is down). */
export function releaseVelocity(samples: readonly Sample[], now: number, windowMs = 100): number {
  const recent = samples.filter((s) => now - s.t <= windowMs);
  const first = recent[0];
  const last = recent[recent.length - 1];
  if (!first || !last || last.t - first.t < 1) return 0;
  return ((last.y - first.y) / (last.t - first.t)) * 1000;
}

/**
 * Run a spring from `from` (with velocity `v`) to `to` on requestAnimationFrame. Returns a
 * cancel function; pointer-down calls it and carries on from the live y.
 */
export function animateSpring(
  from: SpringState,
  to: number,
  onFrame: (y: number) => void,
  onDone: () => void,
): () => void {
  let state = { ...from };
  const damping = Math.abs(from.v) > 900 ? 0.86 : 1;
  let last = performance.now();
  let raf = requestAnimationFrame(function tick(now) {
    state = springStep(state, to, now - last, damping);
    last = now;
    if (springSettled(state, to)) {
      onFrame(to);
      onDone();
      return;
    }
    onFrame(state.y);
    raf = requestAnimationFrame(tick);
  });
  return () => cancelAnimationFrame(raf);
}
