import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { buildDemoSeed, DEMO_BASE_NOW, DEMO_USERS, renderSql } from "../dev/demo-seed.ts";
import { parseSeedArgs, SeedRefusal } from "../dev/demo-seed-guard.ts";
import { SESSION_TTL } from "../src/auth/session.ts";
import { randomToken, sha256 } from "../src/lib/util.ts";
import { Client, db, resetDb } from "./helpers.ts";

describe("demo seed: it refuses everything but a plain local run", () => {
  it("accepts no arguments, --local and the harmless flags", () => {
    expect(parseSeedArgs([])).toEqual({ persistTo: null, now: null, print: false });
    expect(parseSeedArgs(["--local"])).toEqual({ persistTo: null, now: null, print: false });
    expect(parseSeedArgs(["--print"]).print).toBe(true);
    expect(parseSeedArgs(["--now", "1795953600"]).now).toBe(1795953600);
    expect(parseSeedArgs(["--now=1795953600"]).now).toBe(1795953600);
    expect(parseSeedArgs(["--persist-to", "/tmp/x"]).persistTo).toBe("/tmp/x");
    expect(parseSeedArgs(["--persist-to=/tmp/x", "--local"]).persistTo).toBe("/tmp/x");
  });

  it.each([
    ["--remote"],
    ["--preview"],
    ["--env", "production"],
    ["--env=production"],
    ["-e", "production"],
    ["--config", "wrangler.production.jsonc"],
    ["-c", "wrangler.production.jsonc"],
    ["--database-id", "abc"],
    ["--account-id", "abc"],
    ["--binding", "DB"],
    ["--local", "--remote"],
    ["--print", "--env", "staging"],
  ])("refuses %s as a deployed target", (...argv) => {
    expect(() => parseSeedArgs(argv)).toThrow(SeedRefusal);
    expect(() => parseSeedArgs(argv)).toThrow(/Refusing to run/);
  });

  it("refuses unknown flags and positional words, and malformed values", () => {
    expect(() => parseSeedArgs(["--force"])).toThrow(/unknown argument/);
    expect(() => parseSeedArgs(["production"])).toThrow(/unknown argument/);
    expect(() => parseSeedArgs(["--now", "soon"])).toThrow(SeedRefusal);
    expect(() => parseSeedArgs(["--now"])).toThrow(/needs a value/);
    expect(() => parseSeedArgs(["--persist-to", "--local"])).toThrow(/needs a value/);
    expect(() => parseSeedArgs(["--persist-to="])).toThrow(/directory/);
  });

  it("names the offending flag in the message", () => {
    expect(() => parseSeedArgs(["--remote"])).toThrow(/--remote.*local D1/);
    expect(() => parseSeedArgs(["--env", "production"])).toThrow(/--env/);
  });
});

describe("demo seed: the dataset", () => {
  const seed = buildDemoSeed(DEMO_BASE_NOW);

  it("is deterministic: the same clock gives the same statements and SQL", () => {
    expect(buildDemoSeed(DEMO_BASE_NOW)).toEqual(seed);
    expect(renderSql(buildDemoSeed(DEMO_BASE_NOW))).toBe(renderSql(seed));
    expect(renderSql(buildDemoSeed(DEMO_BASE_NOW + 3600))).not.toBe(renderSql(seed));
  });

  it("only ever touches demo-prefixed rows when it clears an earlier run", () => {
    const deletes = seed.filter((s) => s.sql.startsWith("DELETE"));
    expect(deletes.map((s) => s.sql)).toEqual([
      "DELETE FROM flight_event WHERE flight_id LIKE 'demo-%'",
      "DELETE FROM flight WHERE id LIKE 'demo-%'",
      "DELETE FROM user WHERE id LIKE 'demo-%'",
    ]);
  });

  it("uses fictional people only", () => {
    const names = seed.filter((s) => s.table === "user" && s.sql.startsWith("INSERT"));
    expect(names.map((s) => s.params[1])).toEqual(["Ada", "Bob", "Cleo"]);
    expect(renderSql(seed)).not.toMatch(/jaya/i);
  });

  it("bases Ada at London Heathrow: her home setting and every flight of hers starts or ends there", () => {
    const ada = seed.find((s) => s.table === "user" && s.params[0] === DEMO_USERS.ada);
    expect(ada?.params).toContain("Europe/London");
    expect(ada?.params).toContain(JSON.stringify({ homeAirport: "LHR" }));
    const own = new Set(
      seed
        .filter(
          (s) =>
            s.table === "user_flight" &&
            s.params[1] === DEMO_USERS.ada &&
            s.params[3] === "traveller",
        )
        .map((s) => s.params[2]),
    );
    const legs = seed.filter((s) => s.table === "flight" && own.has(s.params[0]));
    expect(legs).toHaveLength(15);
    // Every trip fans out of LHR except the three Asian hops in the past list.
    const touching = legs.filter((s) => s.params.includes("LHR")).length;
    expect(touching).toBe(12);
  });

  it("renders values as SQL literals, doubling quotes", () => {
    const sql = renderSql([
      { table: "t", sql: "INSERT INTO t (a, b, c) VALUES (?, ?, ?)", params: ["it's", 3, null] },
    ]);
    expect(sql).toBe("INSERT INTO t (a, b, c) VALUES ('it''s', 3, NULL);\n");
  });
});

