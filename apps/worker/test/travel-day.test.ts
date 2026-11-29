import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setTestDeps } from "../src/deps.ts";
import { tick } from "../src/poll/tick.ts";
import { ac, FakeAdsb, FakeProvider, T0 } from "./fakes.ts";
import { db, owner, resetDb } from "./helpers.ts";

const M = 60;

async function alertsOf(userId: string) {
  return (
    await db().all<{ kind: string; summary: string; push_status: string }>(
      "SELECT kind, summary, push_status FROM flight_event WHERE user_id = ? ORDER BY id",
      userId,
    )
  ).map((r) => r.summary);
}

describe("a travel day through the poller", () => {
  let provider: FakeProvider;
  let adsb: FakeAdsb;
  beforeEach(async () => {
    await resetDb();
    provider = new FakeProvider();
    adsb = new FakeAdsb();
    setTestDeps({ provider, adsb: adsb.fn });
  });
  afterEach(() => setTestDeps({}));

  const run = (now: number) => tick(env, db(), { now, provider, adsb: adsb.fn });

  it("adds a flight, polls on schedule, alerts delay, gate, took off, landed and belt", async () => {
    const { client } = await owner();
    const me = (await client.json<{ id: string }>("/api/me")).body;

    // Add by number + date: one lookup.
    const look = await client.json<{ candidates: { id: string; warnings: string[] }[] }>(
      "/api/flights/lookup",
      { query: "kl 1521", date: "2026-12-03" },
    );
    expect(look.status).toBe(200);
    expect(provider.calls).toEqual(["lookup KL1521 2026-12-03"]);
    const id = look.body.candidates[0]?.id ?? "";
    const added = await client.json<{ flight: { label: string; role: string } }>("/api/flights", {
      flightId: id,
      role: "traveller",
    });
    expect(added.body.flight).toMatchObject({ label: "KL 1521", role: "traveller" });
    // A second lookup within 6 h reuses the row: no units.
    await client.json("/api/flights/lookup", { query: "KL1521", date: "2026-12-03" });
    expect(provider.calls).toHaveLength(1);

    // Nothing due long before T-24h... (the add lookup counts as the poll).
    const f0 = await db().first<{ next_poll_at: number }>("SELECT next_poll_at FROM flight");
    expect(f0?.next_poll_at).toBe(T0 - 24 * 3600);

    // T-3h: 25 min delay.
    provider.state.times.gateDep.estimated = T0 + 25 * M;
    provider.state.times.gateArr.estimated = T0 + 5100 + 25 * M;
    provider.state.times.rwyDep.estimated = T0 + 40 * M;
    provider.state.times.rwyArr.estimated = T0 + 4500 + 25 * M;
    await run(T0 - 3 * 3600);
    // T-60 (of the new time): gate published.
    provider.state.depTerminal = "2";
    provider.state.depGate = "D7";
    await run(T0 + 25 * M - 60 * M);

    // Takeoff seen by ADS-B near the origin.
    adsb.see(
      ac({
        lat: 52.25,
        lon: 4.6,
        onGround: false,
        altFt: 3000,
        gsKt: 200,
        trackDeg: 240,
        rateFpm: 1800,
      }),
    );
    await run(T0 + 40 * M + 60);
    // Landing: on the ground at LHR.
    adsb.see(ac({ lat: 51.47, lon: -0.46, onGround: true, gsKt: 20 }));
    await run(T0 + 4500 + 25 * M + 60);
    // Arrival poll: belt.
    provider.state.status = "arrived";
    provider.state.arrBelt = "7";
    provider.state.times.gateArr.actual = T0 + 5100 + 22 * M;
    await run(T0 + 5100 + 25 * M + 5 * M);

    const log = await alertsOf(me.id);
    // Takeoff is back-dated by the distance flown since (12.6 km at 200 kt ≈ 2 min).
    expect(log).toEqual([
      "Delayed, departs 14:45 AMS (+25 min)",
      "Terminal 2, gate D7 AMS",
      "Took off 14:58 AMS",
      // First landing in GB for an AMS-based traveller: a stamp. The suffix
      // needs the airport bundle from the built assets (apps/web/dist), absent on a fresh clone.
      expect.stringMatching(/^Landed 15:00 LHR( · New stamp: United Kingdom)?$/),
      "Baggage belt 7 LHR",
    ]);
    const flight = await db().first<{
      dep_rwy_act: number;
      next_poll_at: number | null;
      next_adsb_at: number | null;
    }>("SELECT dep_rwy_act, next_poll_at, next_adsb_at FROM flight");
    expect(flight?.dep_rwy_act).toBeGreaterThan(T0 + 30 * M);
    expect(flight?.next_adsb_at).toBeNull();
  });

  it("an idle tick does one query and nothing else", async () => {
    const report = await run(T0);
    expect(report).toEqual({
      due: 0,
      providerCalls: 0,
      adsbCalls: 0,
      trackCalls: 0,
      traceCalls: 0,
      alerts: 0,
      deferredFlights: 0,
      deferredAlerts: 0,
      subrequests: 1, // an idle tick is one D1 batch
    });
    expect(provider.calls).toHaveLength(0);
  });

  it("check now: once per 15 min, only within 6 h of departure", async () => {
    const { client } = await owner();
    const look = await client.json<{ candidates: { id: string }[] }>("/api/flights/lookup", {
      query: "KL1521",
      date: "2026-12-03",
    });
    const id = look.body.candidates[0]?.id ?? "";
    await client.json("/api/flights", { flightId: id, role: "follower" });
    // The fake clock isn't the Worker clock: move the flight to "now" for this test.
    const now = Math.floor(Date.now() / 1000);
    await db().run(
      "UPDATE flight SET dep_gate_sched = ?, arr_gate_sched = ?, last_polled_at = ? WHERE id = ?",
      now + 3600,
      now + 7200,
      now - 3600,
      id,
    );
    provider.state.times = {
      gateDep: { scheduled: now + 3600 },
      gateArr: { scheduled: now + 7200 },
      rwyDep: {},
      rwyArr: {},
    };
    const first = await client.json(`/api/flights/${id}/check-now`, {});
    expect(first.status).toBe(200);
    const again = await client.json(`/api/flights/${id}/check-now`, {});
    expect(again.status).toBe(429);
  });

  it("the alert log survives removing the flight, and sync reports the removal", async () => {
    const { client } = await owner();
    const look = await client.json<{ candidates: { id: string }[] }>("/api/flights/lookup", {
      query: "KL1521",
      date: "2026-12-03",
    });
    const id = look.body.candidates[0]?.id ?? "";
    await client.json("/api/flights", { flightId: id, role: "traveller" });
    const s1 = await client.json<{ cursor: number; full: boolean; flights: unknown[] }>(
      "/api/sync?cursor=0",
    );
    expect(s1.body.full).toBe(true);
    expect(s1.body.flights).toHaveLength(1);
    await client.call(`/api/flights/${id}`, undefined, "DELETE");
    const s2 = await client.json<{ removed: string[]; flights: unknown[] }>(
      `/api/sync?cursor=${s1.body.cursor}`,
    );
    expect(s2.body.removed).toEqual([id]);
    expect(s2.body.flights).toHaveLength(0);
  });
});
