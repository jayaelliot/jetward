import type { PassportData, PassportRoute, PassportTotals, PassportYear } from "@jetward/core";
import { describe, expect, it } from "vitest";
import {
  aroundTheEarth,
  dayMonth,
  distance,
  documentNumber,
  durationValue,
  hoursValue,
  listOf,
  longDate,
  monthYear,
  passportModel,
  rankTeaser,
  rowSpoken,
  rowSub,
  spokenDuration,
} from "../src/pages/passport/model.ts";

const totals = (over: Partial<PassportTotals> = {}): PassportTotals => ({
  flights: 0,
  distanceKm: 0,
  flightTimeSec: 0,
  airports: 0,
  airportVisits: 0,
  airlines: 0,
  countries: 0,
  longestFlight: null,
  longHaulFlights: 0,
  airportCodes: [],
  countryCodes: [],
  airlineCodes: [],
  ...over,
});

const route = (over: Partial<PassportRoute> = {}): PassportRoute => ({
  a: "AMS",
  b: "LHR",
  count: 2,
  forward: 1,
  backward: 1,
  distanceKm: 370,
  widthPx: 2.5,
  touchesHome: true,
  aLatLon: { lat: 52.3, lon: 4.76 },
  bLatLon: { lat: 51.47, lon: -0.45 },
  ...over,
});

function passportData(): PassportData {
  const years: PassportYear[] = [
    {
      ...totals({ flights: 2, countries: 2, countryCodes: ["DE", "FR"] }),
      year: 2023,
      stamps: [
        {
          country: "GB",
          region: "EU",
          date: "2023-05-08",
          at: 1,
          flightId: "f-1",
          airport: "LHR",
          year: 2023,
        },
      ],
      newCountries: 1,
    },
    {
      ...totals({ flights: 0, countries: 3, countryCodes: ["DE", "BR", "JP"] }),
      year: 2024,
      stamps: [],
      newCountries: 0,
    },
    {
      ...totals({
        flights: 1,
        distanceKm: 12_000,
        flightTimeSec: 31 * 3600,
        countries: 1,
        countryCodes: ["AQ"],
      }),
      year: 2025,
      stamps: [
        {
          country: "AQ",
          region: null,
          date: "2025-11-08",
          at: 2,
          flightId: "f-2",
          airport: "XXX",
          year: 2025,
        },
      ],
      newCountries: 1,
    },
  ];
  const routes = [route({ count: 4 }), route({ a: "AMS", b: "CDG", count: 2, widthPx: 1.5 })];
  const airports = [
    { iata: "AMS", visits: 5, connections: 0 },
    { iata: "LHR", visits: 2, connections: 1 },
  ];
  return {
    totals: totals({
      flights: 6,
      distanceKm: 40_075,
      flightTimeSec: (6 * 24 + 18) * 3600,
      airports: 3,
      airlines: 2,
      countries: 4,
      longHaulFlights: 5,
      longestFlight: {
        flightId: "f-long",
        distanceKm: 9_000,
        durationSec: 36_300,
        origin: "AMS",
        dest: "NRT",
      },
    }),
    years,
    holder: {
      flyingSince: { flightId: "f-1", date: "2023-05-08", at: 1 },
      homeAirport: "AMS",
      homeCountry: "DE",
      timesAroundEarth: 1,
      timesToMoon: 0.3,
    },
    stamps: years.flatMap((year) => year.stamps),
    routes,
    topRoutes: routes,
    airportVisits: airports,
    topAirports: airports,
    extras: {
      shortestFlight: {
        flightId: "f-short",
        distanceKm: 370,
        durationSec: 3600,
        origin: "AMS",
        dest: "LHR",
      },
      extremes: {
        northernmost: { iata: "AMS", lat: 52.3, lon: 4.76 },
        southernmost: { iata: "SYD", lat: -34, lon: 151 },
        easternmost: { iata: "NRT", lat: 36, lon: 140 },
        westernmost: { iata: "SFO", lat: 38, lon: -122 },
        furthestFromHome: { iata: "NRT", distanceKm: 9_000 },
      },
      topAirlines: [
        { carrier: "KL", flights: 4 },
        { carrier: "BA", flights: 2 },
      ],
      topAircraft: [
        { aircraftType: "B789", flights: 3 },
        { aircraftType: "A320", flights: 2 },
      ],
      tails: [{ tail: "PH-BVA", flights: 3, aircraftType: "B789" }],
      punctuality: {
        tracked: 9,
        avgDepDelaySec: 3900,
        onTimeShare: 0.78,
        worst: {
          flightId: "f-late",
          delaySec: 7200,
          origin: "HKG",
          dest: "DPS",
          date: "2026-11-12",
        },
      },
      habits: {
        busiestMonth: { month: 7, flights: 5 },
        favouriteWeekday: { weekday: 1, flights: 5 },
        redEyes: 2,
        dayFlights: 20,
        nightFlights: 7,
      },
      biggestYear: { year: 2025, distanceKm: 12_000 },
    },
  };
}

