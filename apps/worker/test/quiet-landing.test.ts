import { env } from "cloudflare:workers";
import type { FlightState, SyncResponse } from "@jetward/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setTestDeps } from "../src/deps.ts";
import type { AdsbMemory } from "../src/flights/service.ts";
import { QUIET, quietLanding, quietLandingEstimate } from "../src/poll/quiet-landing.ts";
import { TRACE_FETCH } from "../src/poll/schedule.ts";
import { tick } from "../src/poll/tick.ts";
import { FakeAdsb, FakeProvider, FakeTrace, klState, T0 } from "./fakes.ts";
import { buildSyntheticTrace, SYNTH } from "./fixtures/synthetic-trace.ts";
import { type Client, db, owner, resetDb } from "./helpers.ts";

const M = 60;
const H = 3600;
const { lastFix: LAST } = buildSyntheticTrace().meta;

/** The synthetic flight XX 100 (see fixtures/synthetic-trace.ts): the state the app was left with. */
const DPS = SYNTH.dest;
const TAKEOFF = SYNTH.takeoff; // 09:10:00Z
const xx100State = (over: Partial<FlightState> = {}): FlightState =>
  klState({
    status: "departed",
    times: {
      gateDep: { scheduled: SYNTH.schedDep, actual: SYNTH.schedDep + 1500 }, // sched 08:40Z, off-block 09:05Z
      rwyDep: { scheduled: SYNTH.schedDep + 1200, actual: TAKEOFF },
      rwyArr: { scheduled: SYNTH.schedDep + SYNTH.blockSec - 300 },
      gateArr: { scheduled: SYNTH.schedDep + SYNTH.blockSec }, // 12:05Z
    },
    ...over,
  });
const lastFix = {
  lat: LAST.lat,
  lon: LAST.lon,
  at: LAST.at, // 11:19:30Z, 300 km short of Bali
  gsKt: LAST.gsKt,
  trackDeg: LAST.trackDeg,
  altFt: LAST.altFt,
  onGround: false,
};
const mem = (over: Partial<AdsbMemory> = {}): AdsbMemory => ({
  takeoffAt: TAKEOFF,
  lastFix,
  ...over,
});
const base = (over: Partial<Parameters<typeof quietLanding>[0]> = {}) => ({
  state: xx100State(),
  memory: mem(),
  dest: DPS,
  now: SYNTH.schedDep + SYNTH.blockSec - 10 * M,
  adsbOver: true,
  statusDone: true,
  ...over,
});

