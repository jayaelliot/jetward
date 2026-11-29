import { env } from "cloudflare:workers";
import { generateVapidKeys } from "@jetward/push";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setTestDeps } from "../src/deps.ts";
import type { Env } from "../src/env.ts";
import { type Arg, Db } from "../src/lib/db.ts";
import { SUBREQUEST_CEILING } from "../src/lib/meter.ts";
import { periodOf } from "../src/lib/util.ts";
import { TICK, tick } from "../src/poll/tick.ts";
import { FakeAdsb, FakeProvider, T0 } from "./fakes.ts";
import { db, owner, resetDb } from "./helpers.ts";

const M = 60;

/** Counts D1 calls on its own, to check the meter against. */
class CountingDb extends Db {
  d1Calls = 0;
  override first<T>(sql: string, ...args: Arg[]) {
    this.d1Calls++;
    return super.first<T>(sql, ...args);
  }
  override all<T>(sql: string, ...args: Arg[]) {
    this.d1Calls++;
    return super.all<T>(sql, ...args);
  }
  override run(sql: string, ...args: Arg[]) {
    this.d1Calls++;
    return super.run(sql, ...args);
  }
  override batch(stmts: D1PreparedStatement[]) {
    this.d1Calls++;
    return super.batch(stmts);
  }
}