describe("Passport date and list wording", () => {
  it("formats dates in British order and keeps invalid input", () => {
    expect(longDate("2019-03-12")).toBe("12 March 2019");
    expect(dayMonth("2019-11-08")).toBe("8 November");
    expect(monthYear("2019-03-12")).toBe("Mar 2019");
    expect(longDate("not-a-date")).toBe("not-a-date");
    expect(dayMonth("not-a-date")).toBe("not-a-date");
    expect(monthYear("not-a-date")).toBe("not-");
  });

  it("joins none, one or several names naturally", () => {
    expect(listOf([])).toBe("");
    expect(listOf(["Germany"])).toBe("Germany");
    expect(listOf(["Germany", "Japan", "Brazil"])).toBe("Germany, Japan and Brazil");
  });
});

describe("Passport quantities and accessible durations", () => {
  it("converts and rounds kilometre, mile and nautical-mile distances", () => {
    expect(distance(100, "km")).toEqual({ value: "100", unit: "km" });
    expect(distance(1_609.344, "mi")).toEqual({ value: "1,000", unit: "mi" });
    expect(distance(1_852, "nm")).toEqual({ value: "1,000", unit: "nm" });
  });

  it("describes the distance around Earth at the boundaries", () => {
    expect(aroundTheEarth(0)).toBe("");
    expect(aroundTheEarth(-0.2)).toBe("");
    expect(aroundTheEarth(0.004)).toBe("1% of the way around the Earth");
    expect(aroundTheEarth(0.099)).toBe("10% of the way around the Earth");
    expect(aroundTheEarth(1)).toBe("Once around the Earth");
    expect(aroundTheEarth(1.5)).toBe("1.5 times around the Earth");
  });

  it("shows rounded total hours or minutes and a two-part flight duration", () => {
    expect(hoursValue(59 * 60)).toEqual({ parts: [{ n: "59", u: "min" }] });
    expect(hoursValue(3_599)).toEqual({ parts: [{ n: "1", u: "h" }] });
    expect(durationValue(55 * 60)).toEqual({ parts: [{ n: "55", u: "m" }] });
    expect(durationValue(10 * 3_600 + 5 * 60)).toEqual({
      parts: [
        { n: "10", u: "h" },
        { n: "05", u: "m" },
      ],
    });
    expect(spokenDuration(10 * 3_600 + 5 * 60)).toBe("10 hours 5 minutes");
    expect(spokenDuration(3_600)).toBe("1 hour");
    expect(spokenDuration(0)).toBe("0 minutes");
  });

  it("derives a stable short document number from letters and digits only", () => {
    expect(documentNumber("ab-12")).toBe("AB12");
    expect(documentNumber("a.b/c-d_123456789")).toBe("ABCD1234");
    expect(documentNumber("abc")).toBeNull();
    expect(documentNumber(null)).toBeNull();
  });
});

