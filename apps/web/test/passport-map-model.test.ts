import {
  type AirportRow,
  airportLookupFromRows,
  type PassportFlight,
  type TimeTriple,
} from "@jetward/core";
import { describe, expect, it } from "vitest";
import {
  AIRPORT_ROWS,
  chipList,
  chipYears,
  countLine,
  flownLine,
  infoCard,
  lifetimeData,
  mapContent,
  mapHref,
  parseYear,
  regionLabel,
  routeLabel,
  routeRows,
  totalsLine,
  visitsLine,
} from "../src/pages/passport/map-model.ts";
import { rememberPassportScroll, takePassportScroll } from "../src/pages/passport/scroll-memo.ts";

const AIRPORTS: AirportRow[] = [
  ["AMS", "Amsterdam Schiphol", "Amsterdam", "NL", "Europe/Amsterdam", 52.3086, 4.7639],
  ["LHR", "Heathrow", "London", "GB", "Europe/London", 51.47, -0.4543],
  ["JFK", "JFK", "New York", "US", "America/New_York", 40.6398, -73.7789],
  ["DXB", "Dubai", "Dubai", "AE", "Asia/Dubai", 25.2528, 55.3644],
];
const lookup = airportLookupFromRows(AIRPORTS);
// airportLookupFromRows gives no city; the page uses the bundled airport rows, which do.
const cityLookup = (iata: string) => {
  const row = AIRPORTS.find((a) => a[0] === iata);
  return row ? { city: row[2], country: row[3], tz: row[4], lat: row[5], lon: row[6] } : null;
};
const NOW = Date.parse("2030-01-01T00:00:00Z") / 1000;
const s = (iso: string) => Date.parse(iso) / 1000;

function flight(id: string, from: string, to: string, day: string): PassportFlight {
  const ref = (iata: string) => {
    const row = AIRPORTS.find((a) => a[0] === iata) as AirportRow;
    return { iata, tz: row[4], lat: row[5], lon: row[6] };
  };
  const tr = (iso: string): TimeTriple => ({ scheduled: s(iso), actual: s(iso) });
  return {
    id,
    carrier: "KL",
    depDate: day,
    origin: ref(from),
    dest: ref(to),
    state: {
      status: "arrived",
      times: {
        gateDep: tr(`${day}T08:00:00Z`),
        gateArr: tr(`${day}T10:00:00Z`),
        rwyDep: {},
        rwyArr: {},
      },
      depTerminal: null,
      depGate: null,
      arrTerminal: null,
      arrGate: null,
      arrBelt: null,
      aircraftType: null,
      tail: null,
    },
    divertedTo: null,
    distanceKm: null,
    adsb: null,
    role: "traveller",
  };
}

// 2025: AMS-LHR twice. 2026: AMS-JFK once, AMS-LHR once.
const FLIGHTS = [
  flight("a", "AMS", "LHR", "2025-03-01"),
  flight("b", "LHR", "AMS", "2025-03-05"),
  flight("c", "AMS", "JFK", "2026-04-01"),
  flight("d", "AMS", "LHR", "2026-05-01"),
];

describe("years and the URL", () => {
  const life = lifetimeData(FLIGHTS, lookup, NOW, null);

  it("lists the years with flights, newest first", () => {
    expect(chipYears(life)).toEqual([2026, 2025]);
    expect(chipList([2026, 2025])).toEqual([
      { year: null, label: "All" },
      { year: 2026, label: "2026" },
      { year: 2025, label: "2025" },
    ]);
  });

  it("reads ?year= and ignores anything that is not a year with flights", () => {
    expect(parseYear("?year=2026", [2026, 2025])).toBe(2026);
    expect(parseYear("?year=2019", [2026, 2025])).toBeNull();
    expect(parseYear("?year=abc", [2026])).toBeNull();
    expect(parseYear("?year=20266", [2026])).toBeNull();
    expect(parseYear("", [2026])).toBeNull();
    expect(parseYear("?year=2019")).toBe(2019);
  });

  it("writes the URL for a year or for All", () => {
    expect(mapHref(null)).toBe("/passport/map");
    expect(mapHref(2025)).toBe("/passport/map?year=2025");
  });
});

describe("the per-year route filter", () => {
  const life = lifetimeData(FLIGHTS, lookup, NOW, null);

  it("all years: every route, with the lifetime home", () => {
    const c = mapContent(FLIGHTS, null, lookup, NOW, life);
    expect(c.data.routes.map((r) => `${r.a}-${r.b}:${r.count}`).sort()).toEqual([
      "AMS-JFK:1",
      "AMS-LHR:3",
    ]);
    expect(c.scene.home).toBe("AMS");
    expect(c.scene.airports.map((a) => a.iata).sort()).toEqual(["AMS", "JFK", "LHR"]);
  });

  it("one year: only that year's routes and airports, counts for the year", () => {
    const c = mapContent(FLIGHTS, 2025, lookup, NOW, life);
    expect(c.data.routes.map((r) => `${r.a}-${r.b}:${r.count}`)).toEqual(["AMS-LHR:2"]);
    expect(c.scene.airports.map((a) => a.iata).sort()).toEqual(["AMS", "LHR"]);
    expect(c.data.totals.flights).toBe(2);
    const c26 = mapContent(FLIGHTS, 2026, lookup, NOW, life);
    expect(c26.data.routes.map((r) => `${r.a}-${r.b}:${r.count}`).sort()).toEqual([
      "AMS-JFK:1",
      "AMS-LHR:1",
    ]);
  });

  it("a year keeps the lifetime home airport", () => {
    // In 2026 alone AMS is also the busiest departure, but a pinned lifetime home wins.
    const pinned = lifetimeData(FLIGHTS, lookup, NOW, "LHR");
    expect(mapContent(FLIGHTS, 2026, lookup, NOW, pinned).scene.home).toBe("LHR");
  });
});

