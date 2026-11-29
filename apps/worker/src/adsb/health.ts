/**
 * adsb.lol health and the automatic ADS-B fallback. Pure state machine over the result of each
 * request; the tick stores the state in app_state "adsb".
 *
 * - 429: back off for a few minutes (no retries), counts as a failure.
 * - Failure = 429, 403 (blocked), 5xx, network. An empty result or 404 is a success (the feed
 *   answered; the aircraft just isn't covered).
 * - Fallback when failures have lasted FALLBACK_AFTER with at least MIN_FAILURES in a row:
 *   no "took off", "landed" from the arrival poll, both arrival polls kept (schedule.ts).
 * - In fallback, one probe every PROBE_EVERY; the first success ends it.
 */
export interface AdsbHealth {
  failures: number;
  firstFailureAt: number | null;
  lastOkAt: number | null;
  backoffUntil: number | null;
  fallback: boolean;
  fallbackSince: number | null;
  lastProbeAt: number | null;
}

export const HEALTH = {
  backoff429: 5 * 60,
  backoffOther: 2 * 60,
  fallbackAfter: 30 * 60,
  minFailures: 5,
  probeEvery: 20 * 60,
} as const;

export const initialHealth = (): AdsbHealth => ({
  failures: 0,
  firstFailureAt: null,
  lastOkAt: null,
  backoffUntil: null,
  fallback: false,
  fallbackSince: null,
  lastProbeAt: null,
});

/** May the tick make an adsb.lol request now? In fallback only a periodic probe. */
export function mayRequest(h: AdsbHealth, now: number): boolean {
  if (h.backoffUntil != null && now < h.backoffUntil) return false;
  if (h.fallback) return h.lastProbeAt == null || now - h.lastProbeAt >= HEALTH.probeEvery;
  return true;
}

/**
 * Earliest time mayRequest() allows a request, or null for "any time". The schedule uses it so a
 * flight in its ADS-B window is woken for the next probe instead of never (fallback) or every
 * minute (backoff).
 */
export function nextRequestAt(h: AdsbHealth): number | null {
  const probe = h.fallback && h.lastProbeAt != null ? h.lastProbeAt + HEALTH.probeEvery : null;
  const t = Math.max(h.backoffUntil ?? Number.NEGATIVE_INFINITY, probe ?? Number.NEGATIVE_INFINITY);
  return Number.isFinite(t) ? t : null;
}

export function record(
  h: AdsbHealth,
  outcome: "ok" | "rate_limited" | "failed",
  now: number,
): AdsbHealth {
  const probing = h.fallback;
  if (outcome === "ok") {
    return { ...initialHealth(), lastOkAt: now };
  }
  const failures = h.failures + 1;
  const firstFailureAt = h.firstFailureAt ?? now;
  const fallback =
    h.fallback || (failures >= HEALTH.minFailures && now - firstFailureAt >= HEALTH.fallbackAfter);
  return {
    ...h,
    failures,
    firstFailureAt,
    backoffUntil: now + (outcome === "rate_limited" ? HEALTH.backoff429 : HEALTH.backoffOther),
    fallback,
    fallbackSince: fallback ? (h.fallbackSince ?? now) : null,
    lastProbeAt: probing || fallback ? now : h.lastProbeAt,
  };
}
