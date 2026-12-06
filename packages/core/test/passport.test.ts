import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CONFIG } from "../src/config.ts";
import { distanceKm } from "../src/geo.ts";
import {
  type AirportRow,
  airportLookupFromRows,
  arcWidthPx,
  computePassport,
  countedLegs,
  type PassportFlight,
} from "../src/passport.ts";
import { REGION_COUNTRIES, regionOfCountry } from "../src/regions.ts";
import { encodeTrack } from "../src/track.ts";
import type { FlightStatus, FlightTimes, TimeTriple } from "../src/types.ts";

// ---- Synthetic fixtures (not from any real export) ----

const AIRPORTS: AirportRow[] = [
  ["AMS", "Amsterdam", "Amsterdam", "NL", "Europe/Amsterdam", 52.3086, 4.7639],
  ["BRU", "Brussels", "Brussels", "BE", "Europe/Brussels", 50.9014, 4.4844],
  ["LHR", "Heathrow", "London", "GB", "Europe/London", 51.47, -0.4543],
  ["CDG", "Paris CDG", "Paris", "FR", "Europe/Paris", 49.0097, 2.5479],
  ["JFK", "JFK", "New York", "US", "America/New_York", 40.6398, -73.7789],
  ["EWR", "Newark", "Newark", "US", "America/New_York", 40.6925, -74.1687],
  ["LAX", "LAX", "Los Angeles", "US", "America/Los_Angeles", 33.9425, -118.4081],
  ["NRT", "Narita", "Tokyo", "JP", "Asia/Tokyo", 35.7647, 140.3864],
  ["SYD", "Sydney", "Sydney", "AU", "Australia/Sydney", -33.9461, 151.1772],
  ["CAN", "Baiyun", "Guangzhou", "CN", "Asia/Shanghai", 23.3924, 113.2988],
  ["DXB", "Dubai", "Dubai", "AE", "Asia/Dubai", 25.2528, 55.3644],
  ["XXX", "Nowhere", "Nowhere", "ZZ", "UTC", null, null],
  ["AUH", "Zayed", "Abu Dhabi", "AE", "Asia/Dubai", 24.433, 54.6511],
  ["CUZ", "Velasco Astete", "Cusco", "PE", "America/Lima", -13.5357, -71.9388],
  ["LPB", "El Alto", "La Paz", "BO", "America/La_Paz", -16.5133, -68.1923],
];
const lookup = airportLookupFromRows(AIRPORTS);
const T0 = Date.parse("2030-01-01T00:00:00Z") / 1000; // "now" for most tests: far in the future

const ref = (iata: string) => {
  const row = AIRPORTS.find((a) => a[0] === iata);
  if (!row) throw new Error(iata);
  return { iata, tz: row[4], lat: row[5], lon: row[6] };
};
const ll = (iata: string) => {
  const r = ref(iata);
  return { lat: r.lat ?? 0, lon: r.lon ?? 0 };
};
const s = (iso: string) => Date.parse(iso) / 1000;

interface Spec {
  id: string;
  from: string;
  to: string;
  /** Gate departure / arrival actual, ISO UTC. */
  dep?: string;
  arr?: string;
  status?: FlightStatus;
  carrier?: string;
  role?: "traveller" | "follower";
  divertedTo?: string | null;
  distanceKm?: number | null;
  depDate?: string;
  times?: Partial<FlightTimes>;
  adsb?: PassportFlight["adsb"];
  aircraftType?: string | null;
  tail?: string | null;
}

function flight(sp: Spec): PassportFlight {
  const tr = (iso?: string): TimeTriple => (iso ? { scheduled: s(iso), actual: s(iso) } : {});
  const times: FlightTimes = {
    gateDep: tr(sp.dep),
    gateArr: tr(sp.arr),
    rwyDep: {},
    rwyArr: {},
    ...sp.times,
  };
  return {
    id: sp.id,
    carrier: sp.carrier ?? "KL",
    depDate: sp.depDate ?? (sp.dep ?? "2024-01-01").slice(0, 10),
    origin: ref(sp.from),
    dest: ref(sp.to),
    state: {
      status: sp.status ?? "arrived",
      times,
      depTerminal: null,
      depGate: null,
      arrTerminal: null,
      arrGate: null,
      arrBelt: null,
      aircraftType: sp.aircraftType ?? null,
      tail: sp.tail ?? null,
    },
    divertedTo: sp.divertedTo ?? null,
    distanceKm: sp.distanceKm === undefined ? null : sp.distanceKm,
    adsb: sp.adsb ?? null,
    role: sp.role ?? "traveller",
  };
}

const run = (specs: Spec[], now = T0) => computePassport(specs.map(flight), lookup, now);

describe("which flights count", () => {
  it("counts traveller flights only, skips cancelled and followers", () => {
    const p = run([
      { id: "a", from: "AMS", to: "LHR", dep: "2024-03-01T08:00:00Z", arr: "2024-03-01T09:00:00Z" },
      {
        id: "b",
        from: "AMS",
        to: "LHR",
        dep: "2024-03-02T08:00:00Z",
        arr: "2024-03-02T09:00:00Z",
        role: "follower",
      },
      {
        id: "c",
        from: "AMS",
        to: "LHR",
        dep: "2024-03-03T08:00:00Z",
        arr: "2024-03-03T09:00:00Z",
        status: "cancelled",
      },
    ]);
    expect(p.totals.flights).toBe(1);
    expect(p.holder.flyingSince?.flightId).toBe("a");
  });

  it("skips future and in-air flights, counts a past scheduled one, trusts arrived status", () => {
    const now = s("2024-06-01T12:00:00Z");
    const p = run(
      [
        // arrival in the future, still departed
        {
          id: "air",
          from: "AMS",
          to: "LHR",
          dep: "2024-06-01T11:00:00Z",
          arr: "2024-06-01T13:00:00Z",
          status: "departed",
        },
        // never updated, but its arrival time is past
        {
          id: "old",
          from: "AMS",
          to: "BRU",
          dep: "2024-05-01T08:00:00Z",
          arr: "2024-05-01T09:00:00Z",
          status: "scheduled",
        },
        // status says arrived even if the clock for the estimate is later
        {
          id: "done",
          from: "BRU",
          to: "AMS",
          dep: "2024-06-01T10:00:00Z",
          arr: "2024-06-01T14:00:00Z",
          status: "landed",
        },
      ],
      now,
    );
    expect(p.totals.flights).toBe(2);
  });

  it("returns an empty passport for no flights", () => {
    const p = run([]);
    expect(p.totals.flights).toBe(0);
    expect(p.years).toEqual([]);
    expect(p.holder).toMatchObject({ flyingSince: null, homeAirport: null, homeCountry: null });
    expect(p.totals.longestFlight).toBeNull();
    expect(p.extras).toMatchObject({
      shortestFlight: null,
      extremes: {
        northernmost: null,
        southernmost: null,
        easternmost: null,
        westernmost: null,
        furthestFromHome: null,
      },
      topAirlines: [],
      topAircraft: [],
      tails: [],
      punctuality: null,
      habits: {
        busiestMonth: null,
        favouriteWeekday: null,
        redEyes: 0,
        dayFlights: 0,
        nightFlights: 0,
      },
      biggestYear: null,
    });
    expect(p.routes).toEqual([]);
  });
});

