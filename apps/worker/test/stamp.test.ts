import { type AirportRow, airportLookupFromRows, type PassportFlight } from "@jetward/core";
import { describe, expect, it } from "vitest";
import { countryName, stampOf } from "../src/alerts/stamp.ts";

const air = airportLookupFromRows([
  ["AMS", "Amsterdam", "Amsterdam", "NL", "Europe/Amsterdam", 52.31, 4.76],
  ["NRT", "Narita", "Tokyo", "JP", "Asia/Tokyo", 35.76, 140.39],
  ["HKG", "Hong Kong", "Hong Kong", "HK", "Asia/Hong_Kong", 22.31, 113.91],
] as AirportRow[]);
const s = (iso: string) => Date.parse(iso) / 1000;

function leg(id: string, from: string, to: string, dep: string, arr: string): PassportFlight {
  const a = air(from);
  const b = air(to);
  return {
    id,
    carrier: "KL",
    depDate: dep.slice(0, 10),
    origin: { iata: from, tz: a?.tz ?? "UTC", lat: a?.lat ?? null, lon: a?.lon ?? null },
    dest: { iata: to, tz: b?.tz ?? "UTC", lat: b?.lat ?? null, lon: b?.lon ?? null },
    state: {
      status: "landed",
      times: {
        gateDep: { scheduled: s(dep), actual: s(dep) },
        gateArr: { scheduled: s(arr) },
        rwyDep: {},
        rwyArr: { actual: s(arr) },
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

describe("new stamp on the landed push", () => {
  const out = leg("a", "AMS", "HKG", "2026-01-01T10:00:00Z", "2026-01-02T00:00:00Z");
  const back = leg("b", "HKG", "AMS", "2026-01-10T10:00:00Z", "2026-01-10T22:00:00Z");
  const again = leg("c", "AMS", "HKG", "2026-02-01T10:00:00Z", "2026-02-02T00:00:00Z");

  it("the first landing in a country earns its stamp", () => {
    expect(stampOf([out], "a", air, s("2026-01-02T00:05:00Z"), null)).toBe("HK");
  });
  it("a second visit does not", () => {
    expect(stampOf([out, back, again], "c", air, s("2026-02-02T00:05:00Z"), null)).toBeNull();
  });
  it("home gets no stamp", () => {
    expect(stampOf([out, back], "b", air, s("2026-01-10T22:05:00Z"), null)).toBeNull();
  });
  it("an onward flight within 8 h makes it a connection, no stamp", () => {
    const on = leg("d", "HKG", "NRT", "2026-01-02T03:00:00Z", "2026-01-02T07:00:00Z");
    on.state.status = "scheduled";
    on.state.times.gateDep = { scheduled: s("2026-01-02T03:00:00Z") };
    on.state.times.rwyArr = {};
    expect(stampOf([out, on], "a", air, s("2026-01-02T00:05:00Z"), null)).toBeNull();
  });
  it("names the country", () => {
    expect(countryName("JP")).toBe("Japan");
  });
});
