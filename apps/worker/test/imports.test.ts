import { env, exports } from "cloudflare:workers";
import { JETWARD_CSV_COLUMNS, parseCsv } from "@jetward/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import dedupeMigration from "../migrations/0006_import_dedupe_key.sql?raw";
import { setTestDeps } from "../src/deps.ts";
import { FakeProvider } from "./fakes.ts";
import sample from "./fixtures/flighty-sample.csv?raw";
import { type Client, claim, db, owner, resetDb } from "./helpers.ts";

const table = parseCsv(sample);
const headers = table[0] as string[];
const record = (values: string[]) => headers.map((_, i) => values[i] ?? "");
const encode = (rows: string[][]) =>
  rows
    .map((row) =>
      row
        .map((cell) => (/[",\r\n]/u.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell))
        .join(","),
    )
    .join("\r\n");
const first = record(table[1] as string[]);
const future = record(table.find((row) => row[0] === "2027-03-28") as string[]);
const one = encode([headers, first]);
const genericHeaders = [...JETWARD_CSV_COLUMNS];
const genericValues: Record<string, string> = {
  "Jetward CSV Version": "1",
  Date: "2026-01-10",
  Airline: "KLM",
  Flight: "1001",
  From: "AMS",
  To: "LHR",
  "Gate Departure (Scheduled)": "2026-01-10T08:15",
  "Gate Arrival (Scheduled)": "2026-01-10T08:30",
};
const genericRow = genericHeaders.map((header) => genericValues[header] ?? "");
const generic = encode([genericHeaders, genericRow]);

async function raw(
  client: Client | null,
  csv: string,
  options: { source?: string; headers?: Record<string, string> } = {},
) {
  const headersOut: Record<string, string> = {
    Origin: "http://localhost:5173",
    "Content-Type": "text/csv",
    ...(client?.cookie ? { Cookie: client.cookie } : {}),
    ...(options.headers ?? {}),
  };
  const source = options.source ?? "flighty";
  return exports.default.fetch(
    new Request(`http://localhost:5173/api/imports?source=${encodeURIComponent(source)}`, {
      method: "POST",
      headers: headersOut,
      body: csv,
    }),
  );
}

async function csvResponse(client: Client, csv: string, source = "flighty") {
  const response = await raw(client, csv, { source });
  // biome-ignore lint/suspicious/noExplicitAny: route tests read nested JSON fields ad hoc
  return { status: response.status, body: (await response.json()) as Record<string, any> };
}

async function newMember(client: Client, name: string) {
  const invite = await client.json<{ url: string }>("/api/admin/invites", { kind: "signup" });
  return claim(invite.body.url, name);
}

describe("authenticated, atomic CSV import API", () => {
  beforeEach(async () => {
    await resetDb();
  });
  afterEach(() => setTestDeps({}));

  it("requires a signed-in user and rejects unknown sources and malformed CSV", async () => {
    expect((await raw(null, one)).status).toBe(401);
    const { client } = await owner();
    expect((await raw(client, one, { source: "other" })).status).toBe(400);
    expect(
      (
        await exports.default.fetch(
          new Request("http://localhost:5173/api/imports", {
            method: "POST",
            headers: {
              Origin: "http://localhost:5173",
              "Content-Type": "text/csv",
              Cookie: client.cookie,
            },
            body: one,
          }),
        )
      ).status,
    ).toBe(400);
    const malformed = await csvResponse(client, `"unterminated`);
    expect(malformed).toEqual({ status: 400, body: { error: "bad_csv" } });
    const badVersion = await raw(
      client,
      encode([
        ["Jetward CSV Version", "Date", "Airline", "Flight", "From", "To"],
        ["99", "2026-01-10", "KLM", "1001", "AMS", "LHR"],
      ]),
      { source: "csv" },
    );
    expect(badVersion.status).toBe(400);
  });

  it("validates declared and actual UTF-8 lengths, and caps logical rows", async () => {
    const { client } = await owner();
    expect((await raw(client, one, { headers: { "Content-Length": "-1" } })).status).toBe(400);
    expect((await raw(client, one, { headers: { "Content-Length": "nope" } })).status).toBe(400);
    expect((await raw(client, one, { headers: { "Content-Length": "1048577" } })).status).toBe(413);
    expect(
      (
        await raw(client, `${one}${"x".repeat(1_048_577)}`, {
          headers: { "Content-Length": "1" },
        })
      ).status,
    ).toBe(413);
    const many = encode([headers, ...Array.from({ length: 501 }, () => first)]);
    const tooMany = await csvResponse(client, many);
    expect(tooMany).toEqual({ status: 413, body: { error: "too_large" } });
  });

  it("keeps valid rows when another row is invalid, and creates no batch for all-invalid files", async () => {
    const { client } = await owner();
    const invalid = [...first];
    invalid[headers.indexOf("Airline")] = "QQQ";
    const mixed = await csvResponse(client, encode([headers, first, invalid]));
    expect(mixed.status).toBe(201);
    expect(mixed.body).toMatchObject({ source: "flighty", imported: 1 });
    expect(mixed.body.errors).toHaveLength(1);
    expect(mixed.body.errors[0]).toMatchObject({ line: 3 });

    await resetDb();
    const next = await owner();
    const none = await csvResponse(next.client, encode([headers, invalid]));
    expect(none.status).toBe(422);
    expect(none.body).toMatchObject({
      batchId: null,
      source: "flighty",
      imported: 0,
      errors: [expect.objectContaining({ line: 2 })],
      warnings: [],
      skipped: [],
    });
    expect(none.body).not.toHaveProperty("error");
    expect(await db().first<{ n: number }>("SELECT COUNT(*) n FROM import_batch")).toEqual({
      n: 0,
    });
  });

  it("skips existing source identities without making an empty batch and records the selected source", async () => {
    const { client } = await owner();
    const imported = await csvResponse(client, one, "flighty");
    expect(imported.status).toBe(201);
    expect(imported.body).toMatchObject({
      batchId: expect.any(String),
      source: "flighty",
      imported: 1,
      errors: [],
      warnings: [],
      skipped: [],
    });
    const repeated = await csvResponse(client, one, "flighty");
    expect(repeated.status).toBe(200);
    expect(repeated.body).toMatchObject({ batchId: null, imported: 0 });
    expect(repeated.body.skipped).toHaveLength(1);
    expect(await db().first<{ source: string }>("SELECT source FROM import_batch")).toEqual({
      source: "flighty",
    });
  });

  it("accepts the versioned generic CSV contract and records canonical identity", async () => {
    const { client } = await owner();
    const result = await csvResponse(client, generic, "csv");
    expect(result.status).toBe(201);
    expect(result.body).toMatchObject({ source: "csv", imported: 1 });
    expect(await db().first<{ source: string }>("SELECT source FROM import_batch")).toEqual({
      source: "csv",
    });
    expect(
      await db().first<{ identity: string }>("SELECT identity FROM user_import_identity"),
    ).toEqual({
      identity: "flight:v1:KL1001-2026-01-10-AMS",
    });
    const repeated = await csvResponse(client, generic, "csv");
    expect(repeated.status).toBe(200);
    expect(repeated.body.skipped).toHaveLength(1);
  });

  it("rejects source metadata that disagrees with the detected CSV format without writing", async () => {
    const { client } = await owner();
    expect(await csvResponse(client, one, "csv")).toEqual({
      status: 400,
      body: { error: "bad_csv" },
    });
    expect(await csvResponse(client, generic, "flighty")).toEqual({
      status: 400,
      body: { error: "bad_csv" },
    });
    expect(await db().first<{ n: number }>("SELECT COUNT(*) n FROM import_batch")).toEqual({
      n: 0,
    });
    expect(await db().first<{ n: number }>("SELECT COUNT(*) n FROM flight")).toEqual({ n: 0 });
  });

  it("keeps source-first dedupe: a past flight under another Flighty ID remains importable", async () => {
    const { client } = await owner();
    const alternateId = [...first];
    alternateId[headers.indexOf("Flight Flighty ID")] = "another-source-id";
    const result = await csvResponse(client, encode([headers, first, alternateId]), "flighty");
    expect(result.status).toBe(201);
    expect(result.body.imported).toBe(2);
    expect(result.body.skipped).toEqual([]);
    expect(await db().first<{ n: number }>("SELECT COUNT(*) n FROM user_import_identity")).toEqual({
      n: 2,
    });
    expect(
      await db().first<{ n: number }>(
        "SELECT COUNT(*) n FROM user_import_identity WHERE identity LIKE 'flight:v1:%'",
      ),
    ).toEqual({ n: 0 });
  });

  it("lists only the user's recent batches and scopes undo, which is idempotent", async () => {
    const a = await owner();
    const meA = (await a.client.json<{ id: string }>("/api/me")).body.id;
    const importA = await csvResponse(a.client, one);
    const b = await newMember(a.client, "Bea");
    expect((await csvResponse(b.client, encode([headers, future]))).status).toBe(201);
    const listA = await a.client.json<{
      batches: { id: string; source: string; rowCount: number }[];
    }>("/api/imports/batches");
    expect(listA.body.batches.map((batch) => batch.id)).toEqual([importA.body.batchId]);
    expect(listA.body.batches[0]).toMatchObject({ source: "flighty", rowCount: 1 });
    const forbidden = await b.client.json(`/api/imports/batches/${importA.body.batchId}/undo`, {});
    expect(forbidden).toEqual({ status: 404, body: { error: "not_found" } });
    const undo = await a.client.json<{ batchId: string; undone: boolean; removed: number }>(
      `/api/imports/batches/${importA.body.batchId}/undo`,
      {},
    );
    expect(undo).toEqual({
      status: 200,
      body: { batchId: importA.body.batchId, undone: true, removed: 1 },
    });
    expect(
      (await a.client.json(`/api/imports/batches/${importA.body.batchId}/undo`, {})).body,
    ).toEqual({ batchId: importA.body.batchId, undone: true, removed: 0 });
    expect(
      await db().first<{ n: number }>(
        "SELECT COUNT(*) n FROM flight WHERE manual_owner_id = ?",
        meA,
      ),
    ).toEqual({ n: 0 });
    expect((await b.client.json<{ flights: unknown[] }>("/api/sync")).body.flights).toHaveLength(1);
  });

  it("undo preserves a shared flight while another user still has a link", async () => {
    const a = await owner();
    const importA = await csvResponse(a.client, encode([headers, future]));
    const b = await newMember(a.client, "Bea");
    const importB = await csvResponse(b.client, encode([headers, future]));
    expect(importA.status).toBe(201);
    expect(importB.status).toBe(201);
    const flight = await db().first<{ id: string; manual_owner_id: string | null }>(
      "SELECT id, manual_owner_id FROM flight WHERE manual_owner_id IS NULL",
    );
    expect(flight?.id).toBeTruthy();
    await a.client.json(`/api/imports/batches/${importA.body.batchId}/undo`, {});
    expect(
      await db().first<{ n: number }>(
        "SELECT COUNT(*) n FROM flight WHERE id = ?",
        flight?.id ?? "",
      ),
    ).toEqual({ n: 1 });
    expect((await b.client.json<{ flights: unknown[] }>("/api/sync")).body.flights).toHaveLength(1);
    await b.client.json(`/api/imports/batches/${importB.body.batchId}/undo`, {});
    expect(
      await db().first<{ n: number }>(
        "SELECT COUNT(*) n FROM flight WHERE id = ?",
        flight?.id ?? "",
      ),
    ).toEqual({ n: 1 });
  });

  it("undo removes only its private-flight link and claims when another user's link remains", async () => {
    const a = await owner();
    const userA = (await a.client.json<{ id: string }>("/api/me")).body.id;
    const firstImport = await csvResponse(a.client, one);
    const nextRow = record(table[2] as string[]);
    const secondImport = await csvResponse(a.client, encode([headers, nextRow]));
    const b = await newMember(a.client, "Bea");
    const userB = (await b.client.json<{ id: string }>("/api/me")).body.id;
    const privateFlight = await db().first<{ id: string }>(
      "SELECT id FROM flight WHERE manual_owner_id = ?",
      userA,
    );
    expect(privateFlight?.id).toBeTruthy();
    await env.DB.prepare(
      `INSERT INTO user_flight (id, user_id, flight_id, role, created_at, updated_at)
       VALUES ('direct-second-user-link', ?, ?, 'traveller', 1, 1)`,
    )
      .bind(userB, privateFlight?.id ?? "")
      .run();

    await a.client.json(`/api/imports/batches/${firstImport.body.batchId}/undo`, {});
    expect(
      await db().first<{ n: number }>(
        "SELECT COUNT(*) n FROM user_flight WHERE user_id = ? AND import_batch_id = ?",
        userA,
        firstImport.body.batchId,
      ),
    ).toEqual({ n: 0 });
    expect(
      await db().first<{ n: number }>(
        "SELECT COUNT(*) n FROM user_flight WHERE user_id = ? AND flight_id = ?",
        userB,
        privateFlight?.id ?? "",
      ),
    ).toEqual({ n: 1 });
    expect(
      await db().first<{ n: number }>(
        "SELECT COUNT(*) n FROM flight WHERE id = ? AND manual_owner_id = ?",
        privateFlight?.id ?? "",
        userA,
      ),
    ).toEqual({ n: 1 });
    expect(
      await db().first<{ n: number }>(
        "SELECT COUNT(*) n FROM user_import_identity WHERE batch_id = ?",
        firstImport.body.batchId,
      ),
    ).toEqual({ n: 0 });
    expect(
      await db().first<{ n: number }>(
        "SELECT COUNT(*) n FROM user_import_identity WHERE batch_id = ?",
        secondImport.body.batchId,
      ),
    ).toEqual({ n: 1 });
  });

  it("rolls back batch, flight, link and schedule writes on a late identity conflict", async () => {
    const { client } = await owner();
    const sourceId = first[headers.indexOf("Flight Flighty ID")] as string;
    await env.DB.prepare(
      `INSERT INTO flight (id, canonical_key, operating_carrier, flight_number, dep_date,
         origin_iata, dest_iata, origin_tz, dest_tz, status, created_at, updated_at)
       VALUES ('preexisting-shared', 'KL1001-2027-03-28-AMS', 'KL', '1001', '2027-03-28',
         'AMS', 'LHR', 'Europe/Amsterdam', 'Europe/London', 'scheduled', 1, 1)`,
    ).run();
    await env.DB.prepare(
      `CREATE TRIGGER inject_import_claim AFTER INSERT ON user_flight
       BEGIN INSERT INTO user_import_identity (user_id, identity, batch_id, created_at)
       VALUES (NEW.user_id, 'source:v1:${sourceId}', NULL, NEW.created_at); END`,
    ).run();
    const result = await csvResponse(client, encode([headers, first, future]));
    expect(result).toEqual({ status: 409, body: { error: "conflict" } });
    expect(await db().first<{ n: number }>("SELECT COUNT(*) n FROM import_batch")).toEqual({
      n: 0,
    });
    expect(await db().first<{ n: number }>("SELECT COUNT(*) n FROM flight")).toEqual({ n: 1 });
    expect(
      await db().first<{ n: number }>(
        "SELECT COUNT(*) n FROM flight WHERE manual_owner_id IS NOT NULL",
      ),
    ).toEqual({ n: 0 });
    expect(await db().first<{ n: number }>("SELECT COUNT(*) n FROM user_flight")).toEqual({ n: 0 });
    expect(await db().first<{ n: number }>("SELECT COUNT(*) n FROM user_import_identity")).toEqual({
      n: 0,
    });
    expect(
      await db().first<{
        next_poll_at: number | null;
        next_adsb_at: number | null;
        notified_json: string | null;
      }>(
        "SELECT next_poll_at, next_adsb_at, notified_json FROM flight WHERE id = 'preexisting-shared'",
      ),
    ).toEqual({ next_poll_at: null, next_adsb_at: null, notified_json: null });
    await env.DB.prepare("DROP TRIGGER inject_import_claim").run();
  });

  it("lets two same-identity commits pass preflight but only one persist", async () => {
    const { client } = await owner();
    let arrived = 0;
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    setTestDeps({
      beforeImportCommit: async () => {
        arrived++;
        if (arrived === 2) release();
        await barrier;
      },
    });
    const [a, b] = await Promise.all([csvResponse(client, one), csvResponse(client, one)]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect(await db().first<{ n: number }>("SELECT COUNT(*) n FROM import_batch")).toEqual({
      n: 1,
    });
    expect(await db().first<{ n: number }>("SELECT COUNT(*) n FROM flight")).toEqual({ n: 1 });
    expect(await db().first<{ n: number }>("SELECT COUNT(*) n FROM user_flight")).toEqual({ n: 1 });
    expect(await db().first<{ n: number }>("SELECT COUNT(*) n FROM user_import_identity")).toEqual({
      n: 1,
    });
  });

  it("does not call any provider while importing", async () => {
    const provider = new FakeProvider();
    setTestDeps({ provider });
    const { client } = await owner();
    expect((await csvResponse(client, one)).status).toBe(201);
    expect(provider.calls).toEqual([]);
    expect(provider.requests).toBe(0);
  });
});

describe("legacy import batches", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("undoing a pre-0006 batch releases its backfilled claims so the flight can be imported again", async () => {
    const { client } = await owner();
    const userId = (await client.json<{ id: string }>("/api/me")).body.id;
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO import_batch (id, user_id, source, row_count, created_at) VALUES ('legacy-batch', ?, 'csv', 1, 1)",
      ).bind(userId),
      env.DB.prepare(
        `INSERT INTO flight (id, canonical_key, operating_carrier, flight_number, dep_date,
           origin_iata, dest_iata, origin_tz, dest_tz, manual_owner_id, created_at, updated_at)
         VALUES ('legacy-flight', 'manual:legacy-flight', 'KL', '1001', '2026-01-10', 'AMS', 'LHR',
           'Europe/Amsterdam', 'Europe/London', ?, 1, 1)`,
      ).bind(userId),
      env.DB.prepare(
        `INSERT INTO user_flight (id, user_id, flight_id, role, import_batch_id, created_at, updated_at)
         VALUES ('legacy-link', ?, 'legacy-flight', 'traveller', 'legacy-batch', 1, 1)`,
      ).bind(userId),
    ]);
    const backfill = dedupeMigration
      .slice(dedupeMigration.indexOf("\nINSERT OR IGNORE") + 1)
      .trim();
    await env.DB.prepare(backfill).run();

    expect((await csvResponse(client, generic, "csv")).body).toMatchObject({
      imported: 0,
      skipped: [{ reason: "already_imported" }],
    });
    await client.json("/api/imports/batches/legacy-batch/undo", {});
    expect(
      await db().first<{ n: number }>(
        "SELECT COUNT(*) n FROM user_import_identity WHERE user_id = ?",
        userId,
      ),
    ).toEqual({ n: 0 });
    expect(await csvResponse(client, generic, "csv")).toMatchObject({
      status: 201,
      body: { imported: 1 },
    });
  });
});