describe("totals", () => {
  const specs: Spec[] = [
    // gate times: 1 h 20
    {
      id: "g",
      from: "AMS",
      to: "LHR",
      dep: "2024-03-01T08:00:00Z",
      arr: "2024-03-01T09:20:00Z",
      distanceKm: 370,
      carrier: "KL",
    },
    // runway times only: 2 h
    {
      id: "r",
      from: "LHR",
      to: "JFK",
      distanceKm: 5540,
      carrier: "BA",
      times: {
        rwyDep: { actual: s("2024-03-10T10:00:00Z") },
        rwyArr: { actual: s("2024-03-10T18:00:00Z") },
      },
      depDate: "2024-03-10",
    },
    // no times at all except the schedule date: duration = distance / 450 mph
    { id: "d", from: "JFK", to: "AMS", distanceKm: 5860, carrier: "KL", depDate: "2024-04-01" },
  ];

  it("sums distance, block time with fallbacks, airlines, long haul, longest", () => {
    const p = run(specs);
    const fallback = Math.round((5860 / (450 * 1.609344)) * 3600);
    expect(p.totals).toMatchObject({
      flights: 3,
      distanceKm: 370 + 5540 + 5860,
      flightTimeSec: 80 * 60 + 8 * 3600 + fallback,
      airlines: 2,
      airlineCodes: ["BA", "KL"],
      longHaulFlights: 2,
      airports: 3,
      countries: 3,
      countryCodes: ["GB", "NL", "US"],
    });
    expect(p.totals.longestFlight).toMatchObject({ flightId: "d", distanceKm: 5860 });
  });

  it("gate time wins over runway time; actual wins over estimated wins over scheduled", () => {
    const p = run([
      {
        id: "x",
        from: "AMS",
        to: "LHR",
        distanceKm: 370,
        times: {
          gateDep: { scheduled: s("2024-03-01T08:00:00Z"), estimated: s("2024-03-01T08:30:00Z") },
          gateArr: { scheduled: s("2024-03-01T09:00:00Z"), estimated: s("2024-03-01T09:40:00Z") },
          rwyDep: { actual: s("2024-03-01T08:45:00Z") },
          rwyArr: { actual: s("2024-03-01T09:30:00Z") },
        },
      },
    ]);
    expect(p.totals.flightTimeSec).toBe(70 * 60); // 08:30 -> 09:40
  });

  it("falls back to distance when a span is not plausible", () => {
    const p = run([
      {
        id: "x",
        from: "AMS",
        to: "LHR",
        distanceKm: 370,
        dep: "2024-03-01T08:00:00Z",
        arr: "2024-03-01T07:00:00Z", // arrives before it leaves
      },
    ]);
    expect(p.totals.flightTimeSec).toBe(Math.round((370 / (450 * 1.609344)) * 3600));
  });

  it("computes distance from coordinates when the flight has none", () => {
    const p = run([
      { id: "x", from: "AMS", to: "LHR", dep: "2024-03-01T08:00:00Z", arr: "2024-03-01T09:00:00Z" },
    ]);
    expect(p.totals.distanceKm).toBe(Math.round(distanceKm(ll("AMS"), ll("LHR"))));
  });

  it("long haul is strictly above the threshold", () => {
    const p = run([
      {
        id: "a",
        from: "AMS",
        to: "LHR",
        distanceKm: CONFIG.stats.longHaulKm,
        dep: "2024-03-01T08:00:00Z",
        arr: "2024-03-01T20:00:00Z",
      },
      {
        id: "b",
        from: "AMS",
        to: "LHR",
        distanceKm: CONFIG.stats.longHaulKm + 1,
        dep: "2024-03-02T08:00:00Z",
        arr: "2024-03-02T20:00:00Z",
      },
    ]);
    expect(p.totals.longHaulFlights).toBe(1);
  });

  it("longest flight is the longest in time, even when another is further in km", () => {
    const p = run([
      {
        id: "nrt",
        from: "AMS",
        to: "NRT",
        distanceKm: 9300,
        dep: "2024-03-01T08:00:00Z",
        arr: "2024-03-01T18:05:00Z",
      },
      {
        id: "can",
        from: "AMS",
        to: "CAN",
        distanceKm: 8900,
        dep: "2024-05-01T08:00:00Z",
        arr: "2024-05-01T19:15:00Z",
      },
    ]);
    expect(p.totals.longestFlight?.flightId).toBe("can");
    expect(p.extras.shortestFlight?.flightId).toBe("nrt");
  });

  it("longest flight ties go to the earlier flight", () => {
    const p = run([
      {
        id: "late",
        from: "AMS",
        to: "LHR",
        distanceKm: 400,
        dep: "2024-05-01T08:00:00Z",
        arr: "2024-05-01T09:00:00Z",
      },
      {
        id: "early",
        from: "AMS",
        to: "BRU",
        distanceKm: 400,
        dep: "2024-03-01T08:00:00Z",
        arr: "2024-03-01T09:00:00Z",
      },
    ]);
    expect(p.totals.longestFlight?.flightId).toBe("early");
  });

  it("fun figures use km over the Earth's circumference and the Moon distance", () => {
    const p = run([
      {
        id: "a",
        from: "AMS",
        to: "SYD",
        distanceKm: 40075,
        dep: "2024-03-01T08:00:00Z",
        arr: "2024-03-02T08:00:00Z",
      },
    ]);
    expect(p.holder.timesAroundEarth).toBeCloseTo(1, 10);
    expect(p.holder.timesToMoon).toBeCloseTo(40075 / 384400, 10);
  });
});

