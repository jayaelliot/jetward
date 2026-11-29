import { env } from "cloudflare:workers";
import { iataFromIcao, icaoFromIata } from "@jetward/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import airportRows from "../../web/public/ref/airports.json";
import { setTestDeps } from "../src/deps.ts";
import {
  buildRows,
  buildStatements,
  ImportFormatError,
  type MapDeps,
  type MappedFlight,
  mapFlightyCsv,
  planImport,
  type SharedRow,
  undoSql,
} from "../src/import/flighty.ts";
import { FakeProvider, klFlight, klState, T0 } from "./fakes.ts";
import sample from "./fixtures/flighty-sample.csv?raw";
import expected from "./fixtures/flighty-sample.expected.json";
import { db, owner, resetDb } from "./helpers.ts";

const airports = new Map(
  (airportRows as [string, string, string, string, string, number, number][]).map(
    ([iata, , , , tz, lat, lon]) => [iata, { iata, tz, lat, lon }],
  ),
);
const deps: MapDeps = { iataFromIcao, icaoFromIata, airport: (iata) => airports.get(iata) ?? null };

/** 2026-11-05 12:00 UTC: 18 of the 24 sample flights are over, 6 are ahead. */
const NOW = Date.UTC(2026, 10, 5, 12, 0) / 1000;
const NONE = { sourceIds: new Set<string>(), keys: new Set<string>() };

let n = 0;
const ids = () => `id${String(++n).padStart(6, "0")}`;

