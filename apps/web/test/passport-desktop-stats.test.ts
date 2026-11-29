import type { PassportData } from "@jetward/core";
import { describe, expect, it } from "vitest";
import { distance, hoursValue } from "../src/pages/passport/format.ts";
import { statsOf } from "../src/pages/passport/stats-model.ts";

const passport = (overrides: Partial<PassportData["totals"]> = {}): PassportData =>
  ({
    totals: {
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
      ...overrides,
    },
  }) as PassportData;

describe("desktop passport stats", () => {
  it("renders six zero values for a year with no flights", () => {
    expect(statsOf(passport(), "km")).toEqual([
      { label: "Flights", value: "0", spoken: "Flights 0" },
      { label: "Distance", value: "0", suffix: "km", spoken: "Distance 0 kilometres" },
      { label: "Flight time", value: "0", suffix: "min", spoken: "Flight time 0 minutes" },
      { label: "Airports", value: "0", spoken: "Airports 0" },
      { label: "Countries", value: "0", spoken: "Countries 0" },
      { label: "Airlines", value: "0", spoken: "Airlines 0" },
    ]);
  });

  it("uses the selected distance unit and the booklet's format helpers", () => {
    const data = passport({
      flights: 94,
      distanceKm: 61_840,
      flightTimeSec: 123 * 3600 + 1800,
      airports: 24,
      countries: 16,
      airlines: 9,
    });
    const stats = statsOf(data, "mi");

    expect(stats).toHaveLength(6);
    expect(stats[0]).toMatchObject({ label: "Flights", value: "94" });
    expect(stats[1]).toMatchObject({
      label: "Distance",
      value: distance(61_840, "mi").value,
      suffix: "mi",
      spoken: `Distance ${distance(61_840, "mi").value} miles`,
    });
    expect(stats[2]).toMatchObject({
      label: "Flight time",
      value: hoursValue(data.totals.flightTimeSec).parts[0]?.n,
      suffix: "h",
      spoken: "Flight time 123 hours 30 minutes",
    });
    expect(stats.map(({ label }) => label)).toEqual([
      "Flights",
      "Distance",
      "Flight time",
      "Airports",
      "Countries",
      "Airlines",
    ]);
  });
});
