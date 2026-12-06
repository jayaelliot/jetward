import type { TrackFix } from "@jetward/core";

/**
 * OpenSky Network flight track, fetched once after landing to fill the gaps in our own
 * adsb.lol samples. Facts from https://openskynetwork.github.io/opensky-api/rest.html (read
 * 2026-11-09):
 * - OAuth2 client credentials only: POST the token endpoint below with grant_type, client_id and
 *   client_secret (form-encoded); tokens last 30 min; send `Authorization: Bearer <token>`.
 *   We fetch a fresh token per track (a couple per day), so nothing is cached.
 * - `GET /tracks/all?icao24=<lower-case hex>&time=<epoch s>`; `time` is any moment of the flight
 *   (we pass the middle of [takeoff, landing], safely inside OpenSky's own start/end).
 *   "Purely experimental … can be out of order at any time": every failure here leaves our own
 *   samples as they are.
 * - Response: { icao24, startTime, endTime, callsign, path: [[time, lat, lon, baro_altitude (m),
 *   true_track, on_ground], …] }; lat/lon/altitude may be null.
 * - UNVERIFIED: the status code for "no track" (the docs only name 404 for /flights; we treat 404
 *   as empty), and whether OpenSky blocks Cloudflare Workers IPs ("we may block AWS and other
 *   hyperscalers"); a 403 is logged as blocked.
 * - Credits: a live or < 24 h track costs 4 of a standard account's 4,000 per day.
 * - Terms: research and non-commercial use; anyone deploying it has to check that their use qualifies
 *   (UNVERIFIED whether that wording covers a personal tracker).
 */
export const OPENSKY_TOKEN_URL =
  "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token";
const OPENSKY_API = "https://opensky-network.org/api";
/** Per request; the tick must not hang on an experimental endpoint. */
const OPENSKY_TIMEOUT_MS = 8000;

const M_TO_FT = 3.28084;

type OpenSkyError =
  | "auth"
  | "rate_limited"
  | "blocked"
  | "not_found"
  | "server"
  | "network"
  | "bad";

export type OpenSkyResult =
  | { ok: true; status: number; ms: number; fixes: TrackFix[]; requests: number }
  | {
      ok: false;
      status: number | null;
      ms: number;
      error: OpenSkyError;
      /** External requests made (the token fetch counts). */
      requests: number;
    };

export interface OpenSkyCreds {
  clientId: string;
  clientSecret: string;
}

/** The client credentials from the Worker secrets, or null when either is missing. */
export function openskyCreds(env: {
  OPENSKY_CLIENT_ID?: string | undefined;
  OPENSKY_CLIENT_SECRET?: string | undefined;
}): OpenSkyCreds | null {
  const clientId = env.OPENSKY_CLIENT_ID?.trim();
  const clientSecret = env.OPENSKY_CLIENT_SECRET?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export interface OpenSkyOpts {
  userAgent: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

export function parseOpenSkyPath(body: unknown): TrackFix[] {
  const path = (body as { path?: unknown } | null)?.path;
  if (!Array.isArray(path)) return [];
  const out: TrackFix[] = [];
  for (const w of path) {
    if (!Array.isArray(w)) continue;
    const [t, lat, lon, alt, , ground] = w as unknown[];
    if (typeof t !== "number" || typeof lat !== "number" || typeof lon !== "number") continue;
    if (ground === true) continue;
    out.push({
      at: Math.round(t),
      lat,
      lon,
      altFt: typeof alt === "number" ? Math.round(alt * M_TO_FT) : null,
    });
  }
  return out;
}

function failure(status: number | null): OpenSkyError {
  if (status == null) return "network";
  if (status === 401) return "auth";
  if (status === 403) return "blocked";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "server";
  return "bad";
}

/** Token, then the track. Two requests at most; no retries (the caller schedules one, later). */
export async function fetchOpenSkyTrack(
  creds: OpenSkyCreds,
  icao24: string,
  time: number,
  opts: OpenSkyOpts,
): Promise<OpenSkyResult> {
  const f = opts.fetchFn ?? fetch;
  const timeout = opts.timeoutMs ?? OPENSKY_TIMEOUT_MS;
  const start = Date.now();
  const ms = () => Date.now() - start;
  let requests = 0;
  try {
    requests++;
    const tok = await f(OPENSKY_TOKEN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": opts.userAgent,
      },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
      }).toString(),
      signal: AbortSignal.timeout(timeout),
    });
    if (!tok.ok) {
      const error = tok.status === 400 || tok.status === 401 ? "auth" : failure(tok.status);
      return { ok: false, status: tok.status, ms: ms(), error, requests };
    }
    const token = ((await tok.json()) as { access_token?: unknown }).access_token;
    if (typeof token !== "string") {
      return { ok: false, status: tok.status, ms: ms(), error: "auth", requests };
    }
    requests++;
    const url = `${OPENSKY_API}/tracks/all?icao24=${encodeURIComponent(icao24.toLowerCase())}&time=${Math.round(time)}`;
    const res = await f(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        "User-Agent": opts.userAgent,
      },
      signal: AbortSignal.timeout(timeout),
    });
    if (res.status === 404) return { ok: true, status: 404, ms: ms(), fixes: [], requests };
    if (!res.ok) {
      return { ok: false, status: res.status, ms: ms(), error: failure(res.status), requests };
    }
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      return { ok: false, status: res.status, ms: ms(), error: "bad", requests };
    }
    return { ok: true, status: res.status, ms: ms(), fixes: parseOpenSkyPath(body), requests };
  } catch {
    return { ok: false, status: null, ms: ms(), error: "network", requests };
  }
}