describe("info card text", () => {
  it("counts routes and airports, singular and plural", () => {
    expect(countLine(12, 9)).toBe("12 routes · 9 airports");
    expect(countLine(1, 1)).toBe("1 route · 1 airport");
    expect(countLine(1200, 2)).toBe("1,200 routes · 2 airports");
    expect(regionLabel(1, 2)).toBe("Route map, 1 route, 2 airports");
  });

  it("writes km, mi and nm with the hours in the air", () => {
    expect(totalsLine(75314, 102 * 3600 + 600, "km")).toBe("75,314 km · 102 h in the air");
    expect(totalsLine(1609.344, 3 * 3600, "mi")).toBe("1,000 mi · 3 h in the air");
    expect(totalsLine(185.2, 1800, "nm")).toBe("100 nm · 30 min in the air");
  });

  it("flown once or n times", () => {
    expect(flownLine(1)).toBe("Flown once");
    expect(flownLine(2)).toBe("Flown 2 times");
    expect(flownLine(1500)).toBe("Flown 1,500 times");
  });

  it("visits and connections, only the non-zero parts", () => {
    expect(visitsLine(3, 2)).toBe("3 visits · 2 connections");
    expect(visitsLine(1, 1)).toBe("1 visit · 1 connection");
    expect(visitsLine(4, 0)).toBe("4 visits");
    expect(visitsLine(0, 2)).toBe("2 connections");
    expect(visitsLine(0, 0)).toBe("");
  });

  const life = lifetimeData(FLIGHTS, lookup, NOW, null);
  const content = mapContent(FLIGHTS, null, lookup, NOW, life);

  it("nothing selected: the counts, the totals and the hint", () => {
    const c = infoCard(null, content, "km", cityLookup);
    expect(c).toMatchObject({
      kind: "none",
      title: "2 routes · 3 airports",
      hint: "Tap an airport or a route",
      empty: false,
    });
    if (c.kind === "none") expect(c.foot).toMatch(/ km · \d+ h in the air$/);
  });

  it("an airport: city and code, country, visits, and its routes by count", () => {
    const c = infoCard({ kind: "airport", iata: "AMS" }, content, "km", cityLookup);
    expect(c.kind).toBe("airport");
    if (c.kind !== "airport") return;
    expect(c.title).toBe("Amsterdam · AMS");
    expect(c.country).toBe("Netherlands");
    expect(c.visits).toMatch(/^\d+ visits?/);
    expect(c.rows).toEqual([
      { key: "AMS-LHR", label: "AMS – LHR", count: 3 },
      { key: "AMS-JFK", label: "AMS – JFK", count: 1 },
    ]);
  });

  it("an airport's rows name that airport first and stop at five", () => {
    const rows = routeRows(
      ["B", "C", "D", "E", "F", "G", "H"].map((o, i) => ({
        a: o,
        b: "ZZZ",
        count: i + 1,
        forward: 1,
        backward: 0,
        distanceKm: null,
        widthPx: 1,
        touchesHome: false,
        aLatLon: null,
        bLatLon: null,
      })),
      "ZZZ",
    );
    expect(rows[0]).toEqual({ key: "H-ZZZ", label: "ZZZ – H", count: 7 });
    expect(rows.slice(0, AIRPORT_ROWS)).toHaveLength(5);
  });

  it("a route: label, times flown, distance in the user's unit, path note", () => {
    const withPath = {
      ...content,
      data: {
        ...content.data,
        routes: content.data.routes.map((r) =>
          r.a === "AMS" && r.b === "JFK"
            ? {
                ...r,
                distanceKm: 5862,
                paths: [[[4.7, 52.3] as [number, number], [-73.7, 40.6] as [number, number]]],
              }
            : r,
        ),
      },
    };
    const jfk = infoCard({ kind: "route", key: "AMS-JFK" }, withPath, "mi", cityLookup);
    expect(jfk).toEqual({
      kind: "route",
      key: "AMS-JFK",
      title: "AMS – JFK",
      lines: ["Flown once", "3,642 mi", "Flown path recorded"],
    });
    const lhr = infoCard({ kind: "route", key: "AMS-LHR" }, content, "km", cityLookup);
    if (lhr.kind === "route") expect(lhr.lines[0]).toBe("Flown 3 times");
  });

  it("a selection that no longer exists falls back to the overview", () => {
    expect(infoCard({ kind: "route", key: "ZZZ-YYY" }, content, "km", cityLookup).kind).toBe(
      "none",
    );
  });

  it("labels a pair with an en dash", () => {
    expect(routeLabel("AMS", "LHR")).toBe("AMS – LHR");
  });

  it("no flights at all: an empty overview", () => {
    const none = lifetimeData([], lookup, NOW, null);
    const c = infoCard(null, mapContent([], null, lookup, NOW, none), "km", cityLookup);
    expect(c).toMatchObject({ kind: "none", title: "0 routes · 0 airports", empty: true });
  });
});

describe("scroll memo", () => {
  it("remembers a position once, in module memory", () => {
    expect(takePassportScroll()).toBeNull();
    rememberPassportScroll(420);
    expect(takePassportScroll()).toBe(420);
    expect(takePassportScroll()).toBeNull();
    rememberPassportScroll(-5);
    expect(takePassportScroll()).toBe(0);
    rememberPassportScroll(Number.NaN);
    expect(takePassportScroll()).toBeNull();
  });
});
