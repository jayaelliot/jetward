import {
  createExecutionContext,
  createScheduledController,
  waitOnExecutionContext,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setTestDeps } from "../src/deps.ts";
import worker from "../src/index.ts";
import { FakeAdsb, FakeProvider } from "./fakes.ts";
import { db, owner, resetDb } from "./helpers.ts";

/** Runs the cron handler as the runtime would, waiting for any waitUntil work. */
async function cron(at: string) {
  const ctx = createExecutionContext();
  const controller = createScheduledController({
    scheduledTime: Date.parse(at),
    cron: "* * * * *",
  });
  await worker.scheduled(controller, env, ctx);
  await waitOnExecutionContext(ctx);
}

describe("the daily job's cron minute", () => {
  let provider: FakeProvider;
  beforeEach(async () => {
    await resetDb();
    provider = new FakeProvider();
    setTestDeps({ provider, adsb: new FakeAdsb().fn });
    const { client } = await owner();
    const look = await client.json<{ candidates: { id: string }[] }>("/api/flights/lookup", {
      query: "KL1521",
      date: "2026-12-03",
    });
    await client.json("/api/flights", { flightId: look.body.candidates[0]?.id, role: "traveller" });
    // Due on the day (T-24h stage past) and an expired challenge for the purge to delete.
    await db().run("UPDATE flight SET next_poll_at = 0");
    await db().run(
      "INSERT INTO auth_challenge (id, challenge, purpose, expires_at) VALUES ('old', 'x', 'login', 1)",
    );
    provider.calls = [];
  });
  afterEach(() => setTestDeps({}));

  it("at 03:17 UTC the purge runs alone: no tick shares its 50-query budget", async () => {
    await cron("2026-12-03T03:17:00Z");
    expect(provider.calls).toEqual([]);
    const left = await db().first<{ n: number }>("SELECT COUNT(*) AS n FROM auth_challenge");
    expect(left?.n).toBe(0);
  });

  it("any other minute ticks and doesn't purge", async () => {
    await cron("2026-12-03T03:18:00Z");
    expect(provider.calls.length).toBeGreaterThan(0);
    const left = await db().first<{ n: number }>("SELECT COUNT(*) AS n FROM auth_challenge");
    expect(left?.n).toBe(1);
  });
});
