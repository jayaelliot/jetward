/*
 * Small pure helpers for the glass rim overlay (rim-glass.ts), kept apart from the DOM and WebGL
 * code so they can be tested in plain node.
 */

export interface Box {
  left: number;
  width: number;
}

/**
 * Where the travelling glint sits along the bar, in css px from the bar's left edge: the centre of
 * the selection lens. `-1` means "no glint" (no lens, or no lens on screen). The lens is scaled
 * around its centre while pressed, so the centre of its live rect is stable.
 */
export function glintX(lens: Box | null, bar: Box): number {
  if (!lens) return -1;
  return lens.left + lens.width / 2 - bar.left;
}

/**
 * One easing step for the press amount, so the rim brightens and fades over a few frames instead
 * of popping. Snaps when close, so the frame loop can tell the value has settled.
 */
export function easePress(current: number, target: number, rate = 0.35): number {
  const next = current + (target - current) * rate;
  return Math.abs(target - next) < 0.01 ? target : next;
}