describe("passport extras", () => {
  it("finds shortest flight, ties to the earlier flight, and only uses counted flights", () => {
    const p = run([
      {
        id: "later",
        from: "AMS",
        to: "LHR",
        distanceKm: 200,
        dep: "2024-03-02T08:00:00Z",
        arr: "2024-03-02T09:00:00Z",
      },
      {
        id: "first",
        from: "AMS",
        to: "BRU",
        distanceKm: 200,
        dep: "2024-03-01T08:00:00Z",
        arr: "2024-03-01T09:00:00Z",
      },
      { id: "cancelled", from: "AMS", to: "BRU", distanceKm: 1, status: "cancelled" },
      { id: "followed", from: "AMS", to: "BRU", distanceKm: 1, role: "follower" },
    ]);
    expect(p.extras.shortestFlight).toMatchObject({
      flightId: "first",
      distanceKm: 200,
      origin: "AMS",
      dest: "BRU",
    });
  });

  it("finds coordinate extremes and furthest airport from home, skipping missing coordinates", () => {
    const p = run([
      {
        id: "a",
        from: "AMS",
        to: "NRT",
        distanceKm: 100,
        dep: "2024-03-01T08:00:00Z",
        arr: "2024-03-01T09:00:00Z",
      },
      {
        id: "b",
        from: "NRT",
        to: "SYD",
        distanceKm: 100,
        dep: "2024-03-02T08:00:00Z",
        arr: "2024-03-02T09:00:00Z",
      },
      {
        id: "c",
        from: "SYD",
        to: "XXX",
        distanceKm: 100,
        dep: "2024-03-03T08:00:00Z",
        arr: "2024-03-03T09:00:00Z",
      },
    ]);
    expect(p.extras.extremes).toMatchObject({
      northernmost: { iata: "AMS", lat: 52.3086, lon: 4.7639 },
      southernmost: { iata: "SYD", lat: -33.9461, lon: 151.1772 },
      easternmost: { iata: "SYD", lat: -33.9461, lon: 151.1772 },
      westernmost: { iata: "AMS", lat: 52.3086, lon: 4.7639 },
      furthestFromHome: { iata: "SYD", distanceKm: Math.round(distanceKm(ll("AMS"), ll("SYD"))) },
    });
    expect(run([]).extras.extremes.furthestFromHome).toBeNull();
  });

  it("ranks airlines, aircraft and repeat tails by count then first flown", () => {
    const p = run([
      {
        id: "a",
        from: "AMS",
        to: "LHR",
        dep: "2024-03-01T08:00:00Z",
        arr: "2024-03-01T09:00:00Z",
        carrier: "KL",
        aircraftType: "B738",
        tail: "PH-A",
      },
      {
        id: "b",
        from: "LHR",
        to: "AMS",
        dep: "2024-03-02T08:00:00Z",
        arr: "2024-03-02T09:00:00Z",
        carrier: "BA",
        aircraftType: "A320",
        tail: "G-B",
      },
      {
        id: "c",
        from: "AMS",
        to: "BRU",
        dep: "2024-03-03T08:00:00Z",
        arr: "2024-03-03T09:00:00Z",
        carrier: "BA",
        aircraftType: "B738",
        tail: "PH-A",
      },
      {
        id: "d",
        from: "BRU",
        to: "AMS",
        dep: "2024-03-04T08:00:00Z",
        arr: "2024-03-04T09:00:00Z",
        carrier: "KL",
        aircraftType: "A320",
        tail: "PH-B",
      },
      {
        id: "e",
        from: "AMS",
        to: "CDG",
        dep: "2024-03-05T08:00:00Z",
        arr: "2024-03-05T09:00:00Z",
        carrier: "VY",
        tail: "G-B",
      },
    ]);
    expect(p.extras.topAirlines).toEqual([
      { carrier: "KL", flights: 2 },
      { carrier: "BA", flights: 2 },
      { carrier: "VY", flights: 1 },
    ]);
    expect(p.extras.topAircraft).toEqual([
      { aircraftType: "B738", flights: 2 },
      { aircraftType: "A320", flights: 2 },
    ]);
    expect(p.extras.tails).toEqual([
      { tail: "PH-A", flights: 2, aircraftType: "B738" },
      { tail: "G-B", flights: 2, aircraftType: null },
    ]);
    expect(p.extras.tails).toHaveLength(2); // one-off PH-B omitted
  });

  it("measures punctuality only with scheduled and actual gate departure, clamping early flights", () => {
    const p = run([
      {
        id: "early",
        from: "AMS",
        to: "LHR",
        dep: "2024-03-01T08:00:00Z",
        arr: "2024-03-01T09:00:00Z",
        times: {
          gateDep: { scheduled: s("2024-03-01T08:00:00Z"), actual: s("2024-03-01T07:50:00Z") },
        },
      },
      {
        id: "worst",
        from: "LHR",
        to: "JFK",
        dep: "2024-03-02T08:00:00Z",
        arr: "2024-03-02T16:00:00Z",
        times: {
          gateDep: { scheduled: s("2024-03-02T08:00:00Z"), actual: s("2024-03-02T09:00:00Z") },
        },
      },
      {
        id: "tie-worst",
        from: "JFK",
        to: "AMS",
        dep: "2024-03-03T08:00:00Z",
        arr: "2024-03-03T16:00:00Z",
        times: {
          gateDep: { scheduled: s("2024-03-03T08:00:00Z"), actual: s("2024-03-03T09:00:00Z") },
        },
      },
      {
        id: "threshold",
        from: "AMS",
        to: "LHR",
        dep: "2024-03-04T08:00:00Z",
        arr: "2024-03-04T09:00:00Z",
        times: {
          gateDep: { scheduled: s("2024-03-04T08:00:00Z"), actual: s("2024-03-04T08:15:00Z") },
        },
      },
      {
        id: "missing",
        from: "JFK",
        to: "AMS",
        distanceKm: 100,
        depDate: "2024-03-03",
        times: { gateDep: { actual: s("2024-03-03T08:00:00Z") } },
      },
    ]);
    expect(p.extras.punctuality).toEqual({
      tracked: 4,
      avgDepDelaySec: 33 * 60 + 45,
      onTimeShare: 0.25,
      worst: { flightId: "worst", delaySec: 3600, origin: "LHR", dest: "JFK", date: "2024-03-02" },
    });
    expect(run([{ id: "none", from: "AMS", to: "LHR" }]).extras.punctuality).toBeNull();
  });

  it("counts local month, Monday-first weekday, red-eyes and day/night habits with tie rules", () => {
    const p = run([
      // 2024-03-01 21:30 in Amsterdam; four-hour block, red-eye and night.
      // AMS-JFK is ~5,850 km: at that distance the four-hour block is not flyable, so the guard
      // Falls back to the distance estimate (about eight hours) for the block time.
      {
        id: "fri",
        from: "AMS",
        to: "JFK",
        dep: "2024-03-01T20:30:00Z",
        arr: "2024-03-02T00:30:00Z",
        distanceKm: 5850,
        carrier: "KL",
      },
      // Sunday local, 04:30, also a red-eye.
      {
        id: "sun",
        from: "AMS",
        to: "JFK",
        dep: "2024-03-03T03:30:00Z",
        arr: "2024-03-03T07:30:00Z",
        distanceKm: 5850,
        carrier: "KL",
      },
      // Monday daytime and missing departure; no-time flight is skipped for habits.
      {
        id: "mon",
        from: "AMS",
        to: "JFK",
        dep: "2024-04-01T10:00:00Z",
        arr: "2024-04-01T14:00:00Z",
        distanceKm: 5850,
        carrier: "KL",
      },
      { id: "no-time", from: "AMS", to: "JFK", distanceKm: 5850, depDate: "2024-05-01" },
    ]);
    expect(p.extras.habits).toEqual({
      busiestMonth: { month: 3, flights: 2 },
      favouriteWeekday: { weekday: 0, flights: 1 },
      redEyes: 2,
      dayFlights: 1,
      nightFlights: 2,
    });
    const monthTie = run([
      {
        id: "march",
        from: "AMS",
        to: "LHR",
        dep: "2024-03-01T10:00:00Z",
        arr: "2024-03-01T11:00:00Z",
      },
      {
        id: "april",
        from: "AMS",
        to: "LHR",
        dep: "2024-04-01T10:00:00Z",
        arr: "2024-04-01T11:00:00Z",
      },
    ]);
    expect(monthTie.extras.habits.busiestMonth).toEqual({ month: 3, flights: 1 });
  });

  it("chooses biggest year by distance, ties to the earlier year", () => {
    const p = run([
      {
        id: "later",
        from: "AMS",
        to: "LHR",
        dep: "2024-03-01T08:00:00Z",
        arr: "2024-03-01T09:00:00Z",
        distanceKm: 100,
      },
      {
        id: "earlier",
        from: "AMS",
        to: "LHR",
        dep: "2023-03-01T08:00:00Z",
        arr: "2023-03-01T09:00:00Z",
        distanceKm: 100,
      },
    ]);
    expect(p.extras.biggestYear).toEqual({ year: 2023, distanceKm: 100 });
  });
});

