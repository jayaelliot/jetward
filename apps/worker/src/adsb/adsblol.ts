/**
 * adsb.lol client (server-side ADS-B).
 * - Rate limits are "dynamic"; 429 was seen at one request a minute. So: one request per
 *   flight per check, only near departure/arrival (schedule.ts), no retries, back off on 429.
 * - User-Agent identifies the app and its origin.
 * - Lookup by registration (/v2/registration/{reg}), else hex, else callsign. The API docs page
 *   returned 503 on 2026-11-06/07, so paths come from the API source (UNVERIFIED live).
 * - `x-api-key` (secret ADSBLOL_API_KEY, optional) on every request: 1,000 requests/day instead
 *   of 500 per IP for the trace endpoint (track/trace.ts); without it we behave as before.
 * - Data: ODbL 1.0 (credited on the Data sources page).
 */
const ADSB_LOL = "https://api.adsb.lol";

export interface AdsbAircraft {
  hex: string;
  registration: string | null;
  callsign: string | null;
  lat: number | null;
  lon: number | null;
  /** Barometric altitude in ft, or null; `onGround` when the feed says "ground". */
  altFt: number | null;
  onGround: boolean;
  gsKt: number | null;
  trackDeg: number | null;
  /** Vertical rate, ft/min. */
  rateFpm: number | null;
  /** Seconds since the last position. */
  seenPos: number | null;
  /** Mach number, or null. */
  mach: number | null;
  /** Selected altitude, ft (`nav_altitude_mcp`), or null. */
  navAltFt: number | null;
  squawk: string | null;
  /** readsb's emergency field ("none", "general", "nordo", "unlawful", ...), lower-case, or null. */
  emergency: string | null;
}

export type AdsbResult =
  | {
      ok: true;
      status: number;
      ms: number;
      aircraft: AdsbAircraft[];
      endpoint: string;
      raw: string;
    }
  | {
      ok: false;
      status: number | null;
      ms: number;
      error: "rate_limited" | "blocked" | "server" | "network" | "bad";
      endpoint: string;
      /** From the `Retry-After` header of a 429, in seconds. */
      retryAfterSec?: number | null;
    };

export interface AdsbQuery {
  registration?: string | null;
  hex?: string | null;
  callsign?: string | null;
}

export function endpointFor(q: AdsbQuery): string | null {
  if (q.registration) return `/v2/registration/${encodeURIComponent(q.registration.toUpperCase())}`;
  if (q.hex) return `/v2/hex/${encodeURIComponent(q.hex.toLowerCase())}`;
  if (q.callsign) return `/v2/callsign/${encodeURIComponent(q.callsign.toUpperCase())}`;
  return null;
}

/** The full lookup URL (the live route's cache key), or null without anything to look up. */
export function lookupUrl(q: AdsbQuery): string | null {
  const path = endpointFor(q);
  return path ? `${ADSB_LOL}${path}` : null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim().toUpperCase() : null;
const lower = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim().toLowerCase() : null;

function parseAircraft(body: unknown): AdsbAircraft[] {
  const list = (body as { ac?: unknown[] } | null)?.ac;
  if (!Array.isArray(list)) return [];
  return list.flatMap((a) => {
    const o = a as Record<string, unknown>;
    if (typeof o.hex !== "string") return [];
    const alt = o.alt_baro;
    return [
      {
        hex: o.hex.toLowerCase(),
        registration: str(o.r),
        callsign: str(o.flight),
        lat: num(o.lat),
        lon: num(o.lon),
        altFt: num(alt),
        onGround: alt === "ground",
        gsKt: num(o.gs),
        trackDeg: num(o.track),
        rateFpm: num(o.baro_rate) ?? num(o.geom_rate),
        seenPos: num(o.seen_pos) ?? num(o.seen),
        mach: num(o.mach),
        navAltFt: num(o.nav_altitude_mcp),
        // readsb sends the squawk as a 4-digit string; keep digits only, else null.
        squawk: typeof o.squawk === "string" && /^[0-7]{4}$/.test(o.squawk) ? o.squawk : null,
        emergency: lower(o.emergency),
      },
    ];
  });
}

export async function fetchAdsb(
  q: AdsbQuery,
  opts: { userAgent: string; fetchFn?: typeof fetch; apiKey?: string | undefined },
): Promise<AdsbResult> {
  const path = endpointFor(q);
  if (!path) return { ok: false, status: null, ms: 0, error: "bad", endpoint: "" };
  const f = opts.fetchFn ?? fetch;
  const start = Date.now();
  try {
    const res = await f(`${ADSB_LOL}${path}`, {
      headers: {
        "User-Agent": opts.userAgent,
        Accept: "application/json",
        // Optional free key: a bigger daily quota. Sent on every adsb.lol request.
        ...(opts.apiKey ? { "x-api-key": opts.apiKey } : {}),
      },
    });
    const ms = Date.now() - start;
    if (res.status === 429) {
      const ra = Number(res.headers.get("Retry-After"));
      const retryAfterSec = Number.isFinite(ra) && ra > 0 ? Math.ceil(ra) : null;
      return { ok: false, status: 429, ms, error: "rate_limited", endpoint: path, retryAfterSec };
    }
    if (res.status === 401 || res.status === 403) {
      return { ok: false, status: res.status, ms, error: "blocked", endpoint: path };
    }
    if (res.status >= 500)
      return { ok: false, status: res.status, ms, error: "server", endpoint: path };
    if (res.status === 404)
      return { ok: true, status: 404, ms, aircraft: [], endpoint: path, raw: "" };
    if (!res.ok) return { ok: false, status: res.status, ms, error: "bad", endpoint: path };
    const raw = await res.text();
    let body: unknown = null;
    try {
      body = JSON.parse(raw);
    } catch {
      return { ok: false, status: res.status, ms, error: "server", endpoint: path };
    }
    return { ok: true, status: res.status, ms, aircraft: parseAircraft(body), endpoint: path, raw };
  } catch {
    return { ok: false, status: null, ms: Date.now() - start, error: "network", endpoint: path };
  }
}