describe("Flighty mapping", () => {
  it("maps all 24 rows of the sample with the right UTC times", () => {
    const { flights, errors } = mapFlightyCsv(sample, deps);
    expect(errors).toEqual([]);
    expect(flights).toHaveLength(24);
    // Expected instants come from Python's zoneinfo, an implementation independent of ours.
    flights.forEach((f, i) => {
      const want = expected[i];
      expect(f.label).toBe(want?.label);
      expect(f.depSched).toBe(want?.depSched);
      expect(f.depAct).toBe(want?.depAct);
      if (want?.arrSched != null) expect(f.arrSched).toBe(want.arrSched);
      expect(f.arrAct).toBe(want?.arrAct);
    });
  });

  it("converts airline codes to IATA, drops leading zeros and keeps the raw row", () => {
    const { flights } = mapFlightyCsv(sample, deps);
    const f = flights[1] as MappedFlight;
    expect([f.carrierIcao, f.carrier, f.number]).toEqual(["BAW", "BA", "307"]);
    expect(f.seat).toBe("23A");
    expect(f.raw["Seat Type"]).toBe("WINDOW");
    expect(Object.keys(f.raw)).toHaveLength(33);
    expect(f.raw.Flight).toBe("0307");
  });

  it("reads quoted notes with commas and quotes, and a PNR", () => {
    const { flights } = mapFlightyCsv(sample, deps);
    const f = flights[10] as MappedFlight;
    expect(f.notes).toBe('Window seat, "left side", good view');
    expect(f.pnr).toBe("QX7P2M");
  });

  it("takes the earlier instant for the repeated hour (Amsterdam, 25 Oct 2026 02:30)", () => {
    const { flights } = mapFlightyCsv(sample, deps);
    const f = flights[15] as MappedFlight;
    expect(f.label).toBe("KLM 642 AMS-DXB 2026-10-25");
    expect(f.depSched).toBe(Date.UTC(2026, 9, 25, 0, 30) / 1000); // CEST, not CET
  });

  it("estimates a missing arrival from the distance and says so", () => {
    const { flights } = mapFlightyCsv(sample, deps);
    const f = flights[16] as MappedFlight;
    expect(f.arrivalEstimated).toBe(true);
    expect(f.arrSched - f.depSched).toBeGreaterThan(5 * 3600);
    expect(f.arrSched - f.depSched).toBeLessThan(9 * 3600);
    expect(flights.filter((x) => x.arrivalEstimated)).toHaveLength(1);
  });

  it("reports row errors in plain words and keeps the good rows", () => {
    const head = sample.split("\n")[0] as string;
    const cols = head.split(",");
    const row = (over: Record<string, string>) =>
      cols
        .map((c) => {
          const v = over[c] ?? "";
          return /[,"]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v;
        })
        .join(",");
    const ok = {
      Date: "2026-02-02",
      Airline: "KLM",
      Flight: "1001",
      From: "AMS",
      To: "LHR",
      Canceled: "false",
      "Gate Departure (Scheduled)": "2026-02-02T08:00",
      "Gate Arrival (Scheduled)": "2026-02-02T08:10",
    };
    const csv = [
      head,
      row(ok),
      row({ ...ok, Airline: "QQQ" }),
      row({ ...ok, From: "QQQ" }),
      row({ ...ok, Date: "2026-13-40" }),
      row({ ...ok, "Gate Departure (Scheduled)": "2026-03-29T02:30" }), // never happened
      row({ ...ok, "Gate Arrival (Scheduled)": "2026-02-02T06:00" }),
      row({ ...ok, "Gate Departure (Scheduled)": "" }),
      row({ ...ok, "Gate Departure (Scheduled)": "yesterday" }),
      row({ ...ok, Flight: "" }),
    ].join("\r\n");
    const { flights, errors } = mapFlightyCsv(csv, deps);
    expect(flights).toHaveLength(1);
    expect(errors.map((e) => [e.line, e.message])).toEqual([
      [3, "airline code QQQ is not in our airline list"],
      [4, "airport QQQ is not in our airport list"],
      [5, "the date is missing or not YYYY-MM-DD"],
      [
        6,
        "scheduled departure: 2026-03-29T02:30 never happened at the airport (clocks skipped forward)",
      ],
      [7, "the arrival is not after the departure"],
      [8, "no departure time"],
      [9, 'scheduled departure: "yesterday" is not a date and time'],
      [10, "no usable flight number"],
    ]);
  });

  it("reads a file with a BOM and CRLF, and refuses something that is not an export", () => {
    const crlf = `﻿${sample.replaceAll("\n", "\r\n")}`;
    expect(mapFlightyCsv(crlf, deps).flights).toHaveLength(24);
    expect(() => mapFlightyCsv("a,b\n1,2\n", deps)).toThrow(ImportFormatError);
    expect(() => mapFlightyCsv("", deps)).toThrow(/empty/);
  });
});

describe("implausible block times are warned about, never dropped", () => {
  const head = sample.split("\n")[0] as string;
  const cols = head.split(",");
  const csvOf = (...rows: Record<string, string>[]) =>
    [
      head,
      ...rows.map((r) =>
        cols
          .map((c) => {
            const v = r[c] ?? "";
            return /[,"]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v;
          })
          .join(","),
      ),
    ].join("\r\n");
  const leg = (from: string, to: string, dep: string, arr: string, date = dep.slice(0, 10)) => ({
    Date: date,
    Airline: "KLM",
    Flight: "1001",
    From: from,
    To: to,
    Canceled: "false",
    "Gate Departure (Scheduled)": dep,
    "Gate Arrival (Scheduled)": arr,
  });

  it("warns about AMS-AUH in 25 minutes and keeps the flight", () => {
    // 10:00 CET = 09:00Z; 13:25 in Abu Dhabi (UTC+4) = 09:25Z.
    const r = mapFlightyCsv(csvOf(leg("AMS", "AUH", "2026-11-04T10:00", "2026-11-04T13:25")), deps);
    expect(r.errors).toEqual([]);
    expect(r.flights).toHaveLength(1);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]?.line).toBe(2);
    expect(r.warnings[0]?.label).toBe("KLM 1001 AMS-AUH 2026-11-04");
    expect(r.warnings[0]?.message).toMatch(/25 min/);
    expect(r.warnings[0]?.message).toMatch(/short/);
  });

  it("warns about AMS-AUH in 20 hours", () => {
    // 09:00Z + 20 h = 05:00Z next day = 09:00 in Abu Dhabi.
    const r = mapFlightyCsv(csvOf(leg("AMS", "AUH", "2026-11-04T10:00", "2026-11-05T09:00")), deps);
    expect(r.flights).toHaveLength(1);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]?.message).toMatch(/20 h/);
    expect(r.warnings[0]?.message).toMatch(/long/);
  });

  it("stays quiet for a normal long-haul and for short hops", () => {
    const r = mapFlightyCsv(
      csvOf(
        leg("AMS", "AUH", "2026-11-04T10:00", "2026-11-04T19:30"), // 6 h 30
        leg("AMS", "LHR", "2026-11-04T08:00", "2026-11-04T08:10"), // 1 h 10
        leg("AMS", "RTM", "2026-11-04T08:00", "2026-11-04T08:30"), // ~50 km in 30 min
      ),
      deps,
    );
    expect(r.errors).toEqual([]);
    expect(r.flights).toHaveLength(3);
    expect(r.warnings).toEqual([]);
  });

  it("raises no warnings for the sample export", () => {
    expect(mapFlightyCsv(sample, deps).warnings).toEqual([]);
  });
});

