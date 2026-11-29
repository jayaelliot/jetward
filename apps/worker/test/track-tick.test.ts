import { env } from "cloudflare:workers";
import type { FlightView, SyncResponse, TrackFix } from "@jetward/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setTestDeps } from "../src/deps.ts";
import type { Env } from "../src/env.ts";
import { TRACE_FETCH, TRACK_FETCH } from "../src/poll/schedule.ts";
import { tick } from "../src/poll/tick.ts";
import type { OpenSkyResult } from "../src/track/opensky.ts";
import { ac, FakeAdsb, FakeProvider, FakeTrace, klState, T0 } from "./fakes.ts";
import { type Client, db, owner, resetDb } from "./helpers.ts";

const M = 60;
const H = 3600;

class FakeOpenSky {
  calls: { icao24: string; time: number }[] = [];
  next: OpenSkyResult = { ok: true, status: 200, ms: 1, fixes: [], requests: 2 };
  fn = async (_c: unknown, icao24: string, time: number) => {
    this.calls.push({ icao24, time });
    return this.next;
  };
}

interface Row {
  rev: number;
  dep_rwy_act: number | null;
  arr_rwy_act: number | null;
  next_adsb_at: number | null;
  next_poll_at: number | null;
  next_track_at: number | null;
  icao24: string | null;
}
interface TrackRow {
  t0: number;
  points: string;
  n: number;
  source: string;
  opensky_tries: number;
  opensky_status: string | null;
}

const flightRow = async () => (await db().first<Row>("SELECT * FROM flight")) as Row;
const trackRow = () => db().first<TrackRow>("SELECT * FROM flight_track");