describe("airport visits = stays, connections under 8 h", () => {
  const connection = (gapMin: number): Spec[] => {
    const arrA = Date.parse("2024-03-01T10:00:00Z");
    const depB = new Date(arrA + gapMin * 60000).toISOString();
    const arrB = new Date(arrA + gapMin * 60000 + 3600000).toISOString();
    return [
      { id: "a", from: "LHR", to: "AMS", dep: "2024-03-01T08:00:00Z", arr: "2024-03-01T10:00:00Z" },
      { id: "b", from: "AMS", to: "BRU", dep: depB, arr: arrB },
    ];
  };

  it("a departure within 8 h of the arrival shares the visit", () => {
    // visits: LHR (first departure), AMS (arrival + connection), BRU
    expect(run(connection(90)).totals.airportVisits).toBe(3);
  });

  it("a stay is one visit however long; under 8 h it is a connection, 8 h or more a stay", () => {
    expect(run(connection(480)).totals.airportVisits).toBe(3);
    expect(run(connection(60 * 24 * 14)).totals.airportVisits).toBe(3);
    const ams = (gap: number) => run(connection(gap)).airportVisits.find((v) => v.iata === "AMS");
    expect(ams(479)).toEqual({ iata: "AMS", visits: 1, connections: 1 });
    expect(ams(480)).toEqual({ iata: "AMS", visits: 1, connections: 0 });
  });

  it("a connection gives no stamp and no country; a stay of 8 h or more does", () => {
    const short = run(connection(90));
    expect(short.stamps.map((x) => x.country)).toEqual(["BE"]);
    expect(short.totals.countryCodes).toEqual(["BE", "GB"]);
    const long = run(connection(480));
    expect(long.stamps.map((x) => x.country)).toEqual(["NL", "BE"]);
    expect(long.totals.countryCodes).toEqual(["BE", "GB", "NL"]);
  });

  it("the last landing is a stay (stamp) at touchdown when no flight follows it (idea C)", () => {
    const spec: Spec[] = [
      { id: "a", from: "AMS", to: "LHR", dep: "2024-03-01T08:00:00Z", arr: "2024-03-01T09:00:00Z" },
    ];
    const at = (iso: string) => computePassport(spec.map(flight), lookup, s(iso));
    expect(at("2024-03-01T09:01:00Z").stamps.map((x) => x.country)).toEqual(["GB"]);
    expect(
      at("2024-03-01T09:01:00Z").airportVisits.find((v) => v.iata === "LHR")?.connections,
    ).toBe(0);
  });

  it("an onward flight still in the air keeps the landing a connection", () => {
    const spec: Spec[] = [
      { id: "a", from: "AMS", to: "DXB", dep: "2024-03-01T02:00:00Z", arr: "2024-03-01T10:00:00Z" },
      {
        id: "b",
        from: "DXB",
        to: "SYD",
        status: "departed",
        times: {
          gateDep: { scheduled: s("2024-03-01T12:00:00Z"), actual: s("2024-03-01T12:00:00Z") },
          gateArr: { scheduled: s("2024-03-02T02:00:00Z") },
        },
        depDate: "2024-03-01",
      },
    ];
    const at = (iso: string) => computePassport(spec.map(flight), lookup, s(iso));
    // 18:00: Dubai landed 8 h ago, Sydney still 8 h away. No UAE stamp.
    const mid = at("2024-03-01T18:00:00Z");
    expect(mid.stamps).toEqual([]);
    expect(mid.totals.countries).toBe(1); // only NL
    // After the landing in Sydney: AU, never AE.
    expect(at("2024-03-02T03:00:00Z").stamps.map((x) => x.country)).toEqual(["AU"]);
  });

  it("an upcoming onward flight within 8 h keeps the landing a connection", () => {
    const spec: Spec[] = [
      { id: "a", from: "AMS", to: "LHR", dep: "2024-03-01T08:00:00Z", arr: "2024-03-01T09:00:00Z" },
      {
        id: "b",
        from: "LHR",
        to: "JFK",
        status: "scheduled",
        times: { gateDep: { scheduled: s("2024-03-01T13:00:00Z") } },
        depDate: "2024-03-01",
      },
    ];
    const p = computePassport(spec.map(flight), lookup, s("2024-03-01T09:30:00Z"));
    expect(p.stamps).toEqual([]);
  });

  it("leaving from another airport (train, car) makes the landing a real stay", () => {
    const p = run([
      { id: "a", from: "AMS", to: "LHR", dep: "2024-03-01T08:00:00Z", arr: "2024-03-01T09:00:00Z" },
      { id: "b", from: "CDG", to: "AMS", dep: "2024-03-01T12:00:00Z", arr: "2024-03-01T13:00:00Z" },
    ]);
    expect(p.stamps.map((x) => x.country)).toEqual(["GB"]); // NL is home: no stamp
    expect(p.totals.airportVisits).toBe(4); // AMS (start), LHR, CDG (opened by a departure), AMS
  });

  it("an out-and-back with a 5-day stay is one visit at the far airport", () => {
    const p = run([
      { id: "a", from: "AMS", to: "JFK", dep: "2024-03-01T08:00:00Z", arr: "2024-03-01T16:00:00Z" },
      { id: "b", from: "JFK", to: "AMS", dep: "2024-03-06T08:00:00Z", arr: "2024-03-06T20:00:00Z" },
    ]);
    // AMS (start), JFK (5-day stay), AMS (back)
    expect(p.totals.airportVisits).toBe(3);
    expect(p.airportVisits.find((v) => v.iata === "JFK")).toEqual({
      iata: "JFK",
      visits: 1,
      connections: 0,
    });
  });

  it("a different airport at the layover is not the same visit", () => {
    const p = run([
      { id: "a", from: "LHR", to: "JFK", dep: "2024-03-01T08:00:00Z", arr: "2024-03-01T16:00:00Z" },
      { id: "b", from: "EWR", to: "LAX", dep: "2024-03-01T20:00:00Z", arr: "2024-03-02T03:00:00Z" },
    ]);
    expect(p.totals.airportVisits).toBe(4); // LHR, JFK, EWR, LAX
    expect(p.totals.airports).toBe(4);
  });

  it("the next departure is the next flight in time, not any later one", () => {
    const p = run([
      { id: "a", from: "LHR", to: "AMS", dep: "2024-03-01T08:00:00Z", arr: "2024-03-01T10:00:00Z" },
      { id: "b", from: "AMS", to: "BRU", dep: "2024-03-01T11:00:00Z", arr: "2024-03-01T12:00:00Z" },
      // 14 h after reaching BRU: still the same BRU stay (one visit), but not a connection
      { id: "c", from: "BRU", to: "AMS", dep: "2024-03-02T02:00:00Z", arr: "2024-03-02T03:00:00Z" },
    ]);
    // LHR, AMS (connection), BRU (14 h stay), AMS
    expect(p.totals.airportVisits).toBe(4);
    expect(p.airportVisits.find((v) => v.iata === "AMS")).toEqual({
      iata: "AMS",
      visits: 2,
      connections: 1,
    });
  });

  it("works whatever the input order", () => {
    const specs = connection(90);
    expect(run([...specs].reverse()).totals.airportVisits).toBe(3);
  });

  it("ranks top airports by visits, ties to the airport visited first", () => {
    const p = run([
      { id: "a", from: "AMS", to: "LHR", dep: "2024-03-01T08:00:00Z", arr: "2024-03-01T09:00:00Z" },
      { id: "b", from: "LHR", to: "AMS", dep: "2024-03-10T08:00:00Z", arr: "2024-03-10T09:00:00Z" },
      { id: "c", from: "AMS", to: "BRU", dep: "2024-03-20T08:00:00Z", arr: "2024-03-20T09:00:00Z" },
    ]);
    // AMS: start + back = 2; LHR: 1; BRU: 1 (tie with LHR: LHR was visited first)
    expect(p.airportVisits).toEqual([
      { iata: "AMS", visits: 2, connections: 0 },
      { iata: "LHR", visits: 1, connections: 0 },
      { iata: "BRU", visits: 1, connections: 0 },
    ]);
  });
});