describe("CSV export", () => {
  beforeEach(async () => {
    await resetDb();
  });

  const exportCsv = async (client: Client) => {
    const response = await client.call("/api/imports/export.csv");
    return { response, body: await response.text() };
  };
  const notes = '=HYPERLINK("https://example.com"), see "gate"\nsecond line';
  const exportRows = [
    {
      Date: "2026-01-10",
      Airline: "KLM",
      Flight: "1001",
      From: "AMS",
      To: "LHR",
      "Dep Terminal": "2",
      "Dep Gate": "D7",
      "Arr Terminal": "4",
      "Arr Gate": "B12",
      "Gate Departure (Scheduled)": "2026-01-10T08:15",
      "Gate Departure (Actual)": "2026-01-10T08:21",
      "Take off (Scheduled)": "2026-01-10T08:30",
      "Take off (Actual)": "2026-01-10T08:37",
      "Landing (Scheduled)": "2026-01-10T08:20",
      "Landing (Actual)": "2026-01-10T08:24",
      "Gate Arrival (Scheduled)": "2026-01-10T08:30",
      "Gate Arrival (Actual)": "2026-01-10T08:33",
      "Aircraft Type Name": "Boeing 737-800",
      "Tail Number": "PH-BXA",
      PNR: 'AB,C"1',
      Seat: "12A",
      "Cabin Class": "Economy",
      "Flight Reason": "+work",
      Notes: notes,
    },
    {
      Date: "2026-02-01",
      Airline: "KL",
      Flight: "1002",
      From: "AMS",
      To: "CDG",
      Canceled: "true",
      "Gate Departure (Scheduled)": "2026-02-01T09:00",
      "Gate Arrival (Scheduled)": "2026-02-01T10:20",
    },
    {
      Date: "2026-03-01",
      Airline: "KLM",
      Flight: "1003",
      From: "AMS",
      To: "LHR",
      "Diverted To": "LGW",
      "Gate Departure (Scheduled)": "2026-03-01T11:00",
      "Gate Arrival (Scheduled)": "2026-03-01T11:15",
      "Gate Arrival (Actual)": "2026-03-01T11:40",
    },
    {
      Date: "2027-05-01",
      Airline: "KLM",
      Flight: "1004",
      From: "AMS",
      To: "LHR",
      "Gate Departure (Scheduled)": "2027-05-01T07:00",
      "Gate Arrival (Scheduled)": "2027-05-01T07:20",
    },
  ];
  const exportInput = encode([
    genericHeaders,
    ...exportRows.map((values) =>
      genericHeaders.map((h) =>
        h === "Jetward CSV Version" ? "1" : ((values as Record<string, string>)[h] ?? ""),
      ),
    ),
  ]);

  it("requires a signed-in user", async () => {
    const response = await exports.default.fetch(
      new Request("http://localhost:5173/api/imports/export.csv", {
        headers: { Origin: "http://localhost:5173" },
      }),
    );
    expect(response.status).toBe(401);
  });

  it("exports only the user's traveller flights, with safe headers, quoting and formula protection", async () => {
    const a = await owner();
    const userA = (await a.client.json<{ id: string }>("/api/me")).body.id;
    expect(await csvResponse(a.client, exportInput, "csv")).toMatchObject({
      status: 201,
      body: { imported: 4 },
    });
    const b = await newMember(a.client, "Bea");
    const bValues: Record<string, string> = {
      ...genericValues,
      Date: "2027-06-02",
      Flight: "2002",
      PNR: "BEA-PRIVATE",
    };
    const bRow = genericHeaders.map((h) => bValues[h] ?? "");
    expect((await csvResponse(b.client, encode([genericHeaders, bRow]), "csv")).status).toBe(201);
    const bFlight = await db().first<{ id: string }>(
      "SELECT id FROM flight WHERE flight_number = '2002'",
    );
    await env.DB.prepare(
      `INSERT INTO user_flight (id, user_id, flight_id, role, created_at, updated_at)
       VALUES ('a-follows-b', ?, ?, 'follower', 1, 1)`,
    )
      .bind(userA, bFlight?.id ?? "")
      .run();

    const { response, body } = await exportCsv(a.client);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("Content-Disposition")).toMatch(
      /^attachment; filename="jetward-flights-\d{4}-\d{2}-\d{2}\.csv"$/,
    );
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");

    const rows = parseCsv(body);
    expect(rows[0]).toEqual([...JETWARD_CSV_COLUMNS]);
    expect(rows.slice(1).map((row) => row[3])).toEqual(["1001", "1002", "1003", "1004"]);
    expect(rows.slice(1).every((row) => row[0] === "1")).toBe(true);
    expect(body).not.toContain("2002");
    expect(body).not.toContain("BEA-PRIVATE");
    const col = (name: string) => JETWARD_CSV_COLUMNS.indexOf(name as never);
    const [, kl1001, kl1002, kl1003] = rows as string[][];
    // Airport-local input comes back as UTC instants (Amsterdam is UTC+1 in January).
    expect(kl1001?.[col("Gate Departure (Scheduled)")]).toBe("2026-01-10T07:15:00Z");
    expect(kl1001?.[col("Gate Departure (Actual)")]).toBe("2026-01-10T07:21:00Z");
    expect(kl1001?.[col("PNR")]).toBe('AB,C"1');
    // Formula-looking cells are neutralised with a leading apostrophe in the file itself.
    expect(kl1001?.[col("Notes")]).toBe(`'${notes}`);
    expect(kl1001?.[col("Flight Reason")]).toBe("'+work");
    expect(kl1002?.[col("Canceled")]).toBe("true");
    expect(kl1003?.[col("Canceled")]).toBe("false");
    expect(kl1003?.[col("Diverted To")]).toBe("LGW");
  });

  it("round-trips through the generic importer: export, import as another user, export again", async () => {
    const a = await owner();
    expect((await csvResponse(a.client, exportInput, "csv")).status).toBe(201);
    const first = await exportCsv(a.client);

    const c = await newMember(a.client, "Cas");
    const reimport = await csvResponse(c.client, first.body, "csv");
    expect(reimport).toMatchObject({
      status: 201,
      body: { source: "csv", imported: 4, errors: [] },
    });
    const second = await exportCsv(c.client);
    expect(second.body).toBe(first.body);
    // A Flighty-marked request for a Jetward file is refused rather than mislabelled.
    expect((await csvResponse(c.client, first.body, "flighty")).status).toBe(400);
  });

  it("exports a manual flight without airline or number as blank cells, which the importer rejects", async () => {
    const { client } = await owner();
    const userId = (await client.json<{ id: string }>("/api/me")).body.id;
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO flight (id, canonical_key, operating_carrier, flight_number, dep_date,
           origin_iata, dest_iata, origin_tz, dest_tz, manual_owner_id, dep_gate_sched, arr_gate_sched,
           created_at, updated_at)
         VALUES ('manual-blank', 'manual:manual-blank', '', '', '2026-04-01', 'AMS', 'LHR',
           'Europe/Amsterdam', 'Europe/London', ?, 1775030400, 1775034000, 1, 1)`,
      ).bind(userId),
      env.DB.prepare(
        `INSERT INTO user_flight (id, user_id, flight_id, role, created_at, updated_at)
         VALUES ('manual-blank-link', ?, 'manual-blank', 'traveller', 1, 1)`,
      ).bind(userId),
    ]);
    const { body } = await exportCsv(client);
    const row = parseCsv(body)[1] as string[];
    expect(row.slice(1, 6)).toEqual(["2026-04-01", "", "", "AMS", "LHR"]);
    const fresh = await newMember(client, "Fay");
    const result = await csvResponse(fresh.client, body, "csv");
    expect(result.status).toBe(422);
    expect(result.body).toMatchObject({
      batchId: null,
      imported: 0,
      errors: [{ line: 2, message: "no airline code" }],
    });
  });
});