describe("the estimated landing of a quiet flight, the synthetic XX 100", () => {
  it("comes out about 11:49Z from the last fix, not the schedule (12:05Z)", () => {
    const at = quietLandingEstimate(xx100State(), mem(), DPS) ?? 0;
    expect(Math.abs(at - (LAST.at + 29 * M))).toBeLessThan(10 * M); // about 11:49Z, +-10 min
  });

  it("is written once the ADS-B window and the last status poll are over, not before", () => {
    const est = quietLandingEstimate(xx100State(), mem(), DPS) ?? 0;
    expect(quietLanding(base({ adsbOver: false }))).toEqual({ kind: "none" });
    expect(quietLanding(base({ statusDone: false }))).toEqual({ kind: "none" });
    expect(quietLanding(base())).toEqual({ kind: "write", at: est });
  });

  it("waits while the estimate is still ahead (the flight is not quiet yet)", () => {
    const est = quietLandingEstimate(xx100State(), mem(), DPS) ?? 0;
    expect(quietLanding(base({ now: est - 60 }))).toEqual({ kind: "wait", at: est });
    expect(quietLanding(base({ now: est }))).toEqual({ kind: "write", at: est });
  });

  it("leaves a flight alone that has a landing, is over, or has not taken off", () => {
    const s = xx100State();
    const withRwy = { ...s, times: { ...s.times, rwyArr: { ...s.times.rwyArr, actual: 1 } } };
    const withGate = { ...s, times: { ...s.times, gateArr: { ...s.times.gateArr, actual: 1 } } };
    const noTakeoff = { ...s, times: { ...s.times, rwyDep: { scheduled: SYNTH.schedDep + 1200 } } };
    for (const state of [withRwy, withGate, noTakeoff]) {
      expect(quietLanding(base({ state }))).toEqual({ kind: "none" });
    }
    for (const status of ["landed", "arrived", "diverted", "cancelled"] as const) {
      expect(quietLanding(base({ state: { ...s, status } }))).toEqual({ kind: "none" });
    }
    expect(quietLanding(base({ memory: mem({ landedAt: 5 }) }))).toEqual({ kind: "none" });
  });

  it("ignores a fix that is on the ground, slow or pointing away; then the provider's time", () => {
    const sched = xx100State().times.rwyArr.scheduled ?? 0;
    for (const f of [
      { ...lastFix, onGround: true },
      { ...lastFix, gsKt: 90 },
      { ...lastFix, trackDeg: 20 }, // heading north-east, away from Bali
      { ...lastFix, trackDeg: null },
    ]) {
      expect(quietLandingEstimate(xx100State(), mem({ lastFix: f }), DPS)).toBe(sched);
    }
    expect(quietLandingEstimate(xx100State(), { takeoffAt: TAKEOFF }, DPS)).toBe(sched);
  });

  it("with no arrival time of any kind there is nothing to estimate from", () => {
    const s = xx100State();
    const none = { ...s, times: { ...s.times, rwyArr: {}, gateArr: {} } };
    expect(quietLandingEstimate(none, { takeoffAt: TAKEOFF }, DPS)).toBeNull();
    expect(quietLanding(base({ state: none, memory: { takeoffAt: TAKEOFF } }))).toEqual({
      kind: "none",
    });
  });

  it("never earlier than takeoff + 20 min", () => {
    const early: AdsbMemory = {
      takeoffAt: TAKEOFF,
      lastFix: { ...lastFix, at: TAKEOFF + 60, lat: -8.7, lon: 115.1 },
    };
    expect(quietLandingEstimate(xx100State(), early, DPS)).toBe(TAKEOFF + QUIET.minAfterTakeoff);
  });
});