describe("years and time zones", () => {
  it("assigns the year by the local date at the departure airport", () => {
    // 2024-12-31 23:30 in Sydney is 2024-12-31 12:30Z; 2025-01-01 00:30 in Sydney is 2024-12-31 13:30Z
    const p = run([
      { id: "a", from: "SYD", to: "NRT", dep: "2024-12-31T12:30:00Z", arr: "2024-12-31T22:00:00Z" },
      { id: "b", from: "SYD", to: "NRT", dep: "2024-12-31T13:30:00Z", arr: "2024-12-31T22:30:00Z" },
    ]);
    expect(p.years.map((y) => [y.year, y.flights])).toEqual([
      [2024, 1],
      [2025, 1],
    ]);
    expect(p.holder.flyingSince?.date).toBe("2024-12-31");
  });

  it("a New York flight at 21:00 local on 31 Dec is still that year in UTC terms of next day", () => {
    // 2024-12-31 21:00 EST = 2025-01-01 02:00Z
    const p = run([
      { id: "a", from: "JFK", to: "LHR", dep: "2025-01-01T02:00:00Z", arr: "2025-01-01T09:00:00Z" },
    ]);
    expect(p.years.map((y) => y.year)).toEqual([2024, 2025]); // flight in 2024, LHR stamp on 1 Jan 2025
    expect(p.years[0]?.flights).toBe(1);
    expect(p.years[1]?.flights).toBe(0);
    expect(p.years[1]?.stamps.map((x) => x.country)).toEqual(["GB"]);
  });

  it("per-year totals add up to lifetime flights, km and time", () => {
    const p = run([
      {
        id: "a",
        from: "AMS",
        to: "LHR",
        distanceKm: 370,
        dep: "2023-03-01T08:00:00Z",
        arr: "2023-03-01T09:00:00Z",
      },
      {
        id: "b",
        from: "LHR",
        to: "AMS",
        distanceKm: 370,
        dep: "2024-03-01T08:00:00Z",
        arr: "2024-03-01T09:00:00Z",
      },
      {
        id: "c",
        from: "AMS",
        to: "BRU",
        distanceKm: 170,
        dep: "2024-05-01T08:00:00Z",
        arr: "2024-05-01T08:50:00Z",
      },
    ]);
    expect(p.years.map((y) => y.year)).toEqual([2023, 2024]);
    expect(p.years.reduce((n, y) => n + y.flights, 0)).toBe(p.totals.flights);
    expect(p.years.reduce((n, y) => n + y.distanceKm, 0)).toBe(p.totals.distanceKm);
    expect(p.years.reduce((n, y) => n + y.flightTimeSec, 0)).toBe(p.totals.flightTimeSec);
    expect(p.years[1]?.airports).toBe(3);
  });

  it("falls back to the stored departure date when a flight has no times", () => {
    const p = run([{ id: "a", from: "AMS", to: "LHR", distanceKm: 370, depDate: "2022-07-04" }]);
    expect(p.years.map((y) => y.year)).toEqual([2022]);
  });
});

describe("diverted flights", () => {
  const base: Spec = {
    id: "dv",
    from: "AMS",
    to: "JFK",
    status: "diverted",
    divertedTo: "EWR",
    distanceKm: 5860,
    dep: "2024-03-01T08:00:00Z",
    carrier: "KL",
    // scheduled arrival at the planned destination, no actual
    times: { gateArr: { scheduled: s("2024-03-01T16:00:00Z") } },
  };

  it("counts to the airport actually landed at, with the stamp and distance from there", () => {
    const p = run([
      {
        ...base,
        times: {
          gateArr: { scheduled: s("2024-03-01T16:00:00Z"), actual: s("2024-03-01T16:20:00Z") },
        },
      },
    ]);
    expect(p.totals.airportCodes).toEqual(["AMS", "EWR"]);
    expect(p.totals.distanceKm).toBe(Math.round(distanceKm(ll("AMS"), ll("EWR"))));
    expect(p.totals.flightTimeSec).toBe(8 * 3600 + 20 * 60);
    expect(p.stamps.find((x) => x.country === "US")?.airport).toBe("EWR");
  });

  it("ignores scheduled/estimated arrival (planned destination) and uses the actual runway landing", () => {
    const p = run([
      {
        ...base,
        times: {
          gateArr: { scheduled: s("2024-03-01T16:00:00Z"), estimated: s("2024-03-01T16:00:00Z") },
          rwyDep: { actual: s("2024-03-01T08:20:00Z") },
          rwyArr: { actual: s("2024-03-01T15:50:00Z") },
        },
      },
    ]);
    // gate dep 08:00 actual only (from dep helper = scheduled+actual), gate arr has no actual
    // so the runway pair decides: 08:20 -> 15:50
    expect(p.totals.flightTimeSec).toBe(7 * 3600 + 30 * 60);
  });

  it("with no actual times, estimates the duration from the distance to the diversion airport", () => {
    const p = run([base]);
    const d = distanceKm(ll("AMS"), ll("EWR"));
    expect(p.totals.flightTimeSec).toBe(Math.round((d / (450 * 1.609344)) * 3600));
  });

  it("falls back to the planned destination when the diversion airport is unknown", () => {
    const p = run([{ ...base, divertedTo: null }]);
    expect(p.totals.airportCodes).toEqual(["AMS", "JFK"]);
  });

  it("the diverted landing makes the layover rule apply at the airport landed at", () => {
    const p = run([
      {
        ...base,
        times: {
          gateArr: { actual: s("2024-03-01T16:20:00Z") },
        },
      },
      {
        id: "onward",
        from: "EWR",
        to: "LAX",
        dep: "2024-03-01T20:00:00Z",
        arr: "2024-03-01T23:00:00Z",
      },
    ]);
    // AMS dep, EWR arr (+ shared onward departure), LAX arr
    expect(p.totals.airportVisits).toBe(3);
  });
});

