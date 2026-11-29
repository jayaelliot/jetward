import { CONFIG, type LiveResponse } from "@jetward/core";
import { type AdsbAircraft, type AdsbQuery, fetchAdsb, lookupUrl } from "../adsb/adsblol.ts";
import { pickAircraft } from "../adsb/detect.ts";
import { newApp } from "../app.ts";
import { me, requireUser } from "../auth/session.ts";
import { getAdsb } from "../deps.ts";
import type { Db } from "../lib/db.ts";
import { nowSec } from "../lib/util.ts";
import { userAgent } from "../provider/user-agent.ts";
import { friendCanSee } from "./friend-flights.ts";

/**
 * The live position of one flight's aircraft (live map). The open detail sheet asks every 15 s; the Worker looks the aircraft up on adsb.lol
 * the way the poller does (registration, else hex, else callsign) and answers with one fix.
 *
 * - Access: my own `user_flight` row, or a flight a friend lets me see. Everything else, and
 *   manual flights, is the same 404. Not on share pages.
 * - Cache: one answer per lookup URL for 5 s, shared by everyone looking at that aircraft; a
 *   429 is remembered for its `Retry-After` (else 30 s) and served as paused/rate. The Cache API
 *   may do nothing on a default Cloudflare-provided host (UNVERIFIED), so a small per-isolate
 *   map sits in front of it and does the same job there.
 * - Budget: adsb.lol's /v2/ lookups are metered. Before an upstream call, the
 *   poll_log rows of the poller ('adsb'), the trace fetch ('trace') and this route ('live') of
 *   the last 24 h are counted; at `CONFIG.adsb.liveDailyCap` the answer is paused/budget and
 *   nothing is sent. Every upstream call writes one 'live' row.
 */
export const live = newApp();
live.use("/live/*", requireUser);

const NOT_FOUND = { error: "not_found" } as const;
const FIX_TTL_SEC = 5;
const RATE_DEFAULT_SEC = 30;
const ERROR_RETRY_SEC = 30;
const BUDGET_RETRY_SEC = 15 * 60;
const DAY = 86_400;

interface Cached {
  res: LiveResponse;
  /** Epoch ms. */
  expires: number;
}

/** Per-isolate copy of the cache (see the header). Cleared of expired entries when it grows. */
const memory = new Map<string, Cached>();

async function cacheGet(url: string, now: number): Promise<Cached | null> {
  const m = memory.get(url);
  if (m && m.expires > now) return m;
  memory.delete(url);
  try {
    const hit = await caches.default.match(new Request(url));
    if (!hit) return null;
    const expires = Number(hit.headers.get("x-lf-expires"));
    if (!(expires > now)) return null;
    return { res: (await hit.json()) as LiveResponse, expires };
  } catch {
    return null;
  }
}

async function cachePut(url: string, res: LiveResponse, ttlSec: number, now: number) {
  const entry: Cached = { res, expires: now + ttlSec * 1000 };
  if (memory.size > 200) {
    for (const [k, v] of memory) if (v.expires <= now) memory.delete(k);
  }
  memory.set(url, entry);
  try {
    await caches.default.put(
      new Request(url),
      new Response(JSON.stringify(res), {
        headers: {
          "cache-control": `max-age=${ttlSec}`,
          "x-lf-expires": String(entry.expires),
          "content-type": "application/json",
        },
      }),
    );
  } catch {
    // No Cache API here: the in-memory copy has to do.
  }
}

/** A cached pause counts down: what is left of it, not what it started with. */
function remaining(c: Cached, now: number): LiveResponse {
  if (c.res.state !== "paused") return c.res;
  return { ...c.res, retryAfterSec: Math.max(1, Math.ceil((c.expires - now) / 1000)) };
}

interface LiveFlightRow {
  tail: string | null;
  icao24: string | null;
  callsign: string | null;
  manual_owner_id: string | null;
}

async function accessible(db: Db, userId: string, flightId: string): Promise<LiveFlightRow | null> {
  const cols = "f.tail, f.icao24, f.callsign, f.manual_owner_id";
  const own = await db.first<LiveFlightRow>(
    `SELECT ${cols} FROM user_flight uf JOIN flight f ON f.id = uf.flight_id
     WHERE uf.user_id = ? AND uf.flight_id = ?`,
    userId,
    flightId,
  );
  const row =
    own ??
    ((await friendCanSee(db, userId, flightId))
      ? await db.first<LiveFlightRow>(`SELECT ${cols} FROM flight f WHERE f.id = ?`, flightId)
      : null);
  return row && row.manual_owner_id == null ? row : null;
}

function toFix(a: AdsbAircraft | null, now: number): LiveResponse {
  if (!a || a.lat == null || a.lon == null) return { state: "none" };
  return {
    state: "fix",
    fix: {
      at: now - Math.max(0, Math.round((a.seenPos ?? 0) * 1000)),
      lat: a.lat,
      lon: a.lon,
      altFt: a.altFt,
      onGround: a.onGround,
      gsKt: a.gsKt,
      trackDeg: a.trackDeg,
      rateFpm: a.rateFpm,
      mach: a.mach,
      navAltFt: a.navAltFt,
      squawk: a.squawk,
      emergency: a.emergency,
    },
  };
}

live.get("/live/:flightId", async (c) => {
  const db = c.var.db;
  const flightId = c.req.param("flightId");
  const row = await accessible(db, me(c).id, flightId);
  if (!row) return c.json(NOT_FOUND, 404);
  const send = (body: LiveResponse) => c.json(body, 200, { "cache-control": "no-store" });

  const query: AdsbQuery = { registration: row.tail, hex: row.icao24, callsign: row.callsign };
  const url = lookupUrl(query);
  if (!url) return send({ state: "none" });

  const now = Date.now();
  const hit = await cacheGet(url, now);
  if (hit) return send(remaining(hit, now));

  const since = nowSec() - DAY;
  const used = await db.first<{ n: number }>(
    "SELECT COUNT(*) AS n FROM poll_log WHERE kind IN ('adsb', 'trace', 'live') AND at > ?",
    since,
  );
  if ((used?.n ?? 0) >= CONFIG.adsb.liveDailyCap) {
    return send({ state: "paused", reason: "budget", retryAfterSec: BUDGET_RETRY_SEC });
  }

  const res = await (getAdsb() ?? fetchAdsb)(query, {
    userAgent: userAgent(c.env),
    apiKey: c.env.ADSBLOL_API_KEY,
  });
  await db.run(
    "INSERT INTO poll_log (at, flight_id, kind, units, http_status, ms, note) VALUES (?, ?, 'live', 0, ?, ?, ?)",
    nowSec(),
    flightId,
    res.status,
    res.ms,
    res.ok ? `${res.aircraft.length} aircraft` : res.error,
  );

  if (!res.ok) {
    if (res.error === "rate_limited") {
      const retryAfterSec = res.retryAfterSec ?? RATE_DEFAULT_SEC;
      const paused: LiveResponse = { state: "paused", reason: "rate", retryAfterSec };
      await cachePut(url, paused, retryAfterSec, now);
      return send(paused);
    }
    return send({ state: "paused", reason: "error", retryAfterSec: ERROR_RETRY_SEC });
  }

  const hex = row.icao24?.toLowerCase();
  const aircraft =
    (hex ? res.aircraft.find((a) => a.hex === hex) : undefined) ??
    pickAircraft(res.aircraft, { registration: row.tail, callsign: row.callsign });
  const body = toFix(aircraft, Date.now());
  await cachePut(url, body, FIX_TTL_SEC, now);
  return send(body);
});