describe("dedupe and sorting into past and upcoming", () => {
  const { flights } = mapFlightyCsv(sample, deps);

  it("sorts 18 past flights and 6 upcoming ones", () => {
    const plan = planImport(flights, NONE, NOW);
    expect(plan.skipped).toEqual([]);
    expect(plan.entries.filter((e) => e.kind === "past")).toHaveLength(18);
    expect(plan.entries.filter((e) => e.kind === "upcoming")).toHaveLength(6);
  });

  it("skips what was imported before (Flighty id) and what is already in the log (key)", () => {
    const first = flights[0] as MappedFlight;
    const second = flights[1] as MappedFlight;
    const plan = planImport(
      flights,
      {
        sourceIds: new Set([first.sourceId as string]),
        keys: new Set(["BA307-2026-01-14-LHR"]),
      },
      NOW,
    );
    expect(plan.skipped.map((s) => [s.label, s.reason])).toEqual([
      [first.label, "already_imported"],
      [second.label, "already_in_log"],
    ]);
    expect(plan.entries).toHaveLength(22);
  });

  it("dedupes within the file on the Flighty id, else on date + airline + number + origin", () => {
    const a = flights[0] as MappedFlight;
    const noId = { ...flights[17], sourceId: null } as MappedFlight;
    const plan = planImport(
      [a, { ...a, line: 90 }, noId, { ...noId, line: 91 }, { ...a, sourceId: "other", line: 92 }],
      NONE,
      NOW,
    );
    expect(plan.entries).toHaveLength(3); // a, noId, and the same flight under another id
    expect(plan.skipped.map((s) => [s.line, s.reason])).toEqual([
      [90, "repeated_in_file"],
      [91, "repeated_in_file"],
    ]);
  });
});

describe("airline column holding an IATA code", () => {
  const head = sample.split("\n")[0] as string;
  const rowFor = (airline: string) =>
    head
      .split(",")
      .map((c) => {
        const v: Record<string, string> = {
          Date: "2026-02-02",
          Airline: airline,
          Flight: "2538",
          From: "AMS",
          To: "LHR",
          Canceled: "false",
          "Gate Departure (Scheduled)": "2026-02-02T08:00",
          "Gate Arrival (Scheduled)": "2026-02-02T08:10",
        };
        return v[c] ?? "";
      })
      .join(",");
  const written = (airline: string) => {
    const { flights, errors } = mapFlightyCsv(`${head}\n${rowFor(airline)}`, deps);
    expect(errors).toEqual([]);
    const plan = planImport(flights, NONE, NOW);
    const set = buildRows(plan.entries, {
      batchId: "b",
      userId: "u",
      now: NOW,
      newId: ids,
      shared: new Map(),
    });
    return set.flights[0] as Record<string, unknown>;
  };

  it("turns an IATA code into the ICAO code and a real callsign", () => {
    const r = written("FR");
    expect([r.airline_icao, r.callsign, r.operating_carrier]).toEqual(["RYR", "RYR2538", "FR"]);
  });

  it("leaves an ICAO code as it was", () => {
    const r = written("RYR");
    expect([r.airline_icao, r.callsign, r.operating_carrier]).toEqual(["RYR", "RYR2538", "FR"]);
  });

  it("stores no ICAO code and no callsign for an IATA code we cannot map", () => {
    const r = written("Q0");
    expect([r.airline_icao, r.callsign, r.operating_carrier]).toEqual([null, null, "Q0"]);
  });
});

