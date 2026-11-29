import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { PURGE_BATCH, runDaily } from "../src/jobs/daily.ts";
import { db, resetDb } from "./helpers.ts";

const DAY = 86400;
// Triggers stamp rows with the real clock, so the tests run "now" for real.
const NOW = Math.floor(Date.now() / 1000);
const d1 = () => env.DB;
const count = async (table: string, where = "1=1") =>
  (await d1().prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).first<{ n: number }>())
    ?.n;

async function flight(id: string, createdAt: number, extra = "") {
  await d1()
    .prepare(
      `INSERT INTO flight (id, canonical_key, operating_carrier, flight_number, dep_date, origin_iata,
         dest_iata, origin_tz, dest_tz, created_at, updated_at)
       VALUES (?1, ?1, 'KL', '1', '2026-11-05', 'AMS', 'LHR', 'Europe/Amsterdam', 'Europe/London', ?2, ?2)`,
    )
    .bind(id, createdAt)
    .run();
  if (extra) await d1().prepare(extra).run();
}

describe("runDaily", () => {
  beforeEach(async () => {
    await resetDb();
    await d1().batch([
      d1().prepare("INSERT INTO user (id, first_name, created_at) VALUES ('u1','Ada',1)"),
    ]);
  });

  it("deletes raw provider responses after 7 days", async () => {
    await d1().batch([
      d1().prepare(
        `INSERT INTO provider_raw (provider, endpoint, fetched_at) VALUES
         ('aerodatabox','/old',${NOW - 7 * DAY - 1}), ('aerodatabox','/new',${NOW - 6 * DAY})`,
      ),
    ]);
    const counts = await runDaily(db(), NOW);
    expect(counts.providerRaw).toBe(1);
    expect(await count("provider_raw", "endpoint = '/new'")).toBe(1);
    expect(await count("provider_raw")).toBe(1);
  });

  it("purges shared flights 7 days after the last follower left, never ones with followers or manual flights", async () => {
    await flight("old-orphan", NOW - 30 * DAY); // never followed, created long ago
    await flight("recent-orphan", NOW - 2 * DAY);
    await flight(
      "left-long-ago",
      NOW - 30 * DAY,
      `UPDATE flight SET last_follower_left_at = ${NOW - 8 * DAY} WHERE id = 'left-long-ago'`,
    );
    await flight(
      "left-just-now",
      NOW - 30 * DAY,
      `UPDATE flight SET last_follower_left_at = ${NOW - DAY} WHERE id = 'left-just-now'`,
    );
    await flight("followed", NOW - 30 * DAY);
    await d1()
      .prepare(
        "INSERT INTO user_flight (id, user_id, flight_id, role, created_at, updated_at) VALUES ('l1','u1','followed','traveller',1,1)",
      )
      .run();
    await flight("manual:m1", NOW - 30 * DAY);
    await d1()
      .prepare(
        "UPDATE flight SET manual_owner_id = 'u1', canonical_key = 'manual:m1' WHERE id = 'manual:m1'",
      )
      .run();
    // The manual flight is owned through manual_owner_id (no user_flight row needed for this test).

    const counts = await runDaily(db(), NOW);
    expect(counts.flights).toBe(2);
    const left = await d1().prepare("SELECT id FROM flight ORDER BY id").all<{ id: string }>();
    expect(left.results.map((r) => r.id)).toEqual([
      "followed",
      "left-just-now",
      "manual:m1",
      "recent-orphan",
    ]);
  });

  it("keeps a deleted flight's alert log for 90 more days, then removes it", async () => {
    await flight("f1", NOW - 30 * DAY);
    await d1()
      .prepare(
        "INSERT INTO flight_event (flight_id, flight_label, user_id, kind, summary, created_at) VALUES ('f1','KL 1','u1','landed','Landed',?)",
      )
      .bind(NOW - 30 * DAY)
      .run();
    // The daily run deletes the flight; the trigger orphans the event with the real clock.
    expect((await runDaily(db(), NOW)).flights).toBe(1);
    const ev = await d1()
      .prepare("SELECT orphaned_at FROM flight_event")
      .first<{ orphaned_at: number }>();
    expect(ev?.orphaned_at).toBeGreaterThan(0);
    expect((await runDaily(db(), NOW)).flightEvents).toBe(0); // only just orphaned
    // Pretend the flight was deleted 91 days before NOW.
    await d1()
      .prepare(`UPDATE flight_event SET orphaned_at = ${NOW - 91 * DAY}`)
      .run();
    expect((await runDaily(db(), NOW)).flightEvents).toBe(1);
    expect(await count("flight_event")).toBe(0);
  });

  it("keeps alert-log rows of live flights, and ages out owner notices after 90 days", async () => {
    await flight("f1", NOW - 200 * DAY);
    await d1()
      .prepare(
        "INSERT INTO user_flight (id, user_id, flight_id, role, created_at, updated_at) VALUES ('l1','u1','f1','traveller',1,1)",
      )
      .run();
    await d1().batch([
      d1().prepare(
        `INSERT INTO flight_event (flight_id, user_id, kind, summary, created_at) VALUES
         ('f1','u1','delay','Old but alive',${NOW - 200 * DAY}),
         ('admin','u1','admin','Old notice',${NOW - 91 * DAY}),
         ('admin','u1','admin','New notice',${NOW - 5 * DAY})`,
      ),
    ]);
    const counts = await runDaily(db(), NOW);
    expect(counts.flightEvents).toBe(1);
    const rows = await d1()
      .prepare("SELECT summary FROM flight_event ORDER BY id")
      .all<{ summary: string }>();
    expect(rows.results.map((r) => r.summary)).toEqual(["Old but alive", "New notice"]);
  });

  it("applies the 30-day rules to error_log and poll_log and 90 days to sync_change", async () => {
    await d1().batch([
      d1().prepare(
        `INSERT INTO error_log (at, source, message) VALUES (${NOW - 31 * DAY},'a','old'),(${NOW - 29 * DAY},'a','new')`,
      ),
      d1().prepare(
        `INSERT INTO poll_log (at, kind) VALUES (${NOW - 31 * DAY},'status'),(${NOW - 29 * DAY},'status')`,
      ),
      d1().prepare(
        `INSERT INTO sync_change (kind, flight_id, at) VALUES ('flight','x',${NOW - 91 * DAY}),('flight','x',${NOW - 89 * DAY})`,
      ),
    ]);
    const counts = await runDaily(db(), NOW);
    expect(counts).toMatchObject({ errorLog: 1, pollLog: 1 });
    expect(counts.syncChange).toBeGreaterThanOrEqual(1);
    expect(await count("error_log")).toBe(1);
    expect(await count("poll_log")).toBe(1);
    expect(await count("sync_change", "flight_id = 'x'")).toBe(1);
  });

  it("drops expired challenges, sessions, old rate-limit windows and long-expired unused invites", async () => {
    await d1().batch([
      d1().prepare(
        `INSERT INTO auth_challenge (id, challenge, purpose, expires_at) VALUES
         ('c1','x','login',${NOW - 1}),('c2','x','login',${NOW + 100})`,
      ),
      d1().prepare(
        `INSERT INTO session (id, user_id, created_at, expires_at, last_seen_at) VALUES
         ('s1','u1',1,${NOW - 1},1),('s2','u1',1,${NOW + 100},1)`,
      ),
      d1().prepare(
        `INSERT INTO rate_limit (key, window_start, count) VALUES ('k1',${NOW - 2 * DAY},3),('k2',${NOW - 600},3)`,
      ),
      d1().prepare(
        `INSERT INTO invite (id, token_hash, kind, created_by, expires_at, used_at, created_at) VALUES
         ('i1','h1','signup','u1',${NOW - 31 * DAY},NULL,1),
         ('i2','h2','signup','u1',${NOW - 10 * DAY},NULL,1),
         ('i3','h3','signup','u1',${NOW - 40 * DAY},${NOW - 41 * DAY},1)`,
      ),
    ]);
    const counts = await runDaily(db(), NOW);
    expect(counts).toMatchObject({ authChallenges: 1, sessions: 1, rateLimits: 1, invites: 1 });
    const inv = await d1().prepare("SELECT id FROM invite ORDER BY id").all<{ id: string }>();
    expect(inv.results.map((r) => r.id)).toEqual(["i2", "i3"]); // used invites are history, kept
  });

  it("drops expired and long-revoked share links", async () => {
    await flight("f1", NOW);
    await d1()
      .prepare(
        "INSERT INTO user_flight (id, user_id, flight_id, role, created_at, updated_at) VALUES ('l1','u1','f1','traveller',1,1)",
      )
      .run();
    await d1().batch([
      d1().prepare(
        `INSERT INTO share_link (id, token_hash, user_id, flight_id, created_at, expires_at, revoked_at) VALUES
         ('a','ha','u1','f1',1,${NOW - 1},NULL),
         ('b','hb','u1','f1',1,${NOW + DAY},NULL),
         ('c','hc','u1','f1',1,NULL,${NOW - 31 * DAY}),
         ('d','hd','u1','f1',1,NULL,${NOW - 2 * DAY}),
         ('e','he','u1','f1',1,NULL,NULL)`,
      ),
    ]);
    const counts = await runDaily(db(), NOW);
    expect(counts.shareLinks).toBe(2);
    const left = await d1().prepare("SELECT id FROM share_link ORDER BY id").all<{ id: string }>();
    expect(left.results.map((r) => r.id)).toEqual(["b", "d", "e"]);
  });

  it("bounds each delete to one batch and finishes the rest on the next run", async () => {
    const rows = PURGE_BATCH + 10;
    // 4 columns x rows via a recursive CTE keeps the seed to one statement.
    await d1()
      .prepare(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${rows})
         INSERT INTO error_log (at, source, message) SELECT ${NOW - 60 * DAY}, 's', 'm' FROM n`,
      )
      .run();
    expect((await runDaily(db(), NOW)).errorLog).toBe(PURGE_BATCH);
    expect(await count("error_log")).toBe(10);
    expect((await runDaily(db(), NOW)).errorLog).toBe(10);
    expect(await count("error_log")).toBe(0);
  });

  it("is a no-op on an empty database", async () => {
    const counts = await runDaily(db(), NOW);
    expect(Object.values(counts).every((n) => n === 0)).toBe(true);
  });
});
