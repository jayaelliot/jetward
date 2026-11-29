import { describe, expect, it } from "vitest";
import airlineOverrides from "../../../scripts/ref/airlines-overrides.json";
import airlineData from "../src/data/airlines.json";
import preferred from "../src/data/airlines-preferred.json";
import { airlineName, iataFromIcao, icaoFromIata } from "../src/index.ts";

describe("airline reference data", () => {
  it("resolves ICAO and IATA codes in both directions", () => {
    expect(iataFromIcao("CXA")).toBe("MF");
    expect(icaoFromIata("KL")).toBe("KLM");
    expect(airlineName("MU")).toContain("China Eastern");
  });

  it("normalizes codes and returns null for unknown airlines", () => {
    expect(iataFromIcao(" cxa ")).toBe("MF");
    expect(icaoFromIata("kl")).toBe("KLM");
    expect(airlineName("unknown")).toBeNull();
    expect(iataFromIcao("unknown")).toBeNull();
    expect(icaoFromIata("unknown")).toBeNull();
  });

  it("applies every hand override to the generated table", () => {
    const rows = airlineData as string[][];
    for (const override of airlineOverrides) {
      expect(rows).toContainEqual([override.icao, override.iata, override.name, override.country]);
    }
  });

  it("keeps the bundled table under the size limit", () => {
    expect(Buffer.byteLength(JSON.stringify(airlineData))).toBeLessThanOrEqual(150_000);
  });

  it("contains only four-field rows with valid airline codes", () => {
    expect(
      airlineData.every(
        (row) =>
          row.length === 4 &&
          /^[A-Z0-9]{3}$/.test(row[0] ?? "") &&
          /^[A-Z0-9]{2}$/.test(row[1] ?? ""),
      ),
    ).toBe(true);
  });
});

describe("carriers missing from OpenFlights (overrides)", () => {
  it("maps Gulf Air, Norwegian Air Sweden and Vietravel to their real ICAO codes", () => {
    expect(icaoFromIata("GF")).toBe("GFA");
    expect(airlineName("GF")).toBe("Gulf Air");
    expect(icaoFromIata("D8")).toBe("NSZ");
    expect(icaoFromIata("VU")).toBe("VAG");
    expect(iataFromIcao("NSZ")).toBe("D8");
  });
});

describe("shared IATA codes prefer the passenger airline", () => {
  it("picks the passenger carrier for the codes a traveller meets", () => {
    expect(icaoFromIata("LH")).toBe("DLH");
    expect(airlineName("LH")).toBe("Lufthansa");
    expect(icaoFromIata("SQ")).toBe("SIA");
    expect(airlineName("SQ")).toBe("Singapore Airlines");
    expect(icaoFromIata("G3")).toBe("GLO");
    expect(airlineName("G3")).toContain("Gol");
    expect(icaoFromIata("WA")).toBe("KLC");
    expect(airlineName("WA")).toBe("KLM Cityhopper");
    expect(icaoFromIata("VY")).toBe("VLG");
    expect(icaoFromIata("VF")).toBe("TKJ");
    expect(airlineName("VF")).toBe("AJet");
  });

  it("leaves the codes that are not shared alone", () => {
    expect(icaoFromIata("KL")).toBe("KLM");
    expect(icaoFromIata("MU")).toBe("CES");
    expect(iataFromIcao("GEC")).toBe("LH"); // the cargo airline is still found by its ICAO code
  });

  it("has a preferred airline for every shared IATA code, and it is one of them", () => {
    const rows = airlineData as string[][];
    const byIata = new Map<string, string[]>();
    for (const [icao, iata] of rows) {
      byIata.set(iata ?? "", [...(byIata.get(iata ?? "") ?? []), icao ?? ""]);
    }
    const shared = [...byIata].filter(([, icaos]) => icaos.length > 1);
    expect(shared.length).toBeGreaterThan(0);
    for (const [iata, icaos] of shared) {
      const pick = (preferred as Record<string, string>)[iata];
      expect(pick, `no preferred airline for shared IATA code ${iata}`).toBeDefined();
      expect(icaos, `${iata} -> ${pick}`).toContain(pick);
    }
    for (const iata of Object.keys(preferred)) {
      expect(byIata.get(iata)?.length ?? 0, `${iata} is not shared`).toBeGreaterThan(1);
    }
  });
});
