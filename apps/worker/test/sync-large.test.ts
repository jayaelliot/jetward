import { env } from "cloudflare:workers";
import type { SyncResponse } from "@jetward/core";
import { beforeEach, describe, expect, it } from "vitest";
import { db, owner, resetDb } from "./helpers.ts";

/** Seeds `n` flights linked to the user, straight into D1 (the sync feed is what is under test). */
async function seed(userId: string, n: number) {
  const stmts = [];
  for (let i = 0; i < n; i++) {
    stmts.push(
      env.DB.prepare(
        `INSERT INTO flight (id, canonical_key, operating_carrier, flight_number, dep_date, origin_iata,
           dest_iata, origin_tz, dest_tz, created_at, updated_at)
         VALUES (?1, ?1, 'KL', ?2, '2026-11-05', 'AMS', 'LHR', 'Europe/Amsterdam', 'Europe/London', 1, 1)`,
      ).bind(`f${i}`, String(1000 + i)),
      env.DB.prepare(
        `INSERT INTO user_flight (id, user_id, flight_id, role, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'traveller', 1, 1)`,
      ).bind(`uf${i}`, userId, `f${i}`),
    );
  }
  await env.DB.batch(stmts);
}

describe("incremental /api/sync with many changed flights", () => {
  beforeEach(resetDb);

  async function setup(n: number) {
    const { client } = await owner();
    const me = (await client.json<{ id: string }>("/api/me")).body;
    await seed(me.id, n);
    const s0 = await client.json<SyncResponse>("/api/sync?cursor=0");
    expect(s0.body.full).toBe(true);
    expect(s0.body.flights).toHaveLength(n);
    return { client, me, cursor: s0.body.cursor };
  }

  it("answers with the full shape when 120 flights changed since the cursor", async () => {
    const { client, me, cursor } = await setup(120);
    await db().run("UPDATE user_flight SET notes = 'changed' WHERE user_id = ?", me.id);
    const s = await client.json<SyncResponse>(`/api/sync?cursor=${cursor}`);
    expect(s.status).toBe(200);
    expect(s.body.full).toBe(true);
    expect(s.body.removed).toEqual([]);
    expect(s.body.flights).toHaveLength(120);
    expect(new Set(s.body.flights.map((f) => f.id)).size).toBe(120);
    expect(s.body.cursor).toBeGreaterThan(cursor);
  });

  it("still answers a small change incrementally", async () => {
    const { client, me, cursor } = await setup(120);
    await db().run(
      "UPDATE user_flight SET notes = 'changed' WHERE user_id = ? AND flight_id IN ('f1','f2')",
      me.id,
    );
    const s = await client.json<SyncResponse>(`/api/sync?cursor=${cursor}`);
    expect(s.status).toBe(200);
    expect(s.body.full).toBe(false);
    expect(s.body.flights.map((f) => f.id).sort()).toEqual(["f1", "f2"]);
  });
});
