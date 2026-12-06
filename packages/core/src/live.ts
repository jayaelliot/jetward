import type { PositionFix } from "./position.ts";
import type { FlightTrack, TrackPoint } from "./track.ts";
import type { FlightView } from "./view.ts";

/**
 * Live position of the open flight: the shape of `GET /api/live/:flightId` and the
 * pure merge of its fixes into a flight view.
 */

/** One position from the live feed. `at` is epoch **milliseconds** (response time less seen_pos). */
export interface LiveFix {
  at: number;
  lat: number;
  lon: number;
  altFt: number | null;
  onGround: boolean;
  gsKt: number | null;
  trackDeg: number | null;
  /** Vertical rate, ft/min. */
  rateFpm: number | null;
  mach: number | null;
  /** Selected altitude (the autopilot's target), ft. */
  navAltFt: number | null;
  squawk: string | null;
  /** readsb's emergency field: "none", "general", "nordo", "unlawful", ... */
  emergency: string | null;
}

export type LiveResponse =
  /** A position from the feed. */
  | { state: "fix"; fix: LiveFix }
  /** The feed answered; the aircraft isn't there or has no position. */
  | { state: "none" }
  | { state: "paused"; reason: "budget" | "rate" | "error"; retryAfterSec: number };

/** A fix as the server stores it (`AdsbMemory.lastFix`, epoch seconds). */
export function liveToPositionFix(fix: LiveFix): PositionFix {
  return {
    lat: fix.lat,
    lon: fix.lon,
    at: Math.floor(fix.at / 1000),
    gsKt: fix.gsKt,
    trackDeg: fix.trackDeg,
    altFt: fix.altFt,
    onGround: fix.onGround,
    rateFpm: fix.rateFpm,
  };
}

const round5 = (n: number) => Math.round(n * 1e5) / 1e5;

/** A landed, arrived, cancelled or diverted flight: live fixes say nothing about it any more. */
function over(f: FlightView): boolean {
  const s = f.state.status;
  if (s === "landed" || s === "arrived" || s === "cancelled" || s === "diverted") return true;
  const t = f.state.times;
  return t.rwyArr.actual != null || t.gateArr.actual != null;
}

const lastDt = (pts: readonly TrackPoint[]): number => (pts[pts.length - 1] as TrackPoint)[0];

/**
 * The flight as if the server had seen the live fixes. Pure.
 * - The newest live fix becomes `adsb.lastFix` when it is newer than the one there (an equal or
 *   older one changes nothing), so the plane, its freshness and dead reckoning use it. Before
 *   take-off the fix is the inbound aircraft's: `inboundPlane` reads it from the same place.
 * - Once the flight has taken off, fixes newer than the last track point are appended to the
 *   track (airborne fixes only, none before our take-off, as the server's `fixBelongs` does).
 * - A flight that is over is returned as it is.
 */
export function withLive(f: FlightView, fixes: readonly LiveFix[]): FlightView {
  if (fixes.length === 0 || over(f)) return f;
  const sorted = [...fixes].sort((a, b) => a.at - b.at);
  const newest = sorted[sorted.length - 1];
  if (!newest) return f;
  let out = f;

  const stored = f.adsb?.lastFix ?? null;
  const newestPos = liveToPositionFix(newest);
  if (!stored || newestPos.at > stored.at) {
    out = {
      ...out,
      adsb: {
        takeoffAt: f.adsb?.takeoffAt ?? null,
        landedAt: f.adsb?.landedAt ?? null,
        lastFix: newestPos,
      },
    };
  }

  const takeoff = f.adsb?.takeoffAt ?? f.state.times.rwyDep.actual ?? null;
  const tookOff = takeoff != null || f.state.status === "departed";
  if (tookOff) {
    const track = f.track ?? null;
    const lastAt = track && track.pts.length > 0 ? track.t0 + lastDt(track.pts) : -Infinity;
    const add = sorted.filter((x) => {
      const at = Math.floor(x.at / 1000);
      return !x.onGround && at > lastAt && (takeoff == null || at >= takeoff - 60);
    });
    const first = add[0];
    if (first) {
      const t0 = track?.t0 ?? Math.floor(first.at / 1000);
      const pts: TrackPoint[] = [
        ...(track?.pts ?? []),
        ...add.map(
          (x): TrackPoint => [
            Math.floor(x.at / 1000) - t0,
            round5(x.lat),
            round5(x.lon),
            x.altFt == null ? null : Math.round(x.altFt),
          ],
        ),
      ];
      const next: FlightTrack = { t0, pts, src: track?.src ?? "adsb" };
      out = { ...out, track: next };
    }
  }
  return out;
}