describe("home airport", () => {
  it("is the airport with the most departures", () => {
    const p = run([
      { id: "1", from: "AMS", to: "LHR", dep: "2024-03-01T08:00:00Z", arr: "2024-03-01T09:00:00Z" },
      { id: "2", from: "LHR", to: "BRU", dep: "2024-03-02T08:00:00Z", arr: "2024-03-02T09:00:00Z" },
      { id: "3", from: "BRU", to: "LHR", dep: "2024-03-03T08:00:00Z", arr: "2024-03-03T09:00:00Z" },
      { id: "4", from: "LHR", to: "AMS", dep: "2024-03-04T08:00:00Z", arr: "2024-03-04T09:00:00Z" },
    ]);
    expect(p.holder.homeAirport).toBe("LHR");
    expect(p.holder.homeCountry).toBe("GB");
  });

  it("breaks a tie in favour of the airport used earliest", () => {
    const p = run([
      { id: "1", from: "BRU", to: "AMS", dep: "2024-03-01T08:00:00Z", arr: "2024-03-01T09:00:00Z" },
      { id: "2", from: "AMS", to: "BRU", dep: "2024-03-02T08:00:00Z", arr: "2024-03-02T09:00:00Z" },
    ]);
    expect(p.holder.homeAirport).toBe("BRU");
  });

  it("the home country never gets a stamp, but still counts as a country", () => {
    const p = run([
      { id: "1", from: "AMS", to: "LHR", dep: "2024-03-01T08:00:00Z", arr: "2024-03-01T09:00:00Z" },
      { id: "2", from: "LHR", to: "AMS", dep: "2024-03-05T08:00:00Z", arr: "2024-03-05T09:00:00Z" },
    ]);
    expect(p.holder.homeAirport).toBe("AMS");
    expect(p.stamps.map((x) => x.country)).toEqual(["GB"]);
    expect(p.totals.countryCodes).toEqual(["GB", "NL"]);
  });
});

describe("stamps", () => {
  const specs: Spec[] = [
    { id: "1", from: "AMS", to: "LHR", dep: "2023-12-31T08:00:00Z", arr: "2023-12-31T09:00:00Z" },
    { id: "2", from: "LHR", to: "JFK", dep: "2024-01-05T08:00:00Z", arr: "2024-01-05T16:00:00Z" },
    { id: "3", from: "JFK", to: "LHR", dep: "2024-01-10T08:00:00Z", arr: "2024-01-10T20:00:00Z" },
    { id: "4", from: "LHR", to: "NRT", dep: "2024-06-01T08:00:00Z", arr: "2024-06-02T04:00:00Z" },
    { id: "5", from: "NRT", to: "DXB", dep: "2024-06-10T08:00:00Z", arr: "2024-06-10T16:00:00Z" },
    { id: "6", from: "DXB", to: "SYD", dep: "2025-02-01T02:00:00Z", arr: "2025-02-01T16:00:00Z" },
  ];

  // LHR has the most departures here, so GB is the home country and gets no stamp.
  it("one stamp per country at its first landing, with shape region", () => {
    const p = run(specs);
    expect(p.holder.homeCountry).toBe("GB");
    expect(p.stamps.map((x) => [x.country, x.region, x.flightId])).toEqual([
      ["US", "AM", "2"],
      ["JP", "AP", "4"],
      ["AE", "AFME", "5"],
      ["AU", "AP", "6"],
    ]);
  });

  it("stamp date is the local date at the landing airport", () => {
    const p = run(specs);
    // NRT: 2024-06-02 04:00Z = 13:00 JST same day; SYD: 2025-02-01 16:00Z = 2025-02-02 03:00 local
    expect(p.stamps.find((x) => x.country === "JP")?.date).toBe("2024-06-02");
    const au = p.stamps.find((x) => x.country === "AU");
    expect(au?.date).toBe("2025-02-02");
    expect(au?.year).toBe(2025);
  });

  it("groups stamps by year, with 'new countries' per year", () => {
    const p = run(specs);
    expect(p.years.map((y) => [y.year, y.newCountries, y.flights])).toEqual([
      [2023, 0, 1],
      [2024, 3, 4],
      [2025, 1, 1],
    ]);
    expect(p.years[1]?.stamps.map((x) => x.country)).toEqual(["US", "JP", "AE"]);
  });

  it("a year with flights but no new country has no stamps", () => {
    const p = run([
      { id: "1", from: "AMS", to: "LHR", dep: "2023-03-01T08:00:00Z", arr: "2023-03-01T09:00:00Z" },
      { id: "2", from: "LHR", to: "AMS", dep: "2023-03-05T08:00:00Z", arr: "2023-03-05T09:00:00Z" },
      { id: "3", from: "AMS", to: "LHR", dep: "2024-04-01T08:00:00Z", arr: "2024-04-01T09:00:00Z" },
    ]);
    expect(p.years[1]).toMatchObject({ year: 2024, flights: 1, newCountries: 0, stamps: [] });
  });

  it("two landings in one country on the same day: the earlier landing gets the stamp", () => {
    const p = run([
      {
        id: "late",
        from: "LHR",
        to: "CDG",
        dep: "2024-03-01T12:00:00Z",
        arr: "2024-03-01T13:00:00Z",
      },
      {
        id: "early",
        from: "AMS",
        to: "CDG",
        dep: "2024-03-01T08:00:00Z",
        arr: "2024-03-01T09:00:00Z",
      },
    ]);
    expect(p.stamps.find((x) => x.country === "FR")?.flightId).toBe("early");
  });

  it("a country only departed from (never landed in) has no stamp but is counted", () => {
    const p = run([
      { id: "1", from: "JFK", to: "LHR", dep: "2024-03-01T08:00:00Z", arr: "2024-03-01T15:00:00Z" },
    ]);
    expect(p.stamps.map((x) => x.country)).toEqual(["GB"]);
    expect(p.totals.countries).toBe(2);
  });

  it("gives a country without a region mapping a null region", () => {
    const p = run([
      {
        id: "2",
        from: "AMS",
        to: "XXX",
        dep: "2024-03-02T08:00:00Z",
        arr: "2024-03-02T09:00:00Z",
        distanceKm: 100,
      },
    ]);
    expect(p.stamps.at(-1)).toMatchObject({ country: "ZZ", region: null, airport: "XXX" });
  });

  it("skips the stamp (but not the flight) when the lookup does not know the airport", () => {
    const f = flight({
      id: "1",
      from: "AMS",
      to: "LHR",
      dep: "2024-03-01T08:00:00Z",
      arr: "2024-03-01T09:00:00Z",
    });
    const p = computePassport([f], (iata) => (iata === "AMS" ? lookup("AMS") : null), T0);
    expect(p.totals.flights).toBe(1);
    expect(p.stamps.map((x) => x.country)).toEqual([]);
    expect(p.totals.countries).toBe(1);
  });
});