describe("Passport page model", () => {
  it("builds newest-first years, empty-year and repeat-visit lines, plus fallback stamps", () => {
    const model = passportModel({
      data: passportData(),
      name: "Dee",
      userId: "user-1234",
      unit: "km",
    });

    expect(model.years.map((year) => year.year)).toEqual([2025, 2024, 2023]);
    expect(model.years[1]).toMatchObject({
      sub: "3 countries",
      empty: "No new countries this year.",
      again: "Also visited Brazil and Japan.",
    });
    expect(model.years[0]?.stamps[0]).toMatchObject({
      country: "AQ",
      region: "other",
      printed: "08 NOV",
    });
    expect(model.years[2]?.empty).toBeNull();
  });

  it("builds the cover and holder identity lines and distance hero", () => {
    const model = passportModel({
      data: passportData(),
      name: " Dee",
      userId: "user-1234",
      unit: "km",
    });
    expect(model.cover).toEqual({ name: " Dee", line: "No. USER1234 · since 2023" });
    expect(model.holder).toMatchObject({
      initial: "D",
      name: " Dee",
      since: "Flying since 8 May 2023",
      hero: { value: "40,075", unit: "km" },
      heroSpoken: "40,075 kilometres flown",
      heroSub: "Once around the Earth · 30% of the way to the Moon",
      ident: "No. USER1234 · Home AMS · Issued May 2023",
    });
    expect(model.holder.cells.find((cell) => cell.label === "Longest")).toMatchObject({
      sub: "AMS – NRT",
      spoken: "Longest flight 10 hours 5 minutes, Amsterdam to NRT",
    });
    expect(model.holder.cells.find((cell) => cell.label === "Flight time")).toMatchObject({
      sub: "6 d 18 h in the air",
      spoken: expect.stringContaining("6 days 18 hours in the air"),
    });
    expect(model.holder.cells.find((cell) => cell.label === "Flights")?.sub).toBe("5 long-haul");
    expect(model.years[0]).toMatchObject({
      biggest: true,
      biggestLabel: "Biggest year",
      foot: { text: "12,000 km · 31 h in the air" },
    });
  });

  it("labels routes home-first, ranks against the busiest row and includes connection notes", () => {
    const model = passportModel({ data: passportData(), name: "Dee", userId: null, unit: "km" });
    const list = (m: typeof model, id: string) => m.topLists.find((l) => l.id === id)?.rows;
    expect(list(model, "top-routes")?.map(({ label, pct }) => ({ label, pct }))).toEqual([
      { label: "AMS – LHR", pct: 100 },
      { label: "AMS – CDG", pct: 50 },
    ]);
    expect(list(model, "top-airports")).toMatchObject([
      { label: "Amsterdam", note: null, pct: 100, spoken: "Amsterdam, 5 visits" },
      { label: "London", note: "1 connection", pct: 40, spoken: "London, 2 visits, 1 connection" },
    ]);
    expect(model.routes.home).toBe("AMS");
    expect(model.routes.homeCity).toBe("Amsterdam");

    const alternateHomeData = passportData();
    alternateHomeData.holder.homeAirport = "LHR";
    const alternateHome = passportModel({
      data: alternateHomeData,
      name: "Dee",
      userId: null,
      unit: "km",
    });
    expect(list(alternateHome, "top-routes")?.[0]?.label).toBe("LHR – AMS");
  });

  it("summarises route count, accessibility wording and the frequency legend range", () => {
    const model = passportModel({ data: passportData(), name: "Dee", userId: null, unit: "km" });
    expect(model.routes).toMatchObject({
      sub: "2 routes",
      minCount: 2,
      maxCount: 4,
      minWidth: 1.5,
      maxWidth: 2.5,
      mapLabel:
        "Map of your 2 routes, 2 from Amsterdam. Most flown: Amsterdam and London, 4 flights.",
    });
  });

  it("formats Moon wording below and above one trip", () => {
    const data = passportData();
    expect(passportModel({ data, name: "Dee", userId: null, unit: "km" }).holder.heroSub).toContain(
      "30% of the way to the Moon",
    );
    data.holder.timesToMoon = 1.4;
    data.holder.timesAroundEarth = 2.9;
    expect(passportModel({ data, name: "Dee", userId: null, unit: "km" }).holder.heroSub).toBe(
      "2.9 times around the Earth · 1.4 times to the Moon",
    );
  });

  it("builds each Records row with British wording and an accessible equivalent", () => {
    const model = passportModel({ data: passportData(), name: "Dee", userId: null, unit: "km" });
    expect(
      model.records.groups.map((group) => [
        group.title,
        group.rows.map((row) => [row.label, row.value, row.note, row.spoken]),
      ]),
    ).toEqual([
      [
        "Flights",
        [
          ["Longest", "AMS – NRT", "10h 05m", "Longest: Amsterdam to NRT, 10 hours 5 minutes"],
          ["Shortest", "AMS – LHR", "1h 00m", "Shortest: Amsterdam to London, 1 hour"],
          ["Furthest from home", "NRT", "9,000 km", "Furthest from home: NRT, 9,000 kilometres"],
          ["Biggest year", "2025", "12,000 km", "Biggest year: 2025, 12,000 kilometres"],
        ],
      ],
      [
        "Compass",
        [
          ["Northernmost", "Amsterdam", "52° N", "Northernmost: Amsterdam, 52° N"],
          ["Southernmost", "SYD", "34° S", "Southernmost: SYD, 34° S"],
          ["Easternmost", "NRT", "140° E", "Easternmost: NRT, 140° E"],
          ["Westernmost", "SFO", "122° W", "Westernmost: SFO, 122° W"],
        ],
      ],
      [
        "Habits",
        [
          ["Busiest month", "July", "5 flights", "Busiest month: July, 5 flights"],
          ["Favourite day", "Tuesday", "5 flights", "Favourite day: Tuesday, 5 flights"],
          ["Red-eyes", "2 flights", "33% of flights", "Red-eyes: 2 flights, 33% of flights"],
          [
            "By day and by night",
            "20 day · 7 night",
            null,
            "By day and by night: 20 day flights and 7 night flights",
          ],
        ],
      ],
      [
        "Punctuality",
        [
          [
            "On time",
            "78%",
            "of 9 flights with recorded times",
            "On time: 78% of 9 flights with recorded times",
          ],
          ["Average delay", "1h 05m", null, "Average delay: 1 hour 5 minutes"],
          [
            "Longest delay",
            "2h 00m",
            "HKG – DPS · 12 Nov 2026",
            "Longest delay: 2 hours, Hong Kong to DPS, 12 November 2026",
          ],
        ],
      ],
    ]);
  });

  it("builds the three additional route ranks and omits empty records", () => {
    const data = passportData();
    const model = passportModel({ data, name: "Dee", userId: null, unit: "km" });
    const lists = Object.fromEntries(model.topLists.map((l) => [l.id, l]));
    expect(lists["top-airlines"]?.title).toBe("Top airlines");
    expect(lists["top-aircraft"]?.title).toBe("Top aircraft");
    expect(lists["top-tails"]?.title).toBe("Flown more than once");
    expect(lists["top-airlines"]?.rows).toMatchObject([
      {
        label: "KLM Royal Dutch Airlines",
        count: 4,
        spoken: "KLM Royal Dutch Airlines, 4 flights",
      },
      { label: "British Airways", count: 2 },
    ]);
    expect(lists["top-aircraft"]?.rows).toMatchObject([
      { label: "B789", count: 3 },
      { label: "A320", count: 2 },
    ]);
    expect(lists["top-tails"]?.rows).toMatchObject([
      { label: "PH-BVA", note: "B789", count: 3, spoken: "PH-BVA, 3 flights, B789" },
    ]);
    data.extras.extremes = {
      northernmost: null,
      southernmost: null,
      easternmost: null,
      westernmost: null,
      furthestFromHome: null,
    };
    data.extras.shortestFlight = null;
    data.extras.punctuality = null;
    data.extras.habits.redEyes = 0;
    data.extras.biggestYear = null;
    data.extras.topAirlines = [];
    data.extras.topAircraft = [];
    data.extras.tails = [];
    data.totals.longestFlight = null;
    const sparse = passportModel({ data, name: "Dee", userId: null, unit: "km" });
    expect(sparse.records.groups.map(({ title }) => title)).toEqual(["Habits"]);
    expect(sparse.records.groups[0]?.rows.map(({ label }) => label)).toEqual([
      "Busiest month",
      "Favourite day",
      "By day and by night",
    ]);
    expect(sparse.years.every(({ biggest }) => !biggest)).toBe(true);
    const sparseIds = sparse.topLists.map((l) => l.id);
    expect(sparseIds).not.toContain("top-airlines");
    expect(sparseIds).not.toContain("top-aircraft");
    expect(sparseIds).not.toContain("top-tails");
  });

  it("skips empty habits, a zero longest delay, singular counts and a lone biggest year", () => {
    const data = passportData();
    data.extras.habits = {
      busiestMonth: null,
      favouriteWeekday: null,
      redEyes: 0,
      dayFlights: 0,
      nightFlights: 0,
    };
    data.extras.punctuality = {
      tracked: 1,
      avgDepDelaySec: 0,
      onTimeShare: 1,
      worst: { flightId: "f-1", delaySec: 0, origin: "AMS", dest: "LHR", date: "2026-11-12" },
    };
    const model = passportModel({ data, name: "Dee", userId: null, unit: "km" });
    const titles = model.records.groups.map(({ title }) => title);
    expect(titles).not.toContain("Habits");
    const punctual = model.records.groups.find(({ title }) => title === "Punctuality");
    expect(punctual?.rows.map(({ label }) => label)).toEqual(["On time", "Average delay"]);
    expect(punctual?.rows[0]?.note).toBe("of 1 flight with recorded times");

    data.years = data.years.slice(0, 1);
    data.extras.biggestYear = { year: data.years[0]?.year ?? 2026, distanceKm: 1 };
    const single = passportModel({ data, name: "Dee", userId: null, unit: "km" });
    expect(single.years.every(({ biggest }) => !biggest)).toBe(true);
    const flightRows = single.records.groups.find(({ title }) => title === "Flights")?.rows ?? [];
    expect(flightRows.map(({ label }) => label)).not.toContain("Biggest year");
  });

  it("converts record distances into the selected unit", () => {
    const model = passportModel({ data: passportData(), name: "Dee", userId: null, unit: "mi" });
    expect(model.records.groups[0]?.rows[2]?.note).toBe("5,592 mi");
    expect(model.years[0]?.foot.text).toBe("7,456 mi · 31 h in the air");
  });
});