describe("demo seed: on a migrated database", () => {
  beforeEach(resetDb);

  const apply = async (now = DEMO_BASE_NOW) => {
    await env.DB.batch(buildDemoSeed(now).map((s) => env.DB.prepare(s.sql).bind(...s.params)));
  };
  const count = async (sql: string) => (await db().first<{ n: number }>(sql))?.n ?? -1;

  it("writes 3 people, 15 flights for the traveller and friends with flights of their own", async () => {
    await apply();
    expect(await count("SELECT count(*) AS n FROM user")).toBe(3);
    expect(
      await count(
        `SELECT count(*) AS n FROM user_flight WHERE user_id = '${DEMO_USERS.ada}' AND role = 'traveller'`,
      ),
    ).toBe(15);
    expect(await count("SELECT count(*) AS n FROM user_flight WHERE role = 'follower'")).toBe(1);
    expect(await count("SELECT count(*) AS n FROM friend")).toBe(4);
    expect(await count("SELECT count(*) AS n FROM user_passport")).toBe(4);
    expect(await count("SELECT count(*) AS n FROM flight_track")).toBe(2);
    expect(await count("SELECT count(*) AS n FROM flight_event")).toBe(3);
    const years = await db().all<{ y: string }>(
      `SELECT DISTINCT substr(f.dep_date, 1, 4) AS y FROM flight f
       JOIN user_flight uf ON uf.flight_id = f.id WHERE uf.user_id = '${DEMO_USERS.ada}' ORDER BY y`,
    );
    expect(years.map((r) => r.y)).toEqual(["2022", "2023", "2024", "2025", "2026"]);
  });

  it("has one live and one upcoming flight for the traveller, relative to the clock", async () => {
    await apply();
    const rows = await db().all<{ id: string; status: string; dep: number }>(
      `SELECT f.id, f.status, f.dep_gate_sched AS dep FROM flight f
       JOIN user_flight uf ON uf.flight_id = f.id
       WHERE uf.user_id = '${DEMO_USERS.ada}' AND uf.role = 'traveller' AND f.status IN ('departed', 'scheduled')`,
    );
    expect(rows.map((r) => r.status).sort()).toEqual(["departed", "scheduled"]);
    const live = rows.find((r) => r.status === "departed");
    const next = rows.find((r) => r.status === "scheduled");
    expect(live?.dep).toBeLessThan(DEMO_BASE_NOW);
    expect(next?.dep).toBeGreaterThan(DEMO_BASE_NOW);
  });

  it("running it twice leaves one copy (it clears its own rows first)", async () => {
    await apply();
    await apply();
    expect(await count("SELECT count(*) AS n FROM user")).toBe(3);
    expect(await count("SELECT count(*) AS n FROM flight")).toBe(15 + 5);
  });

  it("does not touch rows that are not demo rows", async () => {
    await db().run(
      "INSERT INTO user (id, first_name, role, created_at) VALUES ('real-1', 'Someone', 'member', 1)",
    );
    await apply();
    expect(await count("SELECT count(*) AS n FROM user WHERE id = 'real-1'")).toBe(1);
  });

  it("the app serves the seeded flights to the traveller and the friends' flights too", async () => {
    await apply();
    // What /api/dev/login does in the local dev entry: a session for the demo user.
    const token = randomToken(32);
    await db().run(
      "INSERT INTO session (id, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)",
      await sha256(token),
      DEMO_USERS.ada,
      DEMO_BASE_NOW,
      DEMO_BASE_NOW + SESSION_TTL,
      DEMO_BASE_NOW,
    );
    const client = new Client();
    client.cookie = `lf_session=${token}`;
    const sync = await client.json<{ flights: { id: string; role: string }[] }>("/api/sync");
    expect(sync.status).toBe(200);
    expect(sync.body.flights.filter((f) => f.role === "traveller")).toHaveLength(15);
    const friends = await client.json<{ flights: { id: string }[] }>("/api/friend-flights");
    expect(friends.status).toBe(200);
    expect(friends.body.flights.length).toBeGreaterThan(0);
  });
});
