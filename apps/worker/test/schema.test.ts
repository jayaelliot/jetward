import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import dedupeMigration from "../migrations/0006_import_dedupe_key.sql?raw";

const expectedTables = [
  "user",
  "credential",
  "session",
  "device",
  "invite",
  "import_batch",
  "user_import_identity",
  "flight",
  "user_flight",
  "flight_event",
  "friend",
  "share_link",
  "usage_counter",
  "error_log",
];

describe("migration 0001", () => {
  it("creates every table", async () => {
    const { results } = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'",
    ).all<{ name: string }>();
    const names = results.map((r) => r.name);
    for (const t of expectedTables) expect(names, `missing table ${t}`).toContain(t);
  });

  it("hard-deletes a user's rows by cascade (account deletion)", async () => {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO user (id, first_name, created_at) VALUES ('u1', 'Ada', 1)"),
      env.DB.prepare(
        "INSERT INTO device (id, user_id, endpoint, p256dh, auth, created_at) VALUES ('d1','u1','https://push.example/1','k','a',1)",
      ),
    ]);
    await env.DB.prepare("DELETE FROM user WHERE id = 'u1'").run();
    const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM device").first<{ n: number }>();
    expect(left?.n).toBe(0);
  });

  it("keeps one flight row per canonical key (codeshare de-dup)", async () => {
    const insert = () =>
      env.DB.prepare(
        `INSERT INTO flight (id, canonical_key, operating_carrier, flight_number, dep_date,
           origin_iata, dest_iata, origin_tz, dest_tz, created_at, updated_at)
         VALUES (?, 'KL1521-2026-11-05-AMS', 'KL', '1521', '2026-11-05', 'AMS', 'LHR',
           'Europe/Amsterdam', 'Europe/London', 1, 1)`,
      );
    await insert().bind("f1").run();
    await expect(insert().bind("f2").run()).rejects.toThrow();
  });
});

describe("manual flights", () => {
  it("rejects a manual flight that uses a shared canonical key", async () => {
    await env.DB.prepare(
      "INSERT INTO user (id, first_name, created_at) VALUES ('u9', 'Bo', 1)",
    ).run();
    const insert = () =>
      env.DB.prepare(
        `INSERT INTO flight (id, canonical_key, operating_carrier, flight_number, dep_date,
           origin_iata, dest_iata, origin_tz, dest_tz, manual_owner_id, created_at, updated_at)
         VALUES (?, ?, 'KL', '1521', '2026-11-05', 'AMS', 'LHR', 'Europe/Amsterdam', 'Europe/London', 'u9', 1, 1)`,
      );
    await expect(insert().bind("m1", "KL1521-2026-11-05-AMS").run()).rejects.toThrow();
    await insert().bind("m2", "manual:m2").run();
  });
});

describe("import identity migration", () => {
  it("keeps the Flighty source index, enforces claim uniqueness, and backfills safely", async () => {
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO user (id, first_name, created_at) VALUES ('legacy-import-user', 'Legacy', 1)",
      ),
      env.DB.prepare(
        "INSERT INTO import_batch (id, user_id, source, row_count, created_at) VALUES ('legacy-import-batch', 'legacy-import-user', 'csv', 2, 1)",
      ),
      ...["legacy-flight-a", "legacy-flight-b"].map((id) =>
        env.DB.prepare(
          `INSERT INTO flight (id, canonical_key, operating_carrier, flight_number, dep_date,
             origin_iata, dest_iata, origin_tz, dest_tz, manual_owner_id, created_at, updated_at)
           VALUES (?, ?, 'KL', '1521', '2026-11-05', 'AMS', 'LHR', 'Europe/Amsterdam',
             'Europe/London', 'legacy-import-user', 1, 1)`,
        ).bind(id, `manual:${id}`),
      ),
      ...["legacy-link-a", "legacy-link-b"].map((id, i) =>
        env.DB.prepare(
          `INSERT INTO user_flight (id, user_id, flight_id, role, import_batch_id, created_at, updated_at)
           VALUES (?, 'legacy-import-user', ?, 'traveller', 'legacy-import-batch', 1, 1)`,
        ).bind(id, `legacy-flight-${i === 0 ? "a" : "b"}`),
      ),
    ]);
    const backfill = dedupeMigration
      .slice(dedupeMigration.indexOf("\nINSERT OR IGNORE") + 1)
      .trim();
    await env.DB.prepare(backfill).run();
    expect(
      await env.DB.prepare(
        "SELECT identity, batch_id FROM user_import_identity WHERE user_id = 'legacy-import-user'",
      ).all(),
    ).toMatchObject({
      results: [{ identity: "flight:v1:KL1521-2026-11-05-AMS", batch_id: "legacy-import-batch" }],
    });
    expect(
      await env.DB.prepare(
        "SELECT COUNT(*) n FROM user_flight WHERE user_id = 'legacy-import-user'",
      ).first<{ n: number }>(),
    ).toMatchObject({ n: 2 });

    const sourceIndex = await env.DB.prepare(
      "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'user_flight_import_source'",
    ).first<{ sql: string }>();
    expect(sourceIndex?.sql).toMatch(/WHERE import_source_id IS NOT NULL/i);
    await env.DB.prepare(
      "INSERT INTO user_import_identity (user_id, identity, batch_id, created_at) VALUES ('legacy-import-user', 'source:v1:one', NULL, 1)",
    ).run();
    await expect(
      env.DB.prepare(
        "INSERT INTO user_import_identity (user_id, identity, batch_id, created_at) VALUES ('legacy-import-user', 'source:v1:one', NULL, 1)",
      ).run(),
    ).rejects.toThrow();
  });
});