describe("rows written", () => {
  const { flights } = mapFlightyCsv(sample, deps);
  const plan = planImport(flights, NONE, NOW);
  const set = buildRows(plan.entries, {
    batchId: "batch1",
    userId: "user1",
    now: NOW,
    newId: ids,
    shared: new Map(),
  });

  it("makes private completed flights for past ones and shared tracked flights for upcoming", () => {
    expect(set.stats).toEqual({ past: 18, upcoming: 6, linkedToShared: 0 });
    expect(set.links).toHaveLength(24);
    const past = set.flights.filter((r) => r.manual_owner_id === "user1");
    expect(past).toHaveLength(18);
    for (const r of past) {
      expect(String(r.canonical_key)).toMatch(/^manual:/);
      expect(r.status).toBe("arrived");
      expect(r.next_poll_at ?? null).toBeNull();
    }
    const up = set.flights.filter((r) => r.manual_owner_id == null);
    expect(up).toHaveLength(6);
    expect(up.map((r) => r.canonical_key)).toContain("KL605-2026-11-20-AMS");
    // Far-future flight: first poll at T-24h, as after an add.
    const klm = up.find((r) => r.canonical_key === "KL605-2026-11-20-AMS");
    expect(klm?.next_poll_at).toBe((klm?.dep_gate_sched as number) - 24 * 3600);
    expect(klm?.dep_gate_first).toBe(klm?.dep_gate_sched);
    expect(klm?.last_polled_at ?? null).toBeNull();
  });

  it("keeps the raw row and the Flighty id on each link", () => {
    const link = set.links[1];
    expect(link?.import_batch_id).toBe("batch1");
    expect(link?.import_source_id).toBe(flights[1]?.sourceId);
    expect(JSON.parse(link?.import_raw_json as string).Flight).toBe("0307");
    expect(link?.seat).toBe("23A");
  });

  it("links an upcoming flight to an existing shared row instead of creating a second one", () => {
    const up = plan.entries.filter((e) => e.kind === "upcoming");
    const shared = new Map<string, SharedRow>([
      [
        "KL605-2026-11-20-AMS",
        {
          id: "sharedA",
          canonical_key: "KL605-2026-11-20-AMS",
          status: "scheduled",
          origin_iata: "AMS",
          dest_iata: "DXB",
          origin_tz: "Europe/Amsterdam",
          dest_tz: "Asia/Dubai",
          dep_gate_first: 1000,
          dep_gate_sched: 1000,
          dep_gate_est: null,
          dep_gate_act: null,
          arr_gate_first: 2000,
          arr_gate_sched: 2000,
          arr_gate_est: null,
          arr_gate_act: null,
          dep_rwy_sched: null,
          dep_rwy_est: null,
          dep_rwy_act: null,
          arr_rwy_sched: null,
          arr_rwy_est: null,
          arr_rwy_act: null,
          tail: null,
          aircraft_type: null,
          next_poll_at: null,
          next_adsb_at: null,
          last_polled_at: null,
          inbound_checked_at: null,
          notified_json: null,
        },
      ],
    ]);
    const s2 = buildRows(up, { batchId: "b", userId: "u", now: NOW, newId: ids, shared });
    expect(s2.stats).toMatchObject({ upcoming: 5, linkedToShared: 1 });
    expect(s2.links.some((l) => l.flight_id === "sharedA")).toBe(true);
    expect(s2.reschedules.map((r) => r.id)).toEqual(["sharedA"]); // it had no poll scheduled
    expect(s2.flights.some((r) => r.canonical_key === "KL605-2026-11-20-AMS")).toBe(false);
  });
});

