import { CONFIG, type LiveResponse } from "@jetward/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AdsbAircraft, AdsbQuery, AdsbResult } from "../src/adsb/adsblol.ts";
import { setTestDeps } from "../src/deps.ts";
import { ac } from "./fakes.ts";
import { Client, claim, db, owner, resetDb } from "./helpers.ts";

const now = () => Math.floor(Date.now() / 1000);
const H = 3600;
const DAY = 86_400;

/** The adsb.lol lookup, swapped in through `setTestDeps`. Counts calls and keeps their queries. */
class Upstream {
  queries: AdsbQuery[] = [];
  result: AdsbResult = ok([]);
  fn = async (q: AdsbQuery): Promise<AdsbResult> => {
    this.queries.push(q);
    return this.result;
  };
}
const ok = (aircraft: AdsbAircraft[]): AdsbResult => ({
  ok: true,
  status: 200,
  ms: 12,
  aircraft,
  endpoint: "/v2/x",
  raw: "",
});
const limited = (retryAfterSec: number | null): AdsbResult => ({
  ok: false,
  status: 429,
  ms: 3,
  error: "rate_limited",
  endpoint: "/v2/x",
  retryAfterSec,
});

let seq = 0;
/** A flight row (unique tail per call: the cache is keyed by the lookup URL) and, optionally, a link. */
async function seed(opts: {
  user?: string;
  role?: string;
  override?: string | null;
  tail?: string | null;
  icao24?: string | null;
  callsign?: string | null;
  manualOwner?: string | null;
}) {
  const n = ++seq;
  const id = `lf${n}`;
  const tail = opts.tail === undefined ? `N${n}LIVE` : opts.tail;
  await db().run(
    `INSERT INTO flight (id, canonical_key, operating_carrier, flight_number, dep_date, origin_iata, dest_iata,
       origin_tz, dest_tz, status, dep_gate_sched, arr_gate_sched, tail, icao24, callsign, manual_owner_id,
       created_at, updated_at)
     VALUES (?, ?, 'KL', '1521', ?, 'AMS', 'BCN', 'Europe/Amsterdam', 'Europe/Madrid', 'departed', ?, ?, ?, ?, ?, ?, 1, ?)`,
    id,
    opts.manualOwner ? `manual:${id}` : id,
    new Date().toISOString().slice(0, 10),
    now() - H,
    now() + H,
    tail,
    opts.icao24 ?? null,
    opts.callsign ?? null,
    opts.manualOwner ?? null,
    now(),
  );
  if (opts.user) {
    await db().run(
      `INSERT INTO user_flight (id, user_id, flight_id, role, share_override, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, 1)`,
      `uf-${opts.user}-${id}`,
      opts.user,
      id,
      opts.role ?? "traveller",
      opts.override ?? null,
    );
  }
  return { id, tail };
}

async function member(admin: Client, name: string) {
  const inv = await admin.json<{ url: string }>("/api/admin/invites", { kind: "signup" });
  const made = await claim(inv.body.url, name);
  const mine = await made.client.json<{ id: string }>("/api/me");
  return { client: made.client, id: mine.body.id };
}

const logRows = (kind: string) =>
  db().all<{ flight_id: string; http_status: number | null; ms: number | null }>(
    "SELECT flight_id, http_status, ms FROM poll_log WHERE kind = ?",
    kind,
  );
const get = (c: Client, id: string) => c.json<LiveResponse | { error: string }>(`/api/live/${id}`);