describe("one subrequest budget per invocation (Workers Free: 50, D1 and fetch together)", () => {
  let testEnv: Env;
  let provider: FakeProvider;
  let adsb: FakeAdsb;
  let pushes: number;
  beforeEach(async () => {
    await resetDb();
    provider = new FakeProvider();
    adsb = new FakeAdsb();
    setTestDeps({ provider, adsb: adsb.fn });
    const vapid = await generateVapidKeys();
    testEnv = { ...env, VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey };
    pushes = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      pushes++; // only push services: the provider and adsb.lol are fakes
      return new Response(null, { status: 201 });
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    setTestDeps({});
  });

  /**
   * The busiest tick there is: TICK.maxFlights flights all due for a status poll, an inbound
   * lookup and an ADS-B check, each with a new gate to alert, every one followed by 4 users with
   * 3 devices each (12 pushes per flight).
   */
  async function busy(now: number) {
    const { client } = await owner();
    const look = await client.json<{ candidates: { id: string }[] }>("/api/flights/lookup", {
      query: "KL1521",
      date: "2026-12-03",
    });
    await client.json("/api/flights", { flightId: look.body.candidates[0]?.id, role: "traveller" });
    const first = (await db().first<{ id: string }>("SELECT id FROM flight")) as { id: string };
    const cols = (await db().all<{ name: string }>("PRAGMA table_info(flight)")).map((c) => c.name);
    const pick = cols.map((c) => (c === "id" ? "?1" : c === "canonical_key" ? "?2" : c));
    for (let i = 2; i <= TICK.maxFlights; i++) {
      await db().run(
        `INSERT INTO flight (${cols.join(", ")}) SELECT ${pick.join(", ")} FROM flight WHERE id = ?3`,
        `copy-${i}`,
        `copy-${i}`,
        first.id,
      );
    }
    const ownerId = (await db().first<{ id: string }>("SELECT id FROM user"))?.id ?? "";
    const users = [ownerId, "m2", "m3", "m4"];
    for (const u of users.slice(1)) {
      await db().run(
        "INSERT INTO user (id, first_name, role, created_at) VALUES (?, ?, 'member', 1)",
        u,
        u,
      );
    }
    const keys = await generateVapidKeys(); // any P-256 public key works as a subscription key
    for (const u of users) {
      for (let k = 1; k <= 3; k++) {
        await db().run(
          "INSERT INTO device (id, user_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, 'AAAAAAAAAAAAAAAAAAAAAA', ?)",
          `${u}-d${k}`,
          u,
          `https://push.example/${u}/${k}`,
          keys.publicKey,
          k,
        );
      }
    }
    const flights = (await db().all<{ id: string }>("SELECT id FROM flight")).map((f) => f.id);
    for (const f of flights) {
      for (const u of users) {
        await db().run(
          `INSERT OR IGNORE INTO user_flight (id, user_id, flight_id, role, created_at, updated_at)
           VALUES (?, ?, ?, 'follower', 2, 2)`,
          `${u}-${f}`,
          u,
          f,
        );
      }
    }
    // A gate the users haven't been told about yet, and everything due now.
    await db().run("UPDATE flight SET dep_gate = 'D7', next_poll_at = ?1, next_adsb_at = ?1", now);
    provider.calls = [];
    provider.requests = 0;
    return { flights, users };
  }

  /** One tick on a fresh invocation; returns its subrequests as counted outside the meter. */
  async function counted(now: number) {
    const d = new CountingDb(env.DB);
    const before = { provider: provider.requests, adsb: adsb.calls, pushes };
    const report = await tick(testEnv, d, { now, provider, adsb: adsb.fn });
    const total =
      d.d1Calls +
      (provider.requests - before.provider) +
      (adsb.calls - before.adsb) +
      (pushes - before.pushes);
    return { report, total, metered: d.meter.used };
  }

  it("a busy tick stays under the ceiling and the work it can't fit goes out on later ticks", async () => {
    const now = T0 - 20 * M;
    const { flights, users } = await busy(now);

    const first = await counted(now);
    expect(first.total).toBeLessThanOrEqual(SUBREQUEST_CEILING);
    expect(first.metered).toBe(first.total); // the meter sees every D1 call and fetch
    expect(first.report.subrequests).toBe(first.total);
    // The ceiling really was reached: some flights or their alerts waited.
    expect(first.report.deferredFlights + first.report.deferredAlerts).toBeGreaterThan(0);
    expect(first.report.providerCalls).toBeGreaterThan(0);
    expect(first.report.adsbCalls).toBeGreaterThan(0);

    // Later ticks pick up what waited, each under the ceiling too.
    for (let t = 1; t <= 10; t++) {
      const r = await counted(now + t * M);
      expect(r.total).toBeLessThanOrEqual(SUBREQUEST_CEILING);
      expect(r.metered).toBe(r.total);
    }

    // Every user got every flight's gate alert exactly once, pushed (deferred, never dropped).
    const alerts = await db().all<{ flight_id: string; user_id: string; push_status: string }>(
      "SELECT flight_id, user_id, push_status FROM flight_event WHERE user_id IS NOT NULL AND flight_id <> 'admin'",
    );
    expect(alerts).toHaveLength(flights.length * users.length);
    expect(new Set(alerts.map((a) => `${a.flight_id}/${a.user_id}`)).size).toBe(alerts.length);
    expect(alerts.every((a) => a.push_status === "sent")).toBe(true);
    expect(pushes).toBe(flights.length * users.length * 3);
    // And each flight's shared change log row, once.
    const logs = await db().all<{ flight_id: string }>(
      "SELECT flight_id FROM flight_event WHERE user_id IS NULL",
    );
    expect(logs.map((l) => l.flight_id).sort()).toEqual([...flights].sort());

    // A poller call is charged to the flight's first user inside the batch (no extra query):
    // the per-user rows add up to the account total.
    const usage = await db().all<{ user_id: string; units: number }>(
      "SELECT user_id, units FROM usage_counter WHERE period = ?",
      periodOf(now),
    );
    const total = usage.find((u) => u.user_id === "*")?.units ?? 0;
    const perUser = usage.filter((u) => u.user_id !== "*").reduce((a, u) => a + u.units, 0);
    expect(total).toBeGreaterThan(0);
    expect(perUser).toBe(total);
  });

  it("an idle tick is one subrequest", async () => {
    const r = await counted(T0);
    expect(r.total).toBe(1);
    expect(r.metered).toBe(1);
  });
});