describe("a quiet flight through the poller", () => {
  let provider: FakeProvider;
  let adsb: FakeAdsb;
  let trace: FakeTrace;
  let client: Client;

  beforeEach(async () => {
    await resetDb();
    provider = new FakeProvider();
    provider.state = klState({
      times: {
        gateDep: { scheduled: T0 },
        rwyDep: { scheduled: T0 + 900 },
        rwyArr: { scheduled: T0 + 4 * H },
        gateArr: { scheduled: T0 + 4 * H + 600 },
      },
    });
    adsb = new FakeAdsb();
    trace = new FakeTrace();
    setTestDeps({ provider, adsb: adsb.fn, trace: trace.fn });
    ({ client } = await owner());
    const look = await client.json<{ candidates: { id: string }[] }>("/api/flights/lookup", {
      query: "KL1521",
      date: "2026-12-03",
    });
    await client.json("/api/flights", { flightId: look.body.candidates[0]?.id, role: "traveller" });
  });
  afterEach(() => setTestDeps({}));

  const run = (now: number) => tick(env, db(), { now, provider, adsb: adsb.fn, trace: trace.fn });

  // KL 1521 AMS–LHR, 4 h schedule; the plane was last heard 25 min after takeoff, over the
  // North Sea at cruise, heading for London, then nothing (out of receiver range).
  const FIX_AT = T0 + 40 * M;
  const FIX = {
    lat: 52.0,
    lon: 2.0,
    at: FIX_AT,
    gsKt: 450,
    trackDeg: 250,
    altFt: 30000,
    onGround: false,
  };
  /** Everything over: ADS-B window closed, every status stage polled; the flight is just woken. */
  async function quiet(now: number, extra: Record<string, unknown> = {}) {
    await db().run(
      `UPDATE flight SET status = 'departed', dep_gate_act = ?, dep_rwy_act = ?, icao24 = '484506',
         adsb_json = ?, last_polled_at = ?, inbound_checked_at = ?, next_poll_at = ?,
         next_adsb_at = NULL, next_track_at = NULL`,
      T0,
      T0 + 900,
      JSON.stringify({ takeoffAt: T0 + 900, lastFix: FIX, lastCheckAt: FIX_AT, ...extra }),
      now - 60,
      now,
      now,
    );
  }
  const row = () =>
    db().first<{
      status: string;
      arr_rwy_act: number | null;
      adsb_json: string;
      rev: number;
      next_track_at: number | null;
      next_poll_at: number | null;
    }>("SELECT * FROM flight");
  const events = async () =>
    (
      await db().all<{ summary: string }>(
        "SELECT summary FROM flight_event WHERE user_id IS NOT NULL ORDER BY id",
      )
    ).map((e) => e.summary);

  it("gets a landing from its last fix, 'landed about', and starts the trace fetch", async () => {
    const now = T0 + 8 * H;
    await quiet(now);
    const before = await row();
    await run(now);
    const r = await row();
    const est = r?.arr_rwy_act ?? 0;
    // 52.0,2.0 is ~160 km from LHR at 450 kt: the landing comes 15–20 min after that fix.
    expect(est).toBeGreaterThan(FIX_AT + 10 * M);
    expect(est).toBeLessThan(FIX_AT + 30 * M);
    expect(r?.status).toBe("landed");
    expect(JSON.parse(r?.adsb_json ?? "{}")).toMatchObject({
      landedAt: est,
      landedEstimated: true,
    });
    expect(r?.rev).toBeGreaterThan(before?.rev ?? 0);
    // The estimate is 7 h old: no push (older than 3 h), but the flight counts as landed.
    expect((await events()).some((e) => e.includes("anded"))).toBe(false);
    // The trace fetch follows, 20 min after the estimated landing.
    expect(r?.next_track_at).toBe(Math.max(est + TRACE_FETCH.after, now + 60));

    const sync = await client.json<SyncResponse>("/api/sync");
    expect(sync.body.flights[0]?.landingEstimated).toBe(true);
    expect(sync.body.flights[0]?.state.times.rwyArr.actual).toBe(est);
  });

  it("sends 'landed about HH:MM' when the estimate is fresh", async () => {
    const now = T0 + 70 * M;
    await quiet(now);
    // Make "now" the moment the estimate comes due, with the window and polls already over.
    await db().run(
      "UPDATE flight SET dep_rwy_act = ?, adsb_json = ?",
      T0 + 900,
      JSON.stringify({
        takeoffAt: T0 + 900,
        lastFix: { ...FIX, at: T0 + 20 * M },
        lastCheckAt: T0 + 20 * M,
      }),
    );
    // The schedule says landing at T0 + 4 h: move it so the window is over at `now`.
    await db().run(
      "UPDATE flight SET arr_rwy_sched = ?, arr_gate_sched = ?, arr_rwy_est = NULL, arr_gate_est = NULL",
      T0 + 40 * M,
      T0 + 45 * M,
    );
    const late = T0 + 40 * M + 40 * M + 30 * M; // schedule + ADS-B window + status slack
    await db().run("UPDATE flight SET last_polled_at = ?, next_poll_at = ?", late - 60, late);
    await run(late);
    const r = await row();
    expect(r?.status).toBe("landed");
    expect(JSON.parse(r?.adsb_json ?? "{}").landedEstimated).toBe(true);
    const lines = await events();
    expect(lines.some((e) => /anded about \d\d:\d\d LHR/.test(e))).toBe(true);
  });

  it("waits for an estimate that lies ahead, wakes for it, then writes it", async () => {
    // The schedule (landing T0 + 20 min) put the ADS-B window and the status polls behind us at
    // T0 + 68 min; the last fix is 18 min old, so the estimate (fix + ~29 min) is still ahead.
    await db().run(
      "UPDATE flight SET arr_rwy_sched = ?, arr_gate_sched = ?",
      T0 + 20 * M,
      T0 + 25 * M,
    );
    const now = T0 + 68 * M;
    await quiet(now, { lastFix: { ...FIX, at: T0 + 50 * M } });
    const before = await row();
    await run(now);
    let r = await row();
    expect(r?.status).toBe("departed");
    expect(r?.arr_rwy_act).toBeNull();
    expect(r?.rev).toBe(before?.rev);
    const wake = r?.next_poll_at ?? 0;
    expect(wake).toBeGreaterThan(now);
    expect(wake).toBeLessThan(now + 30 * M);
    expect((await run(wake - 1)).due).toBe(0); // not before it is due

    await run(wake);
    r = await row();
    expect(r?.status).toBe("landed");
    expect(r?.arr_rwy_act).toBe(wake);
    expect((await events()).some((e) => /anded about \d\d:\d\d LHR/.test(e))).toBe(true);
  });

  it("a trace that reaches the destination replaces the estimate and clears the flag", async () => {
    const now = T0 + 8 * H;
    await quiet(now);
    await run(now);
    const est = (await row())?.arr_rwy_act ?? 0;
    const hex = "484506";
    // The file: the real flight, touching down at LHR 20 min after the estimate.
    const touchdown = est + 20 * M;
    trace.next = {
      ok: true,
      status: 200,
      ms: 1,
      body: {
        icao: hex,
        timestamp: T0,
        trace: [
          [900 + 60, 52.3, 4.7, 3000, 200, 260, 0, 0, null, "adsb_icao"],
          [FIX_AT - T0, 52.0, 2.0, 30000, 450, 250, 0, 0, null, "adsb_icao"],
          [touchdown - T0 - 300, 51.5, -0.3, 1500, 150, 270, 0, 0, null, "adsb_icao"],
          [touchdown - T0, 51.47, -0.45, "ground", 100, 270, 0, 0, null, "adsb_icao"],
        ],
      },
    };
    const traceAt = (await row())?.next_track_at ?? 0;
    const before = await row();
    await run(traceAt);
    expect(trace.calls).toHaveLength(1);
    const r = await row();
    expect(r?.arr_rwy_act).toBe(touchdown);
    const m = JSON.parse(r?.adsb_json ?? "{}");
    expect(m.landedAt).toBe(touchdown);
    expect(m.landedEstimated).toBeUndefined();
    expect(m.traceStatus).toBe("merged");
    expect(r?.rev).toBeGreaterThan(before?.rev ?? 0);
    const track = await db().first<{ points: string; source: string }>(
      "SELECT points, source FROM flight_track",
    );
    expect(track?.source).toBe("adsb");
    expect(JSON.parse(track?.points ?? "[]").length).toBe(4);
    const sync = await client.json<SyncResponse>("/api/sync");
    expect(sync.body.flights[0]?.landingEstimated).toBeUndefined();
    // The trace is done, so nothing more is scheduled.
    expect(r?.next_track_at).toBeNull();
    const log = await db().first<{ note: string; http_status: number }>(
      "SELECT note, http_status FROM poll_log WHERE kind = 'trace'",
    );
    expect(log).toEqual({ note: "trace 4 points, 4 kept", http_status: 200 });
  });

  it("a provider runway actual replaces the estimate too", async () => {
    const now = T0 + 8 * H;
    await quiet(now);
    await run(now);
    const est = (await row())?.arr_rwy_act ?? 0;
    const real = est + 7 * M;
    provider.state = klState({
      status: "landed",
      times: {
        gateDep: { scheduled: T0, actual: T0 },
        rwyDep: { scheduled: T0 + 900, actual: T0 + 900 },
        rwyArr: { scheduled: T0 + 4 * H, actual: real },
        gateArr: { scheduled: T0 + 4 * H + 600 },
      },
    });
    await db().run("UPDATE flight SET next_poll_at = ?, last_polled_at = 0", now + 60);
    await run(now + 60);
    const r = await row();
    expect(r?.arr_rwy_act).toBe(real);
    expect(JSON.parse(r?.adsb_json ?? "{}").landedEstimated).toBeUndefined();
    expect(JSON.parse(r?.adsb_json ?? "{}").landedAt).toBeUndefined();
  });

  it("a gate actual alone does not make the landing real", async () => {
    const now = T0 + 8 * H;
    await quiet(now);
    await run(now);
    const est = (await row())?.arr_rwy_act ?? 0;
    provider.state = klState({
      status: "arrived",
      times: {
        gateDep: { scheduled: T0, actual: T0 },
        rwyDep: { scheduled: T0 + 900, actual: T0 + 900 },
        rwyArr: { scheduled: T0 + 4 * H },
        gateArr: { scheduled: T0 + 4 * H + 600, actual: est + 10 * M },
      },
    });
    await db().run("UPDATE flight SET next_poll_at = ?, last_polled_at = 0", now + 60);
    await run(now + 60);
    const r = await row();
    expect(r?.arr_rwy_act).toBe(est);
    expect(JSON.parse(r?.adsb_json ?? "{}").landedEstimated).toBe(true);
  });
});