describe("GET /api/live/:flightId", () => {
  let dee: Client;
  let deeId: string;
  let up: Upstream;
  beforeEach(async () => {
    await resetDb();
    const o = await owner();
    dee = o.client;
    deeId = (await dee.json<{ id: string }>("/api/me")).body.id;
    up = new Upstream();
    setTestDeps({ adsb: up.fn });
  });
  afterEach(() => setTestDeps({}));

  it("is 401 signed out", async () => {
    const f = await seed({ user: deeId });
    const res = await new Client().json(`/api/live/${f.id}`);
    expect(res.status).toBe(401);
    expect(up.queries).toHaveLength(0);
  });

  it("is 404 for a flight that doesn't exist, isn't mine, isn't shared or is manual", async () => {
    expect((await get(dee, "nope")).status).toBe(404);
    const ada = await member(dee, "Ada");
    const theirs = await seed({ user: ada.id });
    expect((await get(dee, theirs.id)).status).toBe(404); // not a friend
    await db().run(
      "INSERT INTO friend (user_id, friend_user_id, can_see, alert_level, created_at) VALUES (?, ?, 1, 'landed', 1)",
      ada.id,
      deeId,
    );
    const hidden = await seed({ user: ada.id, override: "hidden" });
    expect((await get(dee, hidden.id)).status).toBe(404); // hidden from friends
    const manual = await seed({ user: deeId, manualOwner: deeId });
    expect((await get(dee, manual.id)).status).toBe(404); // manual flights have no live feed
    expect(up.queries).toHaveLength(0);
    // The same friend's visible flight is fine.
    const shown = await seed({ user: ada.id });
    up.result = ok([ac({ registration: shown.tail, lat: 50, lon: 5, onGround: false })]);
    expect((await get(dee, shown.id)).status).toBe(200);
  });

  it("answers a fix for my flight, looked up by tail, and writes one 'live' poll_log row", async () => {
    const f = await seed({ user: deeId, icao24: "abc123", callsign: "KLM1521" });
    up.result = ok([
      ac({
        hex: "abc123",
        registration: f.tail,
        lat: 51.5,
        lon: 3.2,
        altFt: 37000,
        onGround: false,
        gsKt: 472,
        trackDeg: 274,
        rateFpm: -64,
        seenPos: 2,
        mach: 0.78,
        navAltFt: 37000,
        squawk: "2312",
        emergency: "none",
      }),
    ]);
    const before = Date.now();
    const res = await get(dee, f.id);
    expect(res.status).toBe(200);
    const body = res.body as Extract<LiveResponse, { state: "fix" }>;
    expect(body.state).toBe("fix");
    expect(body.fix).toMatchObject({
      lat: 51.5,
      lon: 3.2,
      altFt: 37000,
      onGround: false,
      gsKt: 472,
      trackDeg: 274,
      rateFpm: -64,
      mach: 0.78,
      navAltFt: 37000,
      squawk: "2312",
      emergency: "none",
    });
    // Position time is the response time less seen_pos (2 s).
    expect(body.fix.at).toBeGreaterThanOrEqual(before - 2000);
    expect(body.fix.at).toBeLessThanOrEqual(Date.now() - 2000 + 5);
    expect(up.queries).toEqual([{ registration: f.tail, hex: "abc123", callsign: "KLM1521" }]);
    const rows = await logRows("live");
    expect(rows).toEqual([{ flight_id: f.id, http_status: 200, ms: 12 }]);
  });

  it("never sends without a key to look the aircraft up by; says none", async () => {
    const f = await seed({ user: deeId, tail: null });
    expect((await get(dee, f.id)).body).toEqual({ state: "none" });
    expect(up.queries).toHaveLength(0);
  });

  it("says none when the feed doesn't have the aircraft or it has no position", async () => {
    const a = await seed({ user: deeId });
    expect((await get(dee, a.id)).body).toEqual({ state: "none" });
    const b = await seed({ user: deeId });
    up.result = ok([ac({ registration: b.tail, lat: null, lon: null })]);
    expect((await get(dee, b.id)).body).toEqual({ state: "none" });
  });

  it("serves the second request from the cache: one upstream call, one poll_log row", async () => {
    const f = await seed({ user: deeId });
    up.result = ok([ac({ registration: f.tail, lat: 40, lon: 4, onGround: false })]);
    const a = await get(dee, f.id);
    const b = await get(dee, f.id);
    expect(up.queries).toHaveLength(1);
    expect(b.body).toEqual(a.body);
    expect(await logRows("live")).toHaveLength(1);
  });

  it("shares the cache between two viewers of one aircraft", async () => {
    const ada = await member(dee, "Ada");
    const f = await seed({ user: deeId });
    await db().run(
      "INSERT INTO user_flight (id, user_id, flight_id, role, created_at, updated_at) VALUES ('uf-ada', ?, ?, 'follower', 1, 1)",
      ada.id,
      f.id,
    );
    up.result = ok([ac({ registration: f.tail, lat: 40, lon: 4, onGround: false })]);
    await get(dee, f.id);
    expect((await get(ada.client, f.id)).status).toBe(200);
    expect(up.queries).toHaveLength(1);
  });

  it("turns a 429 into paused/rate with its Retry-After and remembers it", async () => {
    const f = await seed({ user: deeId });
    up.result = limited(45);
    const a = await get(dee, f.id);
    expect(a.body).toEqual({ state: "paused", reason: "rate", retryAfterSec: 45 });
    const b = await get(dee, f.id);
    expect(up.queries).toHaveLength(1); // the pause is cached: no second upstream call
    const left = (b.body as { retryAfterSec: number }).retryAfterSec;
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThanOrEqual(45);
    expect((await logRows("live"))[0]?.http_status).toBe(429);
  });

  it("uses 30 s for a 429 without Retry-After", async () => {
    const f = await seed({ user: deeId });
    up.result = limited(null);
    expect((await get(dee, f.id)).body).toEqual({
      state: "paused",
      reason: "rate",
      retryAfterSec: 30,
    });
  });

  it("turns a network error or a server error into paused/error and doesn't cache it", async () => {
    const f = await seed({ user: deeId });
    up.result = { ok: false, status: null, ms: 5, error: "network", endpoint: "/v2/x" };
    expect((await get(dee, f.id)).body).toEqual({
      state: "paused",
      reason: "error",
      retryAfterSec: 30,
    });
    await get(dee, f.id);
    expect(up.queries).toHaveLength(2);
  });

  describe("daily budget", () => {
    const fill = (kind: string, n: number, at: number) =>
      db().batch(
        Array.from({ length: n }, () =>
          db().stmt(
            "INSERT INTO poll_log (at, flight_id, kind, units, http_status, ms) VALUES (?, NULL, ?, 0, 200, 1)",
            at,
            kind,
          ),
        ),
      );

    it("pauses at the cap counting adsb, trace and live rows, with no upstream call", async () => {
      const cap = CONFIG.adsb.liveDailyCap;
      await fill("adsb", 300, now() - H);
      await fill("trace", 200, now() - 2 * H);
      await fill("live", cap - 500, now() - 3 * H);
      const f = await seed({ user: deeId });
      const res = await get(dee, f.id);
      expect(res.body).toEqual({ state: "paused", reason: "budget", retryAfterSec: 900 });
      expect(up.queries).toHaveLength(0);
      expect(await logRows("live")).toHaveLength(cap - 500); // nothing new written
    });

    it("doesn't count other providers' rows or rows older than 24 h", async () => {
      const cap = CONFIG.adsb.liveDailyCap;
      await fill("status", cap, now() - H); // AeroDataBox, not adsb.lol
      await fill("track", cap, now() - H); // OpenSky
      await fill("adsb", cap, now() - DAY - 60);
      const f = await seed({ user: deeId });
      up.result = ok([ac({ registration: f.tail, lat: 1, lon: 1, onGround: false })]);
      expect((await get(dee, f.id)).body).toMatchObject({ state: "fix" });
      expect(up.queries).toHaveLength(1);
    });

    it("still serves a cached answer when the budget is spent", async () => {
      const f = await seed({ user: deeId });
      up.result = ok([ac({ registration: f.tail, lat: 1, lon: 1, onGround: false })]);
      await get(dee, f.id);
      await fill("adsb", CONFIG.adsb.liveDailyCap, now() - H);
      expect((await get(dee, f.id)).body).toMatchObject({ state: "fix" });
    });
  });
});
