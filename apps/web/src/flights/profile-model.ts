import {
  CONFIG,
  distanceKm,
  type FlightView,
  fixAt,
  type LatLon,
  type TrackFix,
  trackFixes,
  trackStats,
} from "@jetward/core";
import { altitudeText, distanceText, speedText, type Units } from "../lib/units.ts";
import { resolveEndpoints } from "../map/route-input.ts";

/*
 * The flight profile of a landed flight: what the recorded path says
 * (real kilometres and the detour, top of climb, fastest over the ground, time seen) and the
 * altitude profile the replay scrubs along. Pure; ProfileCard lays it out.
 */

function durationText(sec: number): string {
  const m = Math.round(sec / 60);
  const h = Math.floor(m / 60);
  return h ? `${h}h ${String(m % 60).padStart(2, "0")}m` : `${m}m`;
}

interface ProfileStat {
  key: string;
  label: string;
  value: string;
  note: string | null;
}

/** One stretch of the altitude line: seen (solid) or a hole in the recording (dashed). */
interface ProfileRun {
  kind: "seen" | "gap";
  /** SVG points, x 0..1000 by time, y 0..100 down from the top altitude. */
  points: [number, number][];
}

export interface ProfileModel {
  stats: ProfileStat[];
  runs: ProfileRun[];
  /** Closed area under the seen line, for the fill. */
  area: string;
  start: number;
  end: number;
  fixes: TrackFix[];
}

/** The path from the origin through every fix so far, in km. */
function flownSoFarKm(fixes: readonly TrackFix[], origin: LatLon): number {
  let km = distanceKm(origin, fixes[0] as TrackFix);
  for (let i = 1; i < fixes.length; i++)
    km += distanceKm(fixes[i - 1] as TrackFix, fixes[i] as TrackFix);
  return km;
}

export const PROFILE_W = 1000;
export const PROFILE_H = 100;

/**
 * Null without a path worth drawing (three fixes or more). `live`: the flight is still in the air,
 * so the stats are the ones that make sense so far: the path flown to now, the
 * highest point so far, the fastest hop and the time seen; no detour against the full route.
 */
export function profileModel(
  f: FlightView,
  u: Units,
  opts: { live?: boolean } = {},
): ProfileModel | null {
  const fixes = trackFixes(f.track);
  const ep = resolveEndpoints(f);
  if (fixes.length < 3 || !ep) return null;
  const st = trackStats(fixes, ep.origin, ep.dest);
  const first = fixes[0] as TrackFix;
  const last = fixes[fixes.length - 1] as TrackFix;
  const start = first.at;
  const end = last.at;
  const span = Math.max(1, end - start);
  const top = Math.max(1, st.topFt ?? 0);

  const stats: ProfileStat[] = [
    opts.live
      ? {
          key: "flown",
          label: "Flown so far",
          value: distanceText(flownSoFarKm(fixes, ep.origin), u),
          note: null,
        }
      : st.flownKm != null
        ? {
            key: "flown",
            label: "Flown",
            value: distanceText(st.flownKm, u),
            note: st.detourPct
              ? `${st.detourPct}% over the direct line`
              : "Right on the direct line",
          }
        : {
            key: "flown",
            label: "Direct",
            value: distanceText(st.directKm, u),
            note: "The path has gaps",
          },
  ];
  if (st.topFt != null) {
    stats.push({
      key: "top",
      label: opts.live ? "Highest so far" : "Top of climb",
      value: altitudeText(st.topFt, u),
      note: null,
    });
  }
  if (st.fastestKmh != null) {
    stats.push({
      key: "fast",
      label: "Fastest",
      value: speedText(st.fastestKmh, u),
      note: "Over the ground",
    });
  }
  stats.push({ key: "seen", label: "Seen for", value: durationText(st.seenSec), note: null });

  const xy = (p: TrackFix): [number, number] => [
    Math.round(((p.at - start) / span) * PROFILE_W * 10) / 10,
    Math.round((PROFILE_H - ((p.altFt ?? 0) / top) * (PROFILE_H - 6)) * 10) / 10,
  ];
  const runs: ProfileRun[] = [];
  for (let i = 0; i < fixes.length; i++) {
    const p = fixes[i] as TrackFix;
    const q = fixes[i - 1];
    if (!q) {
      runs.push({ kind: "seen", points: [xy(p)] });
      continue;
    }
    const kind = p.at - q.at > CONFIG.track.drawGapSec ? "gap" : "seen";
    const tail = runs[runs.length - 1] as ProfileRun;
    if (tail.kind === kind) tail.points.push(xy(p));
    else runs.push({ kind, points: [xy(q), xy(p)] });
  }
  const line = fixes.map(xy);
  const area = `M${line[0]?.[0]},${PROFILE_H} ${line.map(([x, y]) => `L${x},${y}`).join(" ")} L${
    line[line.length - 1]?.[0]
  },${PROFILE_H} Z`;

  return { stats, runs: runs.filter((r) => r.points.length >= 2), area, start, end, fixes };
}

export interface ProfileReadout {
  /** 0..1 along the chart. */
  x: number;
  /** 0..1 down the chart. */
  y: number;
  altFt: number | null;
  kmh: number | null;
  at: number;
}

/** What the scrubber shows at `at`: altitude and ground speed over the hop it falls in. */
export function readoutAt(m: ProfileModel, at: number): ProfileReadout | null {
  const p = fixAt(m.fixes, at);
  if (!p) return null;
  const b = m.fixes[p.index] as TrackFix;
  const a = m.fixes[Math.max(0, p.index - 1)] as TrackFix;
  const dt = b.at - a.at;
  const kmh = dt >= 30 && dt <= CONFIG.track.drawGapSec ? (distanceKm(a, b) / dt) * 3600 : null;
  const top = Math.max(1, ...m.fixes.map((x) => x.altFt ?? 0));
  return {
    x: (p.at - m.start) / Math.max(1, m.end - m.start),
    y: 1 - ((p.altFt ?? 0) / top) * ((PROFILE_H - 6) / PROFILE_H),
    altFt: p.altFt,
    kmh,
    at: p.at,
  };
}
