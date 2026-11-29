import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AdsbHealth, HEALTH, initialHealth, record } from "../src/adsb/health.ts";
import { setTestDeps } from "../src/deps.ts";
import { type Arg, Db } from "../src/lib/db.ts";
import { setState } from "../src/lib/state.ts";
import { tick } from "../src/poll/tick.ts";
import { FakeAdsb, FakeProvider, T0 } from "./fakes.ts";
import { db, owner, resetDb } from "./helpers.ts";

const M = 60;

interface Row {
  id: string;
  next_poll_at: number | null;
  next_adsb_at: number | null;
}

describe("the poller's wake-ups", () => {
  let provider: FakeProvider;
  let adsb: FakeAdsb;
  beforeEach(async () => {
    await resetDb();
    provider = new FakeProvider();
    adsb = new FakeAdsb();
    setTestDeps({ provider, adsb: adsb.fn });
  });
  afterEach(() => setTestDeps({}));

  const run = (now: number, p: FakeProvider | null = provider) =>
    tick(env, db(), { now, provider: p, adsb: adsb.fn });
  const flight = async () => (await db().first<Row>("SELECT * FROM flight")) as Row;

  async function addKl1521() {
    const { client } = await owner();
    const look = await client.json<{ candidates: { id: string }[] }>("/api/flights/lookup", {
      query: "KL1521",
      date: "2026-12-03",
    });
    await client.json("/api/flights", { flightId: look.body.candidates[0]?.id, role: "traveller" });
    return flight();
  }

  it("a due poll blocked by the kill switch is retried in 5 minutes, not every minute", async () => {
    await addKl1521();
    await setState(db(), "polling_paused", true, T0);
    const now = T0 - 20 * M;
    await run(now);
    expect(provider.calls).toHaveLength(1); // the add lookup only
    expect((await flight()).next_poll_at).toBe(now + 300);
  });

  it("without a provider key a due poll waits 5 minutes too", async () => {
    await addKl1521();
    const now = T0 - 20 * M;
    await run(now, null);
    expect((await flight()).next_poll_at).toBe(now + 300);
  });

  it("a flight that only lost out to the per-tick provider cap goes again next minute", async () => {
    const first = await addKl1521();
    // Three more copies of the flight, all due: one more than the tick's provider calls.
    const cols = (await db().all<{ name: string }>("PRAGMA table_info(flight)")).map((c) => c.name);
    const pick = cols.map((c) => (c === "id" ? "?1" : c === "canonical_key" ? "?2" : c));
    for (let i = 2; i <= 4; i++) {
      await db().run(
        `INSERT INTO flight (${cols.join(", ")}) SELECT ${pick.join(", ")} FROM flight WHERE id = ?3`,
        `copy-${i}`,
        `copy-${i}`,
        first.id,
      );
    }
    const now = T0 - 20 * M;
    const report = await run(now);
    expect(report.providerCalls).toBe(3);
    const waiting = await db().all<Row>(
      "SELECT id, next_poll_at FROM flight WHERE last_polled_at < ?",
      now,
    );
    // (Status polls and inbound lookups share the cap, so more than one copy may wait.)
    expect(waiting.length).toBeGreaterThan(0);
    for (const w of waiting) expect(w.next_poll_at).toBe(now + 60);
  });

  it("in the adsb.lol fallback a probe is scheduled and a success ends the fallback", async () => {
    await addKl1521();
    let h: AdsbHealth = initialHealth();
    for (let i = 0; i < 6; i++) h = record(h, "failed", T0 - 3 * 3600 + i * 400);
    expect(h.fallback).toBe(true);
    await setState(db(), "adsb", h, T0);

    // A status poll before departure computes the next ADS-B check under the fallback.
    await run(T0 - 20 * M);
    const at = (await flight()).next_adsb_at;
    expect(at).not.toBeNull();
    expect(at as number).toBeGreaterThanOrEqual((h.lastProbeAt ?? 0) + HEALTH.probeEvery);

    // The probe runs and, answered, ends the fallback.
    const before = adsb.calls;
    await run(at as number);
    expect(adsb.calls).toBe(before + 1);
    const health = await db().first<{ value: string }>(
      "SELECT value FROM app_state WHERE key = 'adsb'",
    );
    expect(JSON.parse(health?.value ?? "{}").fallback).toBe(false);
  });

  it("a flight under 90 min is not woken every minute before arrival", async () => {
    await addKl1521();
    // Airborne (ADS-B saw takeoff), half an hour before landing: no poll is due until A+5.
    await db().run("UPDATE flight SET dep_rwy_act = ?, status = 'departed'", T0 + 900);
    const now = T0 + 1800;
    await db().run("UPDATE flight SET next_poll_at = ?", now);
    await run(now);
    const f = await flight();
    expect(f.next_poll_at).toBe(T0 + 5100 + 5 * M);
  });

  it("a status poll with no changes still reaches the app as a new 'Last checked'", async () => {
    await addKl1521();
    const now = T0 - 20 * M;
    await db().run("UPDATE flight SET inbound_checked_at = ?", now); // no inbound lookup due
    const before = await db().first<{ rev: number; updated_at: number }>(
      "SELECT rev, updated_at FROM flight",
    );
    const seq = await db().first<{ n: number }>("SELECT COUNT(*) AS n FROM sync_change");
    await run(now);
    const after = await db().first<{ rev: number; updated_at: number; last_polled_at: number }>(
      "SELECT rev, updated_at, last_polled_at FROM flight",
    );
    expect(provider.calls).toHaveLength(2); // add + this poll
    expect(after?.last_polled_at).toBe(now);
    expect(after?.rev).toBe((before?.rev ?? 0) + 1);
    expect(after?.updated_at).toBe(before?.updated_at); // nothing changed, so no alert either
    const seqAfter = await db().first<{ n: number }>("SELECT COUNT(*) AS n FROM sync_change");
    expect(seqAfter?.n).toBe((seq?.n ?? 0) + 1);
  });

  it("a status poll doesn't read the flight row again after the upsert returned it", async () => {
    await addKl1521();
    const now = T0 - 20 * M;
    await db().run("UPDATE flight SET inbound_checked_at = ?", now); // no inbound lookup due
    class SpyDb extends Db {
      log: string[] = [];
      override first<T>(sql: string, ...args: Arg[]) {
        this.log.push(sql);
        return super.first<T>(sql, ...args);
      }
      override all<T>(sql: string, ...args: Arg[]) {
        this.log.push(sql);
        return super.all<T>(sql, ...args);
      }
    }
    const spy = new SpyDb(env.DB);
    const report = await tick(env, spy, { now, provider, adsb: adsb.fn });
    expect(report.providerCalls).toBe(1);
    expect(spy.log.filter((q) => q.startsWith("SELECT * FROM flight WHERE id = ?"))).toEqual([]);
  });
});