describe("the recorded path through the poller", () => {
  let provider: FakeProvider;
  let adsb: FakeAdsb;
  let opensky: FakeOpenSky;
  let trace: FakeTrace;
  let client: Client;
  const withSecrets: Env = { ...env, OPENSKY_CLIENT_ID: "id", OPENSKY_CLIENT_SECRET: "secret" };

  beforeEach(async () => {
    await resetDb();
    provider = new FakeProvider();
    // A 4 h schedule on AMS–LHR, so the plane can be early by a lot.
    provider.state = klState({
      times: {
        gateDep: { scheduled: T0 },
        rwyDep: { scheduled: T0 + 900 },
        rwyArr: { scheduled: T0 + 4 * H },
        gateArr: { scheduled: T0 + 4 * H + 600 },
      },
    });
    adsb = new FakeAdsb();
    opensky = new FakeOpenSky();
    trace = new FakeTrace();
    setTestDeps({ provider, adsb: adsb.fn });
    ({ client } = await owner());
    const look = await client.json<{ candidates: { id: string }[] }>("/api/flights/lookup", {
      query: "KL1521",
      date: "2026-12-03",
    });
    await client.json("/api/flights", { flightId: look.body.candidates[0]?.id, role: "traveller" });
  });
  afterEach(() => setTestDeps({}));

  const run = (now: number, e: Env = withSecrets, p: FakeProvider | null = provider) =>
    tick(e, db(), { now, provider: p, adsb: adsb.fn, opensky: opensky.fn, trace: trace.fn });

  async function prepareCallsignAdsb(now: number, tail: string | null = null) {
    await db().run(
      "UPDATE flight SET tail = ?, callsign = 'KLM1521', next_adsb_at = ?, next_poll_at = NULL, inbound_checked_at = ?",
      tail,
      now,
      now,
    );
  }

  /** Takes off, samples twice, lands; returns the times used. */
  async function fly(e: Env = withSecrets) {
    const t1 = T0 + 15 * M;
    adsb.see(
      ac({
        lat: 52.35,
        lon: 4.5,
        altFt: 3000,
        onGround: false,
        gsKt: 200,
        trackDeg: 260,
        seenPos: 1,
      }),
    );
    await run(t1, e);
    const t2 = t1 + 5 * M;
    adsb.see(
      ac({
        lat: 52.0,
        lon: 2.0,
        altFt: 30000,
        onGround: false,
        gsKt: 450,
        trackDeg: 250,
        seenPos: 2,
      }),
    );
    await run(t2, e);
    const t3 = t2 + 30 * M; // a 30-min gap (coverage), then on the ground at LHR
    adsb.see(
      ac({
        lat: 51.47,
        lon: -0.45,
        altFt: null,
        onGround: true,
        gsKt: 10,
        trackDeg: 270,
        seenPos: 1,
      }),
    );
    await run(t3, e);
    return { t1, t2, t3 };
  }

  /** The trace fetch is over, so OpenSky may go: due 15 min after landing, as before. */
  async function traceMerged() {
    const r = await flightRow();
    const landed = r.arr_rwy_act ?? 0;
    const mem = JSON.parse(
      (await db().first<{ adsb_json: string }>("SELECT adsb_json FROM flight"))?.adsb_json ?? "{}",
    );
    await db().run(
      "UPDATE flight SET adsb_json = ?, next_track_at = ?",
      JSON.stringify({ ...mem, traceTries: 1, traceStatus: "merged" }),
      landed + TRACK_FETCH.after,
    );
    return landed + TRACK_FETCH.after;
  }

  it("samples while airborne, moves rev with each point and sends the path in sync", async () => {
    const r0 = await flightRow();
    const t1 = T0 + 15 * M;
    adsb.see(
      ac({
        lat: 52.35,
        lon: 4.5,
        altFt: 3000,
        onGround: false,
        gsKt: 200,
        trackDeg: 260,
        seenPos: 1,
      }),
    );
    await run(t1);
    const r1 = await flightRow();
    expect(r1.dep_rwy_act).not.toBeNull();
    expect((await trackRow())?.n).toBe(1);
    expect(r1.rev).toBeGreaterThan(r0.rev);
    // Cruising (estimate > 30 min away): next sample in 5 min.
    expect(r1.next_adsb_at).toBe(t1 + 5 * M);

    // The same fix again (no newer position): nothing appended, rev unchanged.
    adsb.see(
      ac({
        lat: 52.35,
        lon: 4.5,
        altFt: 3000,
        onGround: false,
        gsKt: 200,
        trackDeg: 260,
        seenPos: 301,
      }),
    );
    await run(t1 + 5 * M);
    expect((await trackRow())?.n).toBe(1);
    expect((await flightRow()).rev).toBe(r1.rev);

    // A new fix, 21 min from LHR by ADS-B (the schedule still says 3 h): 2-min samples now.
    const t2 = t1 + 10 * M;
    adsb.see(
      ac({
        lat: 52.0,
        lon: 2.0,
        altFt: 30000,
        onGround: false,
        gsKt: 450,
        trackDeg: 250,
        seenPos: 2,
      }),
    );
    await run(t2);
    const r2 = await flightRow();
    expect((await trackRow())?.n).toBe(2);
    expect(r2.rev).toBeGreaterThan(r1.rev);
    expect(r2.next_adsb_at).toBe(t2 + 2 * M);

    const sync = await client.json<SyncResponse>("/api/sync");
    const track = sync.body.flights[0]?.track;
    expect(track?.src).toBe("adsb");
    expect(track?.pts).toHaveLength(2);
    expect(track?.pts[1]).toEqual([t2 - 2 - (track?.t0 ?? 0), 52, 2, 30000]);
  });

  it("fills a missing tail from the callsign aircraft after takeoff and bumps rev", async () => {
    const now = T0 + 15 * M;
    await prepareCallsignAdsb(now);
    const before = await db().first<{ rev: number; updated_at: number }>(
      "SELECT rev, updated_at FROM flight",
    );
    adsb.see(
      ac({
        registration: "ph-new-1",
        lat: 52.35,
        lon: 4.5,
        altFt: 3000,
        onGround: false,
        gsKt: 200,
        trackDeg: 260,
        seenPos: 1,
      }),
    );

    await run(now, env, null);

    const after = await db().first<{
      tail: string | null;
      dep_rwy_act: number | null;
      rev: number;
      updated_at: number;
    }>("SELECT tail, dep_rwy_act, rev, updated_at FROM flight");
    expect(after?.dep_rwy_act).not.toBeNull();
    expect(after?.tail).toBe("PH-NEW-1");
    expect(after?.rev).toBe((before?.rev ?? 0) + 1);
    expect(after?.updated_at).toBe(now);
  });

  it("does not fill a missing tail from a callsign aircraft before takeoff", async () => {
    const now = T0;
    await prepareCallsignAdsb(now);
    adsb.see(
      ac({
        registration: "PH-NEW-1",
        lat: 52.3086,
        lon: 4.7639,
        onGround: true,
      }),
    );

    await run(now, env, null);

    const after = await db().first<{ tail: string | null; dep_rwy_act: number | null }>(
      "SELECT tail, dep_rwy_act FROM flight",
    );
    expect(after?.dep_rwy_act).toBeNull();
    expect(after?.tail).toBeNull();
  });

  it("never overwrites an existing tail with the callsign aircraft registration", async () => {
    const now = T0 + 15 * M;
    await prepareCallsignAdsb(now, "PH-OLD");
    adsb.see(
      ac({
        registration: "PH-NEW-1",
        lat: 52.35,
        lon: 4.5,
        altFt: 3000,
        onGround: false,
        gsKt: 200,
        trackDeg: 260,
        seenPos: 1,
      }),
    );

    await run(now, env, null);

    const after = await db().first<{ tail: string | null }>("SELECT tail FROM flight");
    expect(after?.tail).toBe("PH-OLD");
  });

  it("'lands in about 1 h' follows the ADS-B estimate, not the 3 h-later schedule", async () => {
    await fly();
    const alerts = await db().all<{ summary: string }>(
      "SELECT summary FROM flight_event WHERE user_id IS NOT NULL AND kind LIKE '%before_arrival%'",
    );
    const all = await db().all<{ summary: string }>(
      "SELECT summary FROM flight_event WHERE user_id IS NOT NULL ORDER BY id",
    );
    expect(all.some((a) => a.summary.includes("Lands in about 1 h"))).toBe(true);
    // The estimated landing (~T0 + 41 min = 14:01 London) is shown, not the scheduled 17:20.
    const line = all.find((a) => a.summary.includes("Lands in about 1 h"))?.summary ?? "";
    expect(line).toMatch(/Lands in about 1 h, 14:0\d LHR/);
    expect(alerts.length).toBeLessThanOrEqual(1);
  });

  it("after landing, OpenSky fills the gap once; our samples stay; rev moves", async () => {
    const { t2, t3 } = await fly();
    const landed = await flightRow();
    expect(landed.arr_rwy_act).not.toBeNull();
    expect(landed.next_adsb_at).toBeNull();
    expect((await trackRow())?.n).toBe(3); // takeoff fix, cruise fix, landing fix
    // The trace comes first; OpenSky waits for it.
    expect(landed.next_track_at).toBe((landed.arr_rwy_act ?? 0) + TRACE_FETCH.after);

    const at = await traceMerged();
    const gapPoint: TrackFix = { at: t2 + 15 * M, lat: 51.7, lon: 1.0, altFt: 20000 };
    opensky.next = {
      ok: true,
      status: 200,
      ms: 5,
      requests: 2,
      fixes: [
        { at: t2 + 10, lat: 9, lon: 9, altFt: 1 }, // next to our sample: ignored
        gapPoint,
        { at: t3 + 600, lat: 9, lon: 9, altFt: 1 }, // after landing: ignored
      ],
    };
    const report = await run(at);
    expect(report.trackCalls).toBe(1);
    expect(opensky.calls).toHaveLength(1);
    expect(opensky.calls[0]?.icao24).toBe("484506");
    const takeoff = landed.dep_rwy_act ?? 0;
    const landing = landed.arr_rwy_act ?? 0;
    expect(opensky.calls[0]?.time).toBe(Math.round((takeoff + landing) / 2));
    const tr = await trackRow();
    expect(tr?.n).toBe(4);
    expect(tr?.source).toBe("adsb+opensky");
    expect(tr?.opensky_status).toBe("merged");
    const after = await flightRow();
    expect(after.rev).toBeGreaterThan(landed.rev);
    expect(after.next_track_at).toBeNull();
    const log = await db().first<{ note: string }>(
      "SELECT note FROM poll_log WHERE kind = 'track'",
    );
    expect(log?.note).toBe("opensky 3 points, 1 added");

    // Never again.
    await run(at + 2 * H);
    expect(opensky.calls).toHaveLength(1);
  });

  it("a failed OpenSky fetch keeps our samples, retries once 30 min later, then gives up", async () => {
    await fly();
    const at = await traceMerged();
    opensky.next = { ok: false, status: 503, ms: 5, error: "server", requests: 2 };
    await run(at);
    let tr = await trackRow();
    expect(tr?.n).toBe(3);
    expect(tr?.opensky_status).toBe("failed:server");
    const retry = (await flightRow()).next_track_at;
    expect(retry).toBe(at + TRACK_FETCH.retryAfter);
    await run(retry ?? 0);
    tr = await trackRow();
    expect(tr?.opensky_tries).toBe(2);
    expect(tr?.n).toBe(3);
    expect((await flightRow()).next_track_at).toBeNull();
    expect(opensky.calls).toHaveLength(2);
  });

  it("without the OpenSky secrets the step is skipped silently", async () => {
    await fly(env);
    const r = await flightRow();
    expect(r.arr_rwy_act).not.toBeNull();
    // Only the trace is scheduled (it needs no secret); OpenSky is never asked.
    expect(r.next_track_at).toBe((r.arr_rwy_act ?? 0) + TRACE_FETCH.after);
    expect((await trackRow())?.n).toBe(3);
    expect(opensky.calls).toHaveLength(0);
    const errors = await db().first<{ n: number }>("SELECT COUNT(*) AS n FROM error_log");
    expect(errors?.n).toBe(0);
  });

  /** A trace file for the `fly()` flight with points only before T0 + 17 min and after T0 + 44 min. */
  function traceBody() {
    const pts = [16, 17, 44, 46, 48].map((min) => [
      min * 60,
      52.3 - min * 0.02,
      4.7 - min * 0.1,
      min < 20 ? 8000 : 4000,
      300,
      260,
      0,
      0,
      null,
      "adsb_icao",
    ]);
    return { icao: "484506", timestamp: T0, trace: pts };
  }

  it("the trace is fetched first: an empty answer waits for landing + 90 min and holds OpenSky back", async () => {
    await fly();
    const landed = await flightRow();
    const land = landed.arr_rwy_act ?? 0;
    const report = await run(land + TRACE_FETCH.after);
    expect(report.traceCalls).toBe(1);
    expect(trace.calls).toEqual([{ hex: "484506", apiKey: undefined }]);
    expect(opensky.calls).toHaveLength(0);
    expect((await trackRow())?.n).toBe(3);
    expect((await flightRow()).next_track_at).toBe(land + TRACE_FETCH.emptyRetryAfter);
    const log = await db().first<{ note: string; http_status: number }>(
      "SELECT note, http_status FROM poll_log WHERE kind = 'trace'",
    );
    expect(log).toEqual({ note: "trace 404", http_status: 404 });

    // The second try finds the file: the trace is the base, our sample fills only the hole.
    trace.next = { ok: true, status: 200, ms: 3, body: traceBody() };
    const rev = (await flightRow()).rev;
    const second = await run(land + TRACE_FETCH.emptyRetryAfter);
    expect(second.traceCalls).toBe(1);
    const tr = await trackRow();
    expect(tr?.source).toBe("adsb");
    const pts = JSON.parse(tr?.points ?? "[]") as number[][];
    // 5 trace points + our cruise sample (T0 + 20 min) inside the 27-min hole.
    expect(pts).toHaveLength(6);
    const times = pts.map((p) => (tr?.t0 ?? 0) + (p[0] as number));
    expect(times.filter((t) => t > T0 + 18 * M && t < T0 + 43 * M)).toHaveLength(1);
    expect((await flightRow()).rev).toBeGreaterThan(rev);
    const mem = JSON.parse(
      (await db().first<{ adsb_json: string }>("SELECT adsb_json FROM flight"))?.adsb_json ?? "{}",
    );
    expect(mem).toMatchObject({ traceTries: 2, traceStatus: "merged" });
    expect(mem.traceNextAt).toBeUndefined();
    // The trace is merged, so OpenSky goes now (same tick) and fills what is left.
    expect(opensky.calls).toHaveLength(1);
    // It found nothing new (empty), so its own retry comes 3 h after landing; the trace is not asked again.
    expect((await flightRow()).next_track_at).toBe(land + TRACK_FETCH.emptyRetryAfter);
    await run(land + 5 * H);
    expect(opensky.calls).toHaveLength(2);
    expect(trace.calls).toHaveLength(2);
  });

  it("a 429 waits for Retry-After; three failures end the trace and release OpenSky", async () => {
    await fly();
    const land = (await flightRow()).arr_rwy_act ?? 0;
    const at1 = land + TRACE_FETCH.after;
    trace.next = { ok: false, status: 429, ms: 1, error: "rate_limited", retryAfterSec: 2 * H };
    await run(at1);
    expect((await flightRow()).next_track_at).toBe(at1 + 2 * H);
    const note = await db().first<{ note: string; http_status: number }>(
      "SELECT note, http_status FROM poll_log WHERE kind = 'trace'",
    );
    expect(note).toEqual({ note: "rate_limited", http_status: 429 });

    const at2 = at1 + 2 * H;
    trace.next = { ok: false, status: 503, ms: 1, error: "server", retryAfterSec: null };
    await run(at2);
    const at3 = at2 + TRACE_FETCH.errorRetryAfter;
    expect((await flightRow()).next_track_at).toBe(at3);
    expect(opensky.calls).toHaveLength(0); // still waiting for the trace

    await run(at3);
    expect(trace.calls).toHaveLength(3);
    const mem = JSON.parse(
      (await db().first<{ adsb_json: string }>("SELECT adsb_json FROM flight"))?.adsb_json ?? "{}",
    );
    expect(mem).toMatchObject({ traceTries: 3, traceStatus: "failed:server" });
    // Out of tries: given up, so OpenSky runs (same tick).
    expect(opensky.calls).toHaveLength(1);
    await run(at3 + 3 * H);
    expect(trace.calls).toHaveLength(3);
  });

  it("sends the adsb.lol key to the trace fetch when the secret is set", async () => {
    await fly();
    const land = (await flightRow()).arr_rwy_act ?? 0;
    await run(land + TRACE_FETCH.after, { ...withSecrets, ADSBLOL_API_KEY: "key-1" });
    expect(trace.calls[0]?.apiKey).toBe("key-1");
  });

  it("the path goes with the flight row (cascade)", async () => {
    await fly();
    await db().run("DELETE FROM user_flight");
    await db().run("DELETE FROM flight");
    const n = await db().first<{ n: number }>("SELECT COUNT(*) AS n FROM flight_track");
    expect(n?.n).toBe(0);
  });

  it("a view without a recorded path has no track field", async () => {
    const sync = await client.json<SyncResponse>("/api/sync");
    const f = sync.body.flights[0] as FlightView;
    expect("track" in f).toBe(false);
  });
});
