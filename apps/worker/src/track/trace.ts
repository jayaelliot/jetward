import { CONFIG, distanceKm, type LatLon, type TrackFix } from "@jetward/core";
import { mergeTrack, thin } from "./track.ts";

/**
 * The flown path from adsb.lol's full trace, once after landing. Facts (read 2026-11-12):
 * - `GET https://api.adsb.lol/1/trace/full/{hex}` (hex: 6 lower-case digits); spec
 *   https://api.adsb.lol/api/openapi.json. Metered: 500 requests/day per IP without a key, 1,000
 *   with a free key (`x-api-key`, secret ADSBLOL_API_KEY). Over quota: 429 + `Retry-After`; no
 *   trace recorded: 404. ODbL data, like the live lookups.
 * - The body is gzip-compressed JSON. Cloudflare's fetch decompresses it when the response says
 *   `Content-Encoding: gzip`; a raw gzip body (curl without --compressed saw one) is detected by
 *   its first two bytes (1f 8b) and decompressed here.
 * - Format: readsb `trace_full`, https://github.com/wiedehopf/readsb/blob/dev/README-json.md#trace-jsons.
 *   `{ icao, r, t, timestamp, trace: [[dt, lat, lon, alt, gs, track, flags, vrate, details|null,
 *   source, alt_geom, …], …] }`; absolute time = timestamp + dt; `alt` is feet, "ground" or null;
 *   flags bit 0 = stale position, bit 1 = start of a new leg. One file holds about a day and
 *   several legs of the aircraft.
 * - UNVERIFIED: that api.adsb.lol answers Cloudflare Worker IPs for this path (the map host
 *   adsb.lol/data/traces/… does not: 403), and how long a flight stays in the file (~24 h).
 */
const ADSB_LOL = "https://api.adsb.lol";
/** Per request; the file is large and the tick must not hang. */
const TRACE_TIMEOUT_MS = 8000;

export type TraceError = "rate_limited" | "blocked" | "server" | "network" | "bad";

export type TraceResult =
  | {
      ok: true;
      status: number;
      ms: number;
      /** The parsed JSON body; null for 404 (no trace recorded). */
      body: unknown;
    }
  | {
      ok: false;
      status: number | null;
      ms: number;
      error: TraceError;
      /** From the `Retry-After` header of a 429, in seconds. */
      retryAfterSec: number | null;
    };