describe("Passport redesign rows", () => {
  it("builds the year row lines, singular and plural, and the spoken label", () => {
    expect(rowSub(1, 1)).toBe("1 new · 1 flight");
    expect(rowSub(3, 9)).toBe("3 new · 9 flights");
    expect(rowSub(0, 4)).toBe("No new countries · 4 flights");
    expect(rowSub(0, 0)).toBe("No new countries · 0 flights");
    expect(rowSpoken(2023, 3, 9, false)).toBe("2023, 3 new countries, 9 flights");
    expect(rowSpoken(2025, 1, 1, true)).toBe("2025, 1 new country, 1 flight, biggest year");
    expect(rowSpoken(2024, 0, 4, false)).toBe("2024, no new countries, 4 flights");
  });

  it("puts rowSub on every year from its own counts", () => {
    const model = passportModel({ data: passportData(), name: "Dee", userId: null, unit: "km" });
    expect(model.years.map((y) => y.rowSub)).toEqual([
      "1 new · 1 flight",
      "No new countries · 0 flights",
      "1 new · 2 flights",
    ]);
    expect(model.years[0]?.rowSpoken).toBe("2025, 1 new country, 1 flight, biggest year");
    expect(model.years[2]?.rowSpoken).toBe("2023, 1 new country, 2 flights");
  });

  it("gives each record group a headline teaser", () => {
    const model = passportModel({ data: passportData(), name: "Dee", userId: null, unit: "km" });
    const by = Object.fromEntries(model.records.groups.map((g) => [g.title, g]));
    expect(by.Flights?.teaser).toBe("Longest · 10 h 05 m");
    expect(by.Flights?.teaserSpoken).toBe("Longest flight 10 hours 5 minutes");
    expect(by.Compass?.teaser).toBe("Northernmost · Amsterdam");
    expect(by.Habits?.teaser).toBe("Busiest month · July");
    expect(by.Punctuality?.teaser).toBe("On time · 78%");
    expect(by.Punctuality?.teaserSpoken).toContain("On time: 78%");
  });

  it("lists the non-empty top lists in order, each with the #1 entry as its teaser", () => {
    const model = passportModel({ data: passportData(), name: "Dee", userId: null, unit: "km" });
    expect(model.topLists.map((l) => l.id)).toEqual([
      "top-routes",
      "top-airports",
      "top-airlines",
      "top-aircraft",
      "top-tails",
    ]);
    expect(model.topLists[0]?.teaser).toBe("AMS – LHR · 4");
    expect(model.topLists[0]?.wide).toBe(false);
    expect(model.topLists[2]?.title).toBe("Top airlines");
    expect(model.topLists[4]?.title).toBe("Flown more than once");
    expect(model.topLists[4]?.teaser).toBe("PH-BVA · 3");
  });

  it("leaves empty lists out", () => {
    const data = passportData();
    data.extras.tails = [];
    data.extras.topAircraft = [];
    const model = passportModel({ data, name: "Dee", userId: null, unit: "km" });
    expect(model.topLists.map((l) => l.id)).toEqual(["top-routes", "top-airports", "top-airlines"]);
    expect(rankTeaser([])).toBeNull();
  });
});