describe("writing to D1: the same rows as the add-flight path, user isolation, undo", () => {
  beforeEach(async () => {
    await resetDb();
  });
  afterEach(() => setTestDeps({}));

  const apply = async (userId: string, batchId: string, csv = sample) => {
    const { flights } = mapFlightyCsv(csv, deps);
    const entries = planImport(flights, NONE, NOW).entries;
    // Like the script: upcoming flights another user already tracks are linked, not duplicated.
    const rows = (await env.DB.prepare("SELECT * FROM flight WHERE manual_owner_id IS NULL").all())
      .results as unknown as SharedRow[];
    const shared = new Map(rows.map((r) => [r.canonical_key, r]));
    const set = buildRows(entries, { batchId, userId, now: NOW, newId: ids, shared });
    // One batch, like the file wrangler runs.
    await env.DB.batch(
      buildStatements(set, { batchId, userId, now: NOW }).map((s) => env.DB.prepare(s)),
    );
    return set;
  };

  it("stores every row, and the sync feed returns them for that user only", async () => {
    const { client } = await owner();
    const me = (await client.json<{ id: string }>("/api/me")).body.id;
    await apply(me, "batchA");
    const batch = await db().first<{ source: string; row_count: number }>(
      "SELECT source, row_count FROM import_batch WHERE id = 'batchA'",
    );
    expect(batch).toEqual({ source: "flighty", row_count: 24 });
    const sync = await client.json<{
      flights: { label: string; manual: boolean; state: { status: string } }[];
    }>("/api/sync");
    expect(sync.body.flights).toHaveLength(24);
    expect(sync.body.flights.filter((f) => f.manual)).toHaveLength(18);
    expect(sync.body.flights.find((f) => f.label === "KL 605")?.state.status).toBe("scheduled");
  });

  it("an upcoming imported flight gets the same initial schedule as the add path", async () => {
    // The add path (lookup + add) for a flight with only gate times and no tail.
    const provider = new FakeProvider();
    provider.state = klState({
      times: {
        gateDep: { scheduled: T0 },
        gateArr: { scheduled: T0 + 5100 },
        rwyDep: {},
        rwyArr: {},
      },
      aircraftType: null,
      tail: null,
    });
    setTestDeps({ provider });
    const { client } = await owner();
    const me = (await client.json<{ id: string }>("/api/me")).body.id;
    const look = await client.json<{ candidates: { id: string }[] }>("/api/flights/lookup", {
      query: "KL1521",
      date: "2026-12-03",
    });
    await client.json("/api/flights", {
      flightId: look.body.candidates[0]?.id,
      role: "traveller",
    });
    const viaAdd = (await db().first<Record<string, unknown>>("SELECT * FROM flight")) ?? {};
    await env.DB.prepare("DELETE FROM user_flight").run();
    await env.DB.prepare("DELETE FROM flight").run();

    // The same flight through the import rows.
    const p = klFlight(provider.state);
    const f = {
      line: 2,
      label: "KLM 1521 AMS-LHR 2026-12-03",
      sourceId: "src-1",
      carrier: "KL",
      carrierIcao: "KLM",
      number: "1521",
      depDate: "2026-12-03",
      origin: { iata: "AMS", tz: p.origin.tz, lat: p.origin.lat, lon: p.origin.lon },
      dest: { iata: "LHR", tz: p.dest.tz, lat: p.dest.lat, lon: p.dest.lon },
      distanceKm: 370,
      depSched: T0,
      depAct: null,
      arrSched: T0 + 5100,
      arrAct: null,
      rwyDepSched: null,
      rwyDepAct: null,
      rwyArrSched: null,
      rwyArrAct: null,
      depTerminal: null,
      depGate: null,
      arrTerminal: null,
      arrGate: null,
      aircraftType: null,
      tail: null,
      seat: null,
      cabin: null,
      reason: null,
      notes: null,
      pnr: null,
      cancelled: false,
      divertedTo: null,
      arrivalEstimated: false,
      raw: {},
    } as MappedFlight;
    const set = buildRows([{ kind: "upcoming", flight: f }], {
      batchId: "b1",
      userId: me,
      now: T0 - 30 * 86400,
      newId: ids,
      shared: new Map(),
    });
    await env.DB.batch(
      buildStatements(set, { batchId: "b1", userId: me, now: T0 - 30 * 86400 }).map((s) =>
        env.DB.prepare(s),
      ),
    );
    const viaImport = (await db().first<Record<string, unknown>>("SELECT * FROM flight")) ?? {};

    const filled = (r: Record<string, unknown>) =>
      Object.keys(r)
        .filter((k) => r[k] != null)
        .sort();
    const onlyAdd = filled(viaAdd).filter((k) => !filled(viaImport).includes(k));
    const onlyImport = filled(viaImport).filter((k) => !filled(viaAdd).includes(k));
    // Deliberate: an import has not been polled, so there is no poll time, and the add path's
    // provider lookup doesn't know the callsign from a number alone.
    expect(onlyAdd).toEqual(["last_polled_at"]);
    expect(onlyImport).toEqual([]);
    for (const k of filled(viaImport).filter(
      (k) =>
        ![
          "id",
          "created_at",
          "updated_at",
          "next_poll_at",
          "next_adsb_at",
          "notified_json",
        ].includes(k),
    )) {
      expect(viaImport[k], k).toEqual(viaAdd[k]);
    }
    expect(viaImport.next_poll_at).toBe(T0 - 24 * 3600);
    expect(viaImport.next_adsb_at).toBe(viaAdd.next_adsb_at);
    expect(JSON.parse(viaImport.notified_json as string)).toEqual(
      JSON.parse(viaAdd.notified_json as string),
    );
  });

  it("undo removes one batch's links and private flights, and nobody else's", async () => {
    const a = await owner();
    const meA = (await a.client.json<{ id: string }>("/api/me")).body.id;
    await apply(meA, "batchA");
    // A second user with their own small import.
    const inv = await a.client.json<{ url: string }>("/api/admin/invites", { kind: "signup" });
    const { claim } = await import("./helpers.ts");
    const b = await claim(inv.body.url, "Bea");
    const meB = (await b.client.json<{ id: string }>("/api/me")).body.id;
    await apply(meB, "batchB");

    await env.DB.batch(
      undoSql("batchA")
        .split(/;\s*/)
        .filter(Boolean)
        .map((s) => env.DB.prepare(s)),
    );

    const count = async (u: string) =>
      (await db().first<{ n: number }>("SELECT COUNT(*) n FROM user_flight WHERE user_id = ?", u))
        ?.n;
    expect(await count(meA)).toBe(0);
    expect(await count(meB)).toBe(24);
    const manual = await db().first<{ n: number }>(
      "SELECT COUNT(*) n FROM flight WHERE manual_owner_id = ?",
      meA,
    );
    expect(manual?.n).toBe(0);
    const undone = await db().first<{ undone_at: number | null }>(
      "SELECT undone_at FROM import_batch WHERE id = 'batchA'",
    );
    expect(undone?.undone_at).not.toBeNull();
    // User B's view is untouched.
    const sync = await b.client.json<{ flights: unknown[] }>("/api/sync");
    expect(sync.body.flights).toHaveLength(24);
  });

  it("the import is refused by the unique Flighty-id index when run twice", async () => {
    const { client } = await owner();
    const me = (await client.json<{ id: string }>("/api/me")).body.id;
    await apply(me, "batchA");
    await expect(apply(me, "batchB")).rejects.toThrow();
  });
});
