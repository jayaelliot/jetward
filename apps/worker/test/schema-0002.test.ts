import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

const db = () => env.DB;

async function seed() {
  await db().batch([
    db().prepare("DELETE FROM user_flight"),
    db().prepare("DELETE FROM flight"),
    db().prepare("DELETE FROM flight_event"),
    db().prepare("DELETE FROM user"),
    db().prepare("DELETE FROM sync_change"),
    db().prepare(
      "INSERT INTO user (id, first_name, created_at) VALUES ('u1','Ada',1),('u2','Bo',1)",
    ),
    db().prepare(
      `INSERT INTO flight (id, canonical_key, operating_carrier, flight_number, dep_date, origin_iata,
         dest_iata, origin_tz, dest_tz, created_at, updated_at)
       VALUES ('f1','KL1521-2026-11-05-AMS','KL','1521','2026-11-05','AMS','LHR','Europe/Amsterdam','Europe/London',1,1)`,
    ),
    db().prepare(
      `INSERT INTO user_flight (id, user_id, flight_id, role, created_at, updated_at)
       VALUES ('l1','u1','f1','traveller',1,1),('l2','u2','f1','follower',1,1)`,
    ),
  ]);
}

describe("migration 0002", () => {
  beforeEach(async () => {
    await seed();
  });

  it("keeps the alert log after the flight row is deleted, marked orphaned", async () => {
    await db()
      .prepare(
        "INSERT INTO flight_event (flight_id, flight_label, user_id, kind, summary, created_at) VALUES ('f1','KL 1521','u1','landed','Landed',5)",
      )
      .run();
    await db().prepare("DELETE FROM flight WHERE id = 'f1'").run();
    const ev = await db()
      .prepare("SELECT flight_label, orphaned_at FROM flight_event WHERE flight_id = 'f1'")
      .first<{ flight_label: string; orphaned_at: number | null }>();
    expect(ev?.flight_label).toBe("KL 1521");
    expect(ev?.orphaned_at).toBeGreaterThan(0);
  });

  it("still deletes a user's alert log with the user", async () => {
    await db()
      .prepare(
        "INSERT INTO flight_event (flight_id, user_id, kind, summary, created_at) VALUES ('f1','u2','landed','Landed',5)",
      )
      .run();
    await db().prepare("DELETE FROM user WHERE id = 'u2'").run();
    const n = await db().prepare("SELECT COUNT(*) AS n FROM flight_event").first<{ n: number }>();
    expect(n?.n).toBe(0);
  });

  it("writes the sync feed from triggers", async () => {
    await db().prepare("UPDATE flight SET rev = rev + 1 WHERE id = 'f1'").run();
    await db().prepare("UPDATE flight SET poll_fail_count = 1 WHERE id = 'f1'").run(); // no rev bump
    await db().prepare("UPDATE user_flight SET seat = '12A' WHERE id = 'l1'").run();
    const rows = await db()
      .prepare("SELECT kind, user_id FROM sync_change ORDER BY seq")
      .all<{ kind: string; user_id: string | null }>();
    expect(rows.results).toEqual([
      { kind: "link", user_id: "u1" },
      { kind: "link", user_id: "u2" },
      { kind: "flight", user_id: null },
      { kind: "link", user_id: "u1" },
    ]);
  });

  it("stamps the flight when its last follower leaves, and clears it when one comes back", async () => {
    await db().prepare("UPDATE flight SET next_poll_at = 100 WHERE id = 'f1'").run();
    await db().prepare("DELETE FROM user_flight WHERE id = 'l1'").run();
    let f = await db()
      .prepare("SELECT last_follower_left_at AS t, next_poll_at AS p FROM flight")
      .first<{ t: number | null; p: number | null }>();
    expect(f?.t).toBeNull();
    await db().prepare("DELETE FROM user_flight WHERE id = 'l2'").run();
    f = await db()
      .prepare("SELECT last_follower_left_at AS t, next_poll_at AS p FROM flight")
      .first<{ t: number | null; p: number | null }>();
    expect(f?.t).toBeGreaterThan(0);
    expect(f?.p).toBeNull();
    await db()
      .prepare(
        "INSERT INTO user_flight (id, user_id, flight_id, role, created_at, updated_at) VALUES ('l3','u1','f1','traveller',2,2)",
      )
      .run();
    f = await db()
      .prepare("SELECT last_follower_left_at AS t, next_poll_at AS p FROM flight")
      .first<{ t: number | null; p: number | null }>();
    expect(f?.t).toBeNull();
  });

  it("dedupes imports on the source id per user", async () => {
    await db().prepare("UPDATE user_flight SET import_source_id = 'fl-1' WHERE id = 'l1'").run();
    await expect(
      db().prepare("UPDATE user_flight SET import_source_id = 'fl-1' WHERE id = 'l2'").run(),
    ).resolves.toBeTruthy(); // different user: allowed
  });
});
