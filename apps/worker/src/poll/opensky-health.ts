import type { OpenSkyResult } from "../track/opensky.ts";

export interface OpenSkyHealth {
  refused: number;
  pausedUntil: number | null;
  /** The owner notice for the current pause is still to be sent. */
  notify: boolean;
}
export const OPENSKY_HEALTH = { pauseAfter: 3, pauseFor: 24 * 3600 } as const;
export const initialOpenSky = (): OpenSkyHealth => ({
  refused: 0,
  pausedUntil: null,
  notify: false,
});

export const openskyPaused = (h: OpenSkyHealth, now: number) =>
  h.pausedUntil != null && now < h.pausedUntil;

export function openskyAfter(h: OpenSkyHealth, res: OpenSkyResult, now: number): OpenSkyHealth {
  if (res.ok) return initialOpenSky();
  if (res.error !== "auth" && res.error !== "blocked") return { ...h, refused: 0 };
  const refused = h.refused + 1;
  if (refused < OPENSKY_HEALTH.pauseAfter) return { ...h, refused };
  return { refused: 0, pausedUntil: now + OPENSKY_HEALTH.pauseFor, notify: true };
}
