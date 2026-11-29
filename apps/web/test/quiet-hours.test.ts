import { airportLookupFromRows, type PassportFlight, readSettings } from "@jetward/core";
import { describe, expect, it } from "vitest";
import { homeAirportOf, quietFooter, withQuiet } from "../src/lib/quiet-hours.ts";

const lookup = airportLookupFromRows([
  ["AMS", "Schiphol", "Amsterdam", "NL", "Europe/Amsterdam", 52.31, 4.76],
  ["BCN", "El Prat", "Barcelona", "ES", "Europe/Madrid", 41.3, 2.08],
  ["JFK", "JFK", "New York", "US", "America/New_York", 40.64, -73.78],
]);

const leg = (id: string, from: string, to: string, depDate: string): PassportFlight => {
  const at = Date.parse(`${depDate}T10:00:00Z`) / 1000;
  const ap = (iata: string) => {
    const a = lookup(iata);
    return { iata, tz: a?.tz ?? "UTC", lat: a?.lat ?? 0, lon: a?.lon ?? 0 };
  };
  return {
    id,
    carrier: "KL",
    depDate,
    origin: ap(from),
    dest: ap(to),
    state: {
      status: "arrived",
      times: {
        gateDep: { scheduled: at, actual: at },
        rwyDep: { scheduled: at, actual: at },
        rwyArr: { scheduled: at + 7200, actual: at + 7200 },
        gateArr: { scheduled: at + 7500, actual: at + 7500 },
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
    distanceKm: 1200,
    adsb: null,
    role: "traveller",
  };
};

const now = Date.parse("2027-01-15T00:00:00Z") / 1000;

describe("quiet hours settings model", () => {
  it("writes the footer with the home zone's city", () => {
    expect(quietFooter("Amsterdam")).toBe(
      "Friends' delays, gates and take-offs are skipped at night (they stay in the alert log). Landed, cancelled and diverted always come through. Amsterdam time, your home zone.",
    );
  });
  it("tells you to set a home airport when none is known", () => {
    expect(quietFooter(null)).toBe(
      "Friends' delays, gates and take-offs are skipped at night (they stay in the alert log). Landed, cancelled and diverted always come through. Set a home airport in Settings › Passports to use quiet hours.",
    );
  });
  it("is off at 23:00 to 07:00 until switched on", () => {
    expect(readSettings({}).quietHours).toEqual({ on: false, from: "23:00", to: "07:00" });
  });
  it("changes one part at a time and ignores a cleared time", () => {
    const q = { on: false, from: "23:00", to: "07:00" };
    expect(withQuiet(q, { on: true })).toEqual({ on: true, from: "23:00", to: "07:00" });
    expect(withQuiet(q, { from: "22:15" })).toEqual({ on: false, from: "22:15", to: "07:00" });
    expect(withQuiet(q, { to: "" })).toEqual(q);
    expect(withQuiet({ ...q, from: "22:15" }, { to: "garbage" })).toEqual({ ...q, from: "22:15" });
  });
  it("takes the pinned home airport, else the one with most departures, else none", () => {
    const flights = [
      leg("a", "AMS", "BCN", "2026-03-01"),
      leg("b", "AMS", "JFK", "2026-04-01"),
      leg("c", "BCN", "AMS", "2026-05-01"),
    ];
    expect(homeAirportOf(flights, lookup, null, now)).toBe("AMS");
    expect(homeAirportOf(flights, lookup, "BCN", now)).toBe("BCN");
    expect(homeAirportOf(flights, lookup, "ZZZ", now)).toBe("AMS"); // unknown pin: automatic
    expect(homeAirportOf([], lookup, null, now)).toBeNull();
  });
});