describe("routes", () => {
  const specs: Spec[] = [
    { id: "1", from: "AMS", to: "LHR", dep: "2024-03-01T08:00:00Z", arr: "2024-03-01T09:00:00Z" },
    { id: "2", from: "LHR", to: "AMS", dep: "2024-03-05T08:00:00Z", arr: "2024-03-05T09:00:00Z" },
    { id: "3", from: "AMS", to: "LHR", dep: "2024-03-09T08:00:00Z", arr: "2024-03-09T09:00:00Z" },
    { id: "4", from: "AMS", to: "BRU", dep: "2024-03-12T08:00:00Z", arr: "2024-03-12T09:00:00Z" },
    { id: "5", from: "AMS", to: "CDG", dep: "2024-03-14T08:00:00Z", arr: "2024-03-14T09:00:00Z" },
    { id: "6", from: "LHR", to: "JFK", dep: "2024-03-20T08:00:00Z", arr: "2024-03-20T16:00:00Z" },
    { id: "7", from: "AMS", to: "AMS", dep: "2024-04-20T08:00:00Z", arr: "2024-04-20T09:00:00Z" },
  ];

  it("treats AMS-LHR and LHR-AMS as one undirected route and sorts by frequency", () => {
    const p = run(specs);
    expect(p.routes[0]).toMatchObject({ a: "AMS", b: "LHR", count: 3, forward: 2, backward: 1 });
    expect(p.routes.map((r) => `${r.a}-${r.b}`)).toEqual([
      "AMS-LHR",
      "AMS-BRU",
      "AMS-CDG",
      "JFK-LHR",
    ]);
  });

  it("ties go to the route flown first, and a flight to the same airport makes no route", () => {
    const p = run(specs);
    expect(p.routes.map((r) => r.count)).toEqual([3, 1, 1, 1]);
    expect(p.routes[1]).toMatchObject({ a: "AMS", b: "BRU" });
    expect(p.routes.some((r) => r.a === r.b)).toBe(false);
    expect(p.totals.flights).toBe(7);
  });

  it("marks routes touching home, gives coordinates and widths between the config bounds", () => {
    const p = run(specs);
    const ams = p.routes.find((r) => r.b === "LHR");
    expect(p.holder.homeAirport).toBe("AMS");
    expect(ams?.touchesHome).toBe(true);
    expect(p.routes.find((r) => r.a === "JFK")?.touchesHome).toBe(false);
    expect(ams?.aLatLon).toEqual({ lat: 52.3086, lon: 4.7639 });
    expect(ams?.distanceKm).toBe(Math.round(distanceKm(ll("AMS"), ll("LHR"))));
    expect(ams?.widthPx).toBe(CONFIG.passport.arcWidthMaxPx);
    expect(p.routes[1]?.widthPx).toBe(CONFIG.passport.arcWidthMinPx);
  });

  it("limits topRoutes and topAirports to the config sizes", () => {
    const many: Spec[] = [];
    const codes = ["LHR", "BRU", "CDG", "JFK", "LAX", "NRT", "SYD", "DXB"];
    for (const [i, c] of codes.entries()) {
      const day = String(i + 1).padStart(2, "0");
      many.push({
        id: `m${i}`,
        from: "AMS",
        to: c,
        dep: `2024-03-${day}T08:00:00Z`,
        arr: `2024-03-${day}T09:00:00Z`,
        distanceKm: 100,
      });
    }
    const p = run(many);
    expect(p.routes).toHaveLength(8);
    expect(p.topRoutes).toHaveLength(CONFIG.passport.topRoutes);
    expect(p.topAirports).toHaveLength(CONFIG.passport.topAirports);
  });

  it("arcWidthPx scales linearly and handles a single frequency", () => {
    expect(arcWidthPx(1, 1)).toBe(CONFIG.passport.arcWidthMinPx);
    expect(arcWidthPx(5, 5)).toBe(CONFIG.passport.arcWidthMaxPx);
    expect(arcWidthPx(3, 5)).toBeCloseTo((1.3 + 3) / 2, 2);
  });
});

describe("region mapping", () => {
  it("covers every country in the bundled airports file", () => {
    const rows = JSON.parse(
      readFileSync(join(import.meta.dirname, "../../../apps/web/public/ref/airports.json"), "utf8"),
    ) as AirportRow[];
    const missing = [...new Set(rows.map((r) => r[3]))].filter((c) => !regionOfCountry(c));
    expect(missing).toEqual([]);
  });

  it("puts the documented edge cases in their buckets", () => {
    expect(regionOfCountry("tr")).toBe("EU");
    expect(regionOfCountry("RU")).toBe("EU");
    expect(regionOfCountry("GE")).toBe("EU");
    expect(regionOfCountry("GL")).toBe("AM");
    expect(regionOfCountry("EG")).toBe("AFME");
    expect(regionOfCountry("SA")).toBe("AFME");
    expect(regionOfCountry("KZ")).toBe("AP");
    expect(regionOfCountry("NZ")).toBe("AP");
    expect(regionOfCountry("MX")).toBe("AM");
    expect(regionOfCountry("AQ")).toBeNull();
    expect(regionOfCountry("ZZ")).toBeNull();
  });

  it("has no duplicate or malformed codes", () => {
    expect(new Set(REGION_COUNTRIES).size).toBe(REGION_COUNTRIES.length);
    for (const c of REGION_COUNTRIES) expect(c).toMatch(/^[A-Z]{2}$/);
  });
});

describe("time-less flights on one day", () => {
  it("time-less flights on one day come out in journey order", () => {
    // AMS and CDG share a zone: both legs leave at 12:00 local and last as long, so only the
    // ids would order them, and "a" (CDG-AMS) sorts first. The day before ended at AMS.
    const legs = countedLegs(
      [
        { id: "z", from: "BRU", to: "AMS", depDate: "2024-02-29", status: "arrived" },
        { id: "a", from: "CDG", to: "AMS", depDate: "2024-03-01", status: "arrived" },
        { id: "b", from: "AMS", to: "CDG", depDate: "2024-03-01", status: "arrived" },
      ].map((x) => flight(x as Spec)),
      lookup,
      T0,
    );
    expect(legs.map((l) => l.f.id)).toEqual(["z", "b", "a"]);
  });

  it("a pinned home airport wins over most departures", () => {
    const specs: Spec[] = [
      { id: "a", from: "AMS", to: "LHR", dep: "2024-03-01T08:00:00Z", arr: "2024-03-01T09:00:00Z" },
      { id: "b", from: "LHR", to: "AMS", dep: "2024-03-09T08:00:00Z", arr: "2024-03-09T09:00:00Z" },
      { id: "c", from: "LHR", to: "CDG", dep: "2024-04-01T08:00:00Z", arr: "2024-04-01T09:00:00Z" },
    ];
    const auto = computePassport(specs.map(flight), lookup, T0);
    expect(auto.stamps.map((x) => x.country)).toEqual(["NL", "FR"]); // home is LHR (2 departures)
    const pinned = computePassport(specs.map(flight), lookup, T0, { homeAirport: "ams" });
    expect(pinned.stamps.map((x) => x.country)).toEqual(["GB", "FR"]);
    // An unknown code falls back to the automatic choice.
    const bad = computePassport(specs.map(flight), lookup, T0, { homeAirport: "QQQ" });
    expect(bad.stamps.map((x) => x.country)).toEqual(["NL", "FR"]);
  });
});

