import { describe, expect, it } from "vitest";
import {
  createAeroDataBox,
  parseAdbTime,
  splitFlightNumber,
} from "../../src/provider/aerodatabox.ts";
import type { ProviderResult } from "../../src/provider/types.ts";
import arrivedBelt from "./fixtures/arrived-belt.json";
import byRegistration from "./fixtures/by-registration.json";
import cancelled from "./fixtures/cancelled.json";
import codeshare from "./fixtures/codeshare.json";
import delayedDeparted from "./fixtures/delayed-departed.json";
import diverted from "./fixtures/diverted.json";
import landedRunwayOnly from "./fixtures/landed-runway-only.json";
import multiLeg from "./fixtures/multi-leg.json";
import notFound204 from "./fixtures/not-found-204.json";
import notFound404 from "./fixtures/not-found-404.json";
import quota429 from "./fixtures/quota-429.json";
import rateLimited429 from "./fixtures/rate-limited-429.json";
import scheduleOnly from "./fixtures/schedule-only.json";
import scheduled from "./fixtures/scheduled.json";

interface Fixture {
  _note: string;
  http: { status: number };
  body: unknown;
}

const KEY = "test-key-SECRET-123";
const epoch = (iso: string) => Date.parse(iso) / 1000;

function setup(fx: Fixture | Fixture[]) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const queue = Array.isArray(fx) ? [...fx] : [fx];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), headers: { ...(init?.headers as Record<string, string>) } });
    const f = queue.length > 1 ? (queue.shift() as Fixture) : (queue[0] as Fixture);
    const text = f.body === null ? "" : JSON.stringify(f.body);
    return new Response(f.http.status === 204 ? null : text, { status: f.http.status });
  }) as typeof fetch;
  const adb = createAeroDataBox({ apiKey: KEY, fetchFn, userAgent: "Jetward/test" });
  return { adb, calls };
}

function must<T>(r: ProviderResult<T>): Extract<ProviderResult<T>, { ok: true }> {
  if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
  return r;
}

describe("fixtures are labelled synthetic", () => {
  it("every fixture carries a _note", () => {
    for (const f of [
      scheduled,
      scheduleOnly,
      delayedDeparted,
      arrivedBelt,
      landedRunwayOnly,
      codeshare,
      cancelled,
      diverted,
      notFound204,
      notFound404,
      rateLimited429,
      quota429,
      multiLeg,
      byRegistration,
    ]) {
      expect((f as Fixture)._note).toMatch(/SYNTHETIC/);
    }
  });
});

describe("helpers", () => {
  it("parses AeroDataBox time strings", () => {
    expect(parseAdbTime("2026-12-01 07:30Z")).toBe(epoch("2026-12-01T07:30:00Z"));
    expect(parseAdbTime("2026-12-01T08:30+01:00")).toBe(epoch("2026-12-01T07:30:00Z"));
    expect(parseAdbTime("2026-12-01 08:30:15-05:00")).toBe(epoch("2026-12-01T13:30:15Z"));
    expect(parseAdbTime("garbage")).toBeNull();
    expect(parseAdbTime(null)).toBeNull();
  });
  it("splits flight numbers", () => {
    expect(splitFlightNumber("KL 1001")).toEqual({ carrier: "KL", number: "1001" });
    expect(splitFlightNumber("U2 0123")).toEqual({ carrier: "U2", number: "123" });
    expect(splitFlightNumber("dl9876")).toEqual({ carrier: "DL", number: "9876" });
    expect(splitFlightNumber("")).toBeNull();
  });
});

describe("lookup request", () => {
  it("builds the Flight Status request and keeps the key out of the endpoint and raw", async () => {
    const { adb, calls } = setup(scheduled as Fixture);
    const r = must(await adb.lookup("kl", "1001", "2026-12-01"));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(
      "https://aerodatabox.p.rapidapi.com/flights/number/KL1001/2026-12-01?dateLocalRole=Departure",
    );
    expect(calls[0]?.headers["X-RapidAPI-Key"]).toBe(KEY);
    expect(calls[0]?.headers["X-RapidAPI-Host"]).toBe("aerodatabox.p.rapidapi.com");
    expect(r.endpoint).toBe("/flights/number/KL1001/2026-12-01?dateLocalRole=Departure");
    expect(r.endpoint).not.toContain(KEY);
    expect(r.raw).not.toContain(KEY);
    expect(r.units).toBe(2);
    expect(r.status).toBe(200);
    expect(adb.unitCost).toEqual({ lookup: 2, byRegistration: 2 });
  });

  it("rejects a malformed date without calling the API", async () => {
    const { adb, calls } = setup(scheduled as Fixture);
    const r = await adb.lookup("KL", "1001", "01-12-2026");
    expect(r).toMatchObject({ ok: false, error: "bad_request", units: 0 });
    expect(calls).toHaveLength(0);
  });
});