export interface TraceOpts {
  userAgent: string;
  apiKey?: string | undefined;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

/** Body bytes to JSON: gzip (first two bytes 1f 8b) is decompressed, anything else is text. */
export async function decodeTraceBody(buf: ArrayBuffer): Promise<unknown> {
  const b = new Uint8Array(buf);
  let text: string;
  if (b.length > 2 && b[0] === 0x1f && b[1] === 0x8b) {
    const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
    text = await new Response(stream).text();
  } else {
    text = new TextDecoder().decode(b);
  }
  return JSON.parse(text);
}

/** Seconds from a `Retry-After` header (delta-seconds or an HTTP date), or null. */
export function retryAfterSeconds(v: string | null, nowMs = Date.now()): number | null {
  if (!v) return null;
  const n = Number(v);
  if (Number.isFinite(n)) return Math.max(0, Math.round(n));
  const d = Date.parse(v);
  return Number.isFinite(d) ? Math.max(0, Math.round((d - nowMs) / 1000)) : null;
}

/** One request for the aircraft's full trace. No retries: the caller schedules the next try. */
export async function fetchTrace(hex: string, opts: TraceOpts): Promise<TraceResult> {
  const f = opts.fetchFn ?? fetch;
  const start = Date.now();
  const ms = () => Date.now() - start;
  const fail = (status: number | null, error: TraceError, retryAfterSec: number | null = null) =>
    ({ ok: false, status, ms: ms(), error, retryAfterSec }) as const;
  try {
    const res = await f(`${ADSB_LOL}/1/trace/full/${encodeURIComponent(hex.toLowerCase())}`, {
      headers: {
        "User-Agent": opts.userAgent,
        Accept: "application/json",
        ...(opts.apiKey ? { "x-api-key": opts.apiKey } : {}),
      },
      signal: AbortSignal.timeout(opts.timeoutMs ?? TRACE_TIMEOUT_MS),
    });
    if (res.status === 404) return { ok: true, status: 404, ms: ms(), body: null };
    if (res.status === 429)
      return fail(429, "rate_limited", retryAfterSeconds(res.headers.get("Retry-After")));
    if (res.status === 401 || res.status === 403) return fail(res.status, "blocked");
    if (res.status >= 500) return fail(res.status, "server");
    if (!res.ok) return fail(res.status, "bad");
    try {
      return {
        ok: true,
        status: res.status,
        ms: ms(),
        body: await decodeTraceBody(await res.arrayBuffer()),
      };
    } catch {
      return fail(res.status, "bad");
    }
  } catch {
    return fail(null, "network");
  }
}

/** What the flight's trace has to be cut to. */
export interface TraceWindow {
  /** Our takeoff (epoch s). */
  takeoff: number;
  /**
   * A real landing, when one is known: the end is landing + 5 min. Null (no landing, or only our
   * own estimate): the end is takeoff + 1.5 × the block time, cut at the first new-leg flag, and
   * the first ground point at the destination is the landing.
   */
  landing: number | null;
  /** Scheduled block time (arrival − departure), for the end when there is no landing. */
  blockSec: number | null;
  dest: LatLon;
}

export interface TraceParse {
  fixes: TrackFix[];
  /** The first ground point near the destination after takeoff: a seen landing. */
  landing: { at: number; lat: number; lon: number } | null;
  /** Trace points inside the window. */
  seen: number;
}

const T = CONFIG.track;
/** Leave this early before takeoff: the trace's clock and ours differ by a little. */
const LEAD = 120;
/** Keep this long after a known landing. */
const TAIL = 300;
/** A ground point this near the destination is the landing. */
export const LANDING_KM = 10;
const MIN_WINDOW = 2 * 3600;

/**
 * No landing yet and a hole in the file longer than this: a point farther from the destination
 * than the last one by more than `TURN_BACK_KM` is another flight (the aircraft's return leg, which
 * readsb does not always flag as a new leg and which can start hours after the last point), and
 * the path ends there. A real flight closes on its destination across a hole this long.
 */
const TURN_BACK_GAP = 30 * 60;
const TURN_BACK_KM = 100;

const FLAG_STALE = 1;
const FLAG_NEW_LEG = 2;

/**
 * The flight's points out of a readsb full trace: inside the window, no stale positions, no
 * ground points (the first one at the destination is reported as the landing instead and ends
 * the path, as its last point). Thinned to the point cap. Pure; one pass over the file.
 */
export function parseTrace(body: unknown, w: TraceWindow): TraceParse {
  const empty: TraceParse = { fixes: [], landing: null, seen: 0 };
  const o = body as { timestamp?: unknown; trace?: unknown } | null;
  if (!o || typeof o.timestamp !== "number" || !Array.isArray(o.trace)) return empty;
  const base = o.timestamp;
  const from = w.takeoff - LEAD;
  const to =
    w.landing != null ? w.landing + TAIL : w.takeoff + 1.5 * Math.max(MIN_WINDOW, w.blockSec ?? 0);
  const fixes: TrackFix[] = [];
  let landing: TraceParse["landing"] = null;
  let seen = 0;
  for (const p of o.trace as unknown[]) {
    if (!Array.isArray(p)) continue;
    const dt = p[0];
    if (typeof dt !== "number") continue;
    const at = Math.round(base + dt);
    if (at < from) continue;
    if (at > to) break; // points are in time order
    const flags = typeof p[6] === "number" ? p[6] : 0;
    if (w.landing == null && at > w.takeoff && (flags & FLAG_NEW_LEG) !== 0) break;
    seen++;
    const lat = p[1];
    const lon = p[2];
    if (typeof lat !== "number" || typeof lon !== "number") continue;
    if ((flags & FLAG_STALE) !== 0) continue;
    const alt = p[3];
    if (alt === "ground") {
      if (at > w.takeoff && distanceKm({ lat, lon }, w.dest) <= LANDING_KM) {
        landing = { at, lat, lon };
        fixes.push({ at, lat, lon, altFt: null });
        break;
      }
      continue;
    }
    const last = fixes[fixes.length - 1];
    if (last && at <= last.at) continue;
    if (
      w.landing == null &&
      last &&
      at - last.at > TURN_BACK_GAP &&
      distanceKm({ lat, lon }, w.dest) > distanceKm(last, w.dest) + TURN_BACK_KM
    ) {
      break;
    }
    fixes.push({ at, lat, lon, altFt: typeof alt === "number" ? Math.round(alt) : null });
  }
  return {
    fixes: fixes.length > T.maxPoints ? thin(fixes, T.maxPoints) : fixes,
    landing,
    seen,
  };
}

/**
 * The trace is the base; our own live samples fill only the gaps longer than CONFIG.track.gapFill.
 * `mergeTrack` with the arguments swapped. Pure.
 */
export function mergeTraceTrack(
  trace: readonly TrackFix[],
  ours: readonly TrackFix[],
  takeoff: number,
  landing: number,
): { fixes: TrackFix[]; added: number } {
  return mergeTrack(trace, ours, takeoff, landing);
}