describe("real kilometres", () => {
  it("a complete recorded path counts its flown distance; a holed one keeps the great circle", () => {
    const base: Spec = {
      id: "a",
      from: "AMS",
      to: "LHR",
      dep: "2024-03-01T08:00:00Z",
      arr: "2024-03-01T09:00:00Z",
    };
    const T = s("2024-03-01T08:10:00Z");
    // A dog-leg via the south: clearly longer than the direct line.
    const fixes = [
      { at: T, lat: 52.2, lon: 4.6, altFt: 5000 },
      { at: T + 600, lat: 51.3, lon: 3.5, altFt: 30000 },
      { at: T + 1200, lat: 51.0, lon: 1.5, altFt: 30000 },
      { at: T + 1800, lat: 51.4, lon: -0.3, altFt: 2000 },
    ];
    const plain = run([base]).totals.distanceKm;
    const complete = computePassport(
      [{ ...flight(base), track: encodeTrack(fixes, "adsb") }],
      lookup,
      T0,
    );
    const flown = complete.totals.distanceKm;
    expect(complete.totals.distanceKm).toBe(432);
    expect(complete.totals.flightTimeSec).toBe(3600);
    expect(complete.routes[0]?.paths).toHaveLength(1);
    expect(flown).toBeGreaterThan(plain + 20);
    const holed = computePassport(
      [
        {
          ...flight(base),
          track: encodeTrack([fixes[0], fixes[3]].filter(Boolean) as typeof fixes, "adsb"),
        },
      ],
      lookup,
      T0,
    ).totals.distanceKm;
    expect(holed).toBe(plain);
  });
});

describe("routes carry the recorded paths", () => {
  it("a complete path rides on its route, thinned, airports at both ends", () => {
    const base: Spec = {
      id: "a",
      from: "AMS",
      to: "LHR",
      dep: "2024-03-01T08:00:00Z",
      arr: "2024-03-01T09:00:00Z",
    };
    const T = s("2024-03-01T08:10:00Z");
    // 100 fixes, one a minute, along the direct line.
    const fixes = Array.from({ length: 100 }, (_, i) => ({
      at: T + i * 30,
      lat: 52.3 + ((51.47 - 52.3) * i) / 99,
      lon: 4.76 + ((-0.45 - 4.76) * i) / 99,
      altFt: 30000,
    }));
    const p = computePassport(
      [{ ...flight(base), track: encodeTrack(fixes, "adsb") }, flight({ ...base, id: "b" })],
      lookup,
      T0,
    );
    const r = p.routes[0];
    expect(r?.count).toBe(2);
    expect(r?.paths).toHaveLength(1);
    const path = r?.paths?.[0] ?? [];
    expect(path.length).toBeLessThanOrEqual(CONFIG.passport.routePathPoints);
    expect(path[0]).toEqual([ll("AMS").lon, ll("AMS").lat]);
    expect(path.at(-1)).toEqual([ll("LHR").lon, ll("LHR").lat]);
  });
});

describe("a block time no aircraft could fly is not counted", () => {
  const fallbackSec = (km: number) => Math.round((km / (450 * 1.609344)) * 3600);
  // (the total rounds the km first; the numbers differ by a second or two)
  const auhKm = Math.round(distanceKm(ll("AMS"), ll("AUH")));
  const cuzKm = Math.round(distanceKm(ll("CUZ"), ll("LPB")));

  it("AMS-AUH in 25 min (gate span) falls to the distance fallback, not 25 min", () => {
    const p = run([
      { id: "x", from: "AMS", to: "AUH", dep: "2024-03-01T08:00:00Z", arr: "2024-03-01T08:25:00Z" },
    ]);
    expect(Math.abs(p.totals.flightTimeSec - fallbackSec(auhKm))).toBeLessThan(5);
    expect(p.totals.flightTimeSec).toBeGreaterThan(7 * 3600);
    expect(p.totals.flightTimeSec).toBeLessThan(7.5 * 3600);
  });

  it("the arrival then follows the departure plus the fallback duration", () => {
    const [leg] = countedLegs(
      [
        flight({
          id: "x",
          from: "AMS",
          to: "AUH",
          dep: "2024-03-01T08:00:00Z",
          arr: "2024-03-01T08:25:00Z",
        }),
      ],
      lookup,
      T0,
    );
    expect(leg?.arrAt).toBeCloseTo(s("2024-03-01T08:00:00Z") + fallbackSec(auhKm), -1);
    expect(Math.abs((leg?.durSec ?? 0) - fallbackSec(auhKm))).toBeLessThan(5);
  });

  it("a bad gate span falls to the plausible runway span, and the arrival follows it", () => {
    const [leg] = countedLegs(
      [
        flight({
          id: "x",
          from: "AMS",
          to: "AUH",
          times: {
            gateDep: { actual: s("2024-03-01T08:00:00Z") },
            gateArr: { actual: s("2024-03-01T08:25:00Z") },
            rwyDep: { actual: s("2024-03-01T08:20:00Z") },
            rwyArr: { actual: s("2024-03-01T14:50:00Z") },
          },
        }),
      ],
      lookup,
      T0,
    );
    expect(leg?.durSec).toBe(6.5 * 3600);
    expect(leg?.arrAt).toBe(s("2024-03-01T14:50:00Z"));
  });

  it("CUZ-LPB with an absurdly long span is rejected", () => {
    const p = run([
      { id: "x", from: "CUZ", to: "LPB", dep: "2024-03-01T08:00:00Z", arr: "2024-03-02T08:00:00Z" },
    ]);
    expect(p.totals.flightTimeSec).toBe(fallbackSec(cuzKm));
  });

  it("a short hop of 1 h 10 and a long haul of 11 h are unchanged", () => {
    const p = run([
      { id: "a", from: "AMS", to: "LHR", dep: "2024-03-01T08:00:00Z", arr: "2024-03-01T09:10:00Z" },
      { id: "b", from: "AMS", to: "CAN", dep: "2024-03-02T08:00:00Z", arr: "2024-03-02T19:00:00Z" },
    ]);
    expect(p.totals.flightTimeSec).toBe(70 * 60 + 11 * 3600);
  });

  it("longest and shortest pick by time in the air with the bad row present", () => {
    const p = run([
      {
        id: "bad",
        from: "AMS",
        to: "AUH",
        dep: "2024-03-01T08:00:00Z",
        arr: "2024-03-01T08:25:00Z",
      },
      {
        id: "bru",
        from: "AMS",
        to: "BRU",
        dep: "2024-03-02T08:00:00Z",
        arr: "2024-03-02T09:00:00Z",
      },
      {
        id: "can",
        from: "AMS",
        to: "CAN",
        dep: "2024-03-03T08:00:00Z",
        arr: "2024-03-03T19:00:00Z",
      },
    ]);
    expect(p.extras.shortestFlight?.flightId).toBe("bru");
    expect(p.totals.longestFlight?.flightId).toBe("can");
  });
});