describe("lookup mapping", () => {
  it("maps a normal scheduled flight with a live estimate", async () => {
    const { adb } = setup(scheduled as Fixture);
    const [f] = must(await adb.lookup("KL", "1001", "2026-12-01")).data;
    expect(f).toBeDefined();
    if (!f) return;
    expect(f.operatingCarrier).toBe("KL");
    expect(f.flightNumber).toBe("1001");
    expect(f.airlineIcao).toBe("KLM");
    expect(f.callsign).toBe("KLM1001");
    expect(f.marketedAs).toBeNull();
    expect(f.depDate).toBe("2026-12-01");
    expect(f.origin).toEqual({
      iata: "AMS",
      icao: "EHAM",
      name: "Amsterdam, Amsterdam Airport Schiphol",
      tz: "Europe/Amsterdam",
      lat: 52.3086,
      lon: 4.76389,
    });
    expect(f.dest.iata).toBe("LHR");
    expect(f.dest.tz).toBe("Europe/London");
    expect(f.distanceKm).toBe(370.4);
    expect(f.divertedTo).toBeNull();
    expect(f.state.status).toBe("scheduled");
    expect(f.state.times.gateDep).toEqual({
      scheduled: epoch("2026-12-01T07:30:00Z"),
      estimated: epoch("2026-12-01T07:40:00Z"),
    });
    expect(f.state.times.gateArr).toEqual({
      scheduled: epoch("2026-12-01T08:45:00Z"),
      estimated: epoch("2026-12-01T08:55:00Z"),
    });
    expect(f.state.times.rwyDep).toEqual({});
    expect(f.state.times.gateDep).not.toHaveProperty("firstSeen");
    expect(f.state.depTerminal).toBe("1");
    expect(f.state.depGate).toBe("D07");
    expect(f.state.arrTerminal).toBe("4");
    expect(f.state.arrGate).toBeNull();
    expect(f.state.arrBelt).toBeNull();
    expect(f.state.aircraftType).toBe("Embraer 190");
    expect(f.state.tail).toBe("PH-EXA");
  });

  it("does not turn a schedule-only revised time into an estimate", async () => {
    const { adb } = setup(scheduleOnly as Fixture);
    const [f] = must(await adb.lookup("KL", "1001", "2026-12-01")).data;
    expect(f?.state.status).toBe("scheduled");
    expect(f?.state.times.gateDep).toEqual({ scheduled: epoch("2026-12-01T07:30:00Z") });
    expect(f?.state.times.gateArr).toEqual({ scheduled: epoch("2026-12-01T08:45:00Z") });
  });

  it("maps a delayed, departed flight: gate and runway actuals, arrival estimate", async () => {
    const { adb } = setup(delayedDeparted as Fixture);
    const [f] = must(await adb.lookup("KL", "641", "2026-12-01")).data;
    expect(f?.state.status).toBe("departed");
    expect(f?.state.times.gateDep).toEqual({
      scheduled: epoch("2026-12-01T09:00:00Z"),
      actual: epoch("2026-12-01T09:25:00Z"),
    });
    expect(f?.state.times.rwyDep).toEqual({ actual: epoch("2026-12-01T09:41:00Z") });
    expect(f?.state.times.gateArr).toEqual({
      scheduled: epoch("2026-12-01T17:50:00Z"),
      estimated: epoch("2026-12-01T18:12:00Z"),
    });
    expect(f?.state.times.rwyArr).toEqual({});
    expect(f?.origin.tz).toBe("Europe/Amsterdam");
    expect(f?.dest.tz).toBe("America/New_York");
    expect(f?.state.depGate).toBe("F04");
  });

  it("maps an arrived flight with gate arrival, runway touchdown, gate and belt", async () => {
    const { adb } = setup(arrivedBelt as Fixture);
    const [f] = must(await adb.lookup("KL", "641", "2026-12-01")).data;
    expect(f?.state.status).toBe("arrived");
    expect(f?.state.times.gateArr).toEqual({
      scheduled: epoch("2026-12-01T17:50:00Z"),
      actual: epoch("2026-12-01T18:05:00Z"),
    });
    expect(f?.state.times.rwyArr).toEqual({ actual: epoch("2026-12-01T17:58:00Z") });
    expect(f?.state.arrGate).toBe("B31");
    expect(f?.state.arrBelt).toBe("7");
    expect(f?.state.arrTerminal).toBe("4");
  });

  it("calls an Arrived flight landed when only a runway time is known", async () => {
    const { adb } = setup(landedRunwayOnly as Fixture);
    const [f] = must(await adb.lookup("KL", "641", "2026-12-01")).data;
    expect(f?.state.status).toBe("landed");
    expect(f?.state.times.gateArr).toEqual({ scheduled: epoch("2026-12-01T17:50:00Z") });
    expect(f?.state.times.rwyArr).toEqual({ actual: epoch("2026-12-01T17:58:00Z") });
    expect(f?.state.times.rwyDep).toEqual({ actual: epoch("2026-12-01T09:41:00Z") });
    expect(f?.state.times.gateDep).toEqual({ scheduled: epoch("2026-12-01T09:00:00Z") });
  });

  it("marks a codeshare query with marketedAs and the operator's ICAO prefix", async () => {
    const { adb, calls } = setup(codeshare as Fixture);
    const [f] = must(await adb.lookup("DL", "9876", "2026-12-01")).data;
    expect(calls[0]?.url).toContain("/flights/number/DL9876/");
    expect(f?.marketedAs).toEqual({ carrier: "DL", number: "9876" });
    expect(f?.airlineIcao).toBe("KLM");
    expect(f?.callsign).toBe("KLM1001");
    expect(f?.state.status).toBe("scheduled");
  });

  it("maps cancelled: no estimate or actual, only the schedule", async () => {
    const { adb } = setup(cancelled as Fixture);
    const [f] = must(await adb.lookup("KL", "1001", "2026-12-01")).data;
    expect(f?.state.status).toBe("cancelled");
    expect(f?.state.times.gateDep).toEqual({ scheduled: epoch("2026-12-01T07:30:00Z") });
    expect(f?.state.times.gateArr).toEqual({ scheduled: epoch("2026-12-01T08:45:00Z") });
  });

  it("maps diverted: departure actuals kept, no arrival estimate, divertedTo unknown", async () => {
    const { adb } = setup(diverted as Fixture);
    const [f] = must(await adb.lookup("KL", "1001", "2026-12-01")).data;
    expect(f?.state.status).toBe("diverted");
    expect(f?.divertedTo).toBeNull();
    expect(f?.state.times.gateDep).toEqual({
      scheduled: epoch("2026-12-01T07:30:00Z"),
      actual: epoch("2026-12-01T07:44:00Z"),
    });
    expect(f?.state.times.rwyDep).toEqual({ actual: epoch("2026-12-01T07:52:00Z") });
    expect(f?.state.times.gateArr).toEqual({ scheduled: epoch("2026-12-01T08:45:00Z") });
  });

  it("returns every leg of a multi-leg number, in departure order", async () => {
    const { adb } = setup(multiLeg as Fixture);
    const legs = must(await adb.lookup("WN", "1234", "2026-12-01")).data;
    expect(legs.map((l) => `${l.origin.iata}-${l.dest.iata}`)).toEqual(["DAL-HOU", "HOU-MSY"]);
    expect(legs.every((l) => l.flightNumber === "1234" && l.depDate === "2026-12-01")).toBe(true);
    expect(legs[0]?.origin.tz).toBe("America/Chicago");
    expect(legs[0]?.state.tail).toBe("N8601C");
  });
});

describe("error mapping", () => {
  const cases: [string, Fixture, string, number][] = [
    ["204 -> not_found", notFound204 as Fixture, "not_found", 2],
    ["404 -> not_found", notFound404 as Fixture, "not_found", 2],
    ["429 -> rate_limited", rateLimited429 as Fixture, "rate_limited", 0],
    ["429 monthly quota -> quota", quota429 as Fixture, "quota", 0],
    [
      "401 -> auth",
      { _note: "SYNTHETIC", http: { status: 401 }, body: { message: "Invalid API key" } },
      "auth",
      0,
    ],
    [
      "403 -> auth",
      { _note: "SYNTHETIC", http: { status: 403 }, body: { message: "not subscribed" } },
      "auth",
      0,
    ],
    [
      "400 -> bad_request",
      { _note: "SYNTHETIC", http: { status: 400 }, body: { message: "bad" } },
      "bad_request",
      0,
    ],
    [
      "503 -> server",
      { _note: "SYNTHETIC", http: { status: 503 }, body: { message: "down" } },
      "server",
      0,
    ],
    [
      "200 empty list -> not_found",
      { _note: "SYNTHETIC", http: { status: 200 }, body: [] },
      "not_found",
      2,
    ],
  ];
  for (const [name, fx, error, units] of cases) {
    it(name, async () => {
      const { adb, calls } = setup(fx);
      const r = await adb.lookup("KL", "1001", "2026-12-01");
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error).toBe(error);
      expect(r.units).toBe(units);
      expect(r.status).toBe(fx.http.status);
      expect(r.endpoint).not.toContain(KEY);
      expect(r.raw ?? "").not.toContain(KEY);
      expect(calls).toHaveLength(1); // no retries, 4xx or otherwise
    });
  }

  it("fetch throw -> network", async () => {
    const adb = createAeroDataBox({
      apiKey: KEY,
      fetchFn: (async () => {
        throw new TypeError("boom");
      }) as typeof fetch,
    });
    const r = await adb.lookup("KL", "1001", "2026-12-01");
    expect(r).toMatchObject({ ok: false, error: "network", status: null, units: 0, raw: null });
  });

  it("non-JSON 200 -> server", async () => {
    const adb = createAeroDataBox({
      apiKey: KEY,
      fetchFn: (async () => new Response("<html>oops</html>", { status: 200 })) as typeof fetch,
    });
    expect(await adb.lookup("KL", "1001", "2026-12-01")).toMatchObject({
      ok: false,
      error: "server",
    });
  });
});

describe("byRegistration", () => {
  it("queries the single-day endpoint per UTC date and returns window-overlapping legs, operator preferred", async () => {
    const { adb, calls } = setup(byRegistration as Fixture);
    // Morning window 03:00-08:00Z: covers the inbound arrival (06:12Z) and our own 07:30Z departure.
    const from = epoch("2026-12-01T03:00:00Z");
    const to = epoch("2026-12-01T08:00:00Z");
    const r = must(await adb.byRegistration("ph-exa", from, to));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://aerodatabox.p.rapidapi.com/flights/reg/PH-EXA/2026-12-01");
    expect(r.endpoint).toBe("/flights/reg/PH-EXA/2026-12-01");
    expect(r.units).toBe(2);
    expect(r.data.map((f) => `${f.operatingCarrier}${f.flightNumber}`)).toEqual([
      "KL1000",
      "KL1001",
    ]);
    const inbound = r.data[0];
    expect(inbound?.marketedAs).toBeNull(); // codeshare duplicate DL9870 dropped
    expect(inbound?.state.status).toBe("arrived");
    expect(inbound?.origin.iata).toBe("LHR");
    expect(inbound?.dest.iata).toBe("AMS");
    expect(inbound?.state.times.gateArr.actual).toBe(epoch("2026-12-01T06:12:00Z"));
    expect(inbound?.state.times.rwyArr.actual).toBe(epoch("2026-12-01T06:05:00Z"));
    expect(inbound?.state.times.rwyDep.actual).toBe(epoch("2026-12-01T04:49:00Z"));
    expect(inbound?.state.tail).toBe("PH-EXA");
    expect(r.data[1]?.state.status).toBe("scheduled"); // Boarding
  });

  it("excludes legs outside the window", async () => {
    const { adb } = setup(byRegistration as Fixture);
    const r = must(
      await adb.byRegistration(
        "PH-EXA",
        epoch("2026-12-01T18:00:00Z"),
        epoch("2026-12-01T23:00:00Z"),
      ),
    );
    expect(r.data.map((f) => f.flightNumber)).toEqual(["1002"]);
  });

  it("is not_found when nothing overlaps the window", async () => {
    const { adb } = setup(byRegistration as Fixture);
    const r = await adb.byRegistration(
      "PH-EXA",
      epoch("2026-12-01T10:00:00Z"),
      epoch("2026-12-01T12:00:00Z"),
    );
    expect(r).toMatchObject({ ok: false, error: "not_found" });
  });

  it("queries each UTC date a window touches and sums units", async () => {
    const { adb, calls } = setup(byRegistration as Fixture);
    const r = must(
      await adb.byRegistration(
        "PH-EXA",
        epoch("2026-11-30T23:00:00Z"),
        epoch("2026-12-01T08:00:00Z"),
      ),
    );
    expect(calls.map((c) => c.url.split("/").pop())).toEqual(["2026-11-30", "2026-12-01"]);
    expect(r.units).toBe(4);
    expect(r.data.map((f) => f.flightNumber)).toEqual(["1000", "1001"]); // duplicates across days are merged
  });

  it("rejects an inverted or oversized window without calling the API", async () => {
    const { adb, calls } = setup(byRegistration as Fixture);
    expect(await adb.byRegistration("PH-EXA", 200, 100)).toMatchObject({
      ok: false,
      error: "bad_request",
    });
    expect(await adb.byRegistration("PH-EXA", 0, 10 * 86400)).toMatchObject({
      ok: false,
      error: "bad_request",
    });
    expect(calls).toHaveLength(0);
  });

  it("propagates API errors (429 -> rate_limited) with no retry", async () => {
    const { adb, calls } = setup(rateLimited429 as Fixture);
    const r = await adb.byRegistration(
      "PH-EXA",
      epoch("2026-12-01T03:00:00Z"),
      epoch("2026-12-01T08:00:00Z"),
    );
    expect(r).toMatchObject({ ok: false, error: "rate_limited", units: 0 });
    expect(calls).toHaveLength(1);
  });
});
