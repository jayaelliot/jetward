import { describe, expect, it } from "vitest";
import { buildNavaids, buildRunways, identToIata } from "../../../scripts/ref/airport-detail.mjs";
import { parseCsv } from "../../../scripts/ref/csv.mjs";
import { parseNavaids } from "../src/ref/navaids.ts";
import { parseRunways } from "../src/ref/runways.ts";

const AIRPORTS = parseCsv(
  [
    '"id","ident","type","name","iata_code"',
    '1,"EHAM","large_airport","Amsterdam Schiphol","AMS"',
    '2,"EHXX","small_airport","No code",""',
    '3,"KXXX","large_airport","Not in our list","XXX"',
  ].join("\n"),
);

const RUNWAY_HEADER =
  '"id","airport_ref","airport_ident","length_ft","width_ft","surface","lighted","closed","le_ident","le_latitude_deg","le_longitude_deg","le_elevation_ft","le_heading_degT","le_displaced_threshold_ft","he_ident","he_latitude_deg","he_longitude_deg","he_elevation_ft","he_heading_degT","he_displaced_threshold_ft"';

describe("buildRunways", () => {
  const rows = parseCsv(
    [
      RUNWAY_HEADER,
      // Normal runway with both headings.
      '10,1,"EHAM",11319,200,"ASPH",1,0,"18R",52.362701,4.711929,,183.2,,"36L",52.328598,4.708842,,3.1,',
      // No headings: computed from the ends (due north-south here).
      '11,1,"EHAM",5000,100,"ASPH",1,0,"09",52.3,4.7,,,,"27",52.3,4.8,,,',
      // Closed, helipad, missing end coordinates, other airport, airport without a code.
      '12,1,"EHAM",5000,100,"ASPH",1,1,"04",52.3,4.7,,10,,"22",52.31,4.71,,190,',
      '13,1,"EHAM",100,100,"ASPH",1,0,"H1",52.3,4.7,,,,"H2",52.3,4.7,,,',
      '14,1,"EHAM",5000,100,"ASPH",1,0,"06",,,,,,"24",52.31,4.71,,,',
      '15,3,"KXXX",5000,100,"ASPH",1,0,"01",40,-70,,,,"19",40.1,-70,,,',
      '16,2,"EHXX",5000,100,"ASPH",1,0,"01",40,-70,,,,"19",40.1,-70,,,',
    ].join("\n"),
  );

  it("keeps open runways of the airports we ship, rounded", () => {
    const out = buildRunways(rows, AIRPORTS, new Set(["AMS"]));
    expect(Object.keys(out)).toEqual(["AMS"]);
    expect(out.AMS).toHaveLength(2);
    expect(out.AMS?.[0]).toEqual(["18R", 52.3627, 4.71193, 183, "36L", 52.3286, 4.70884, 3, 3450]);
  });

  it("computes a missing heading from the two ends", () => {
    const out = buildRunways(rows, AIRPORTS, new Set(["AMS"]));
    const [leIdent, , , leHdg, heIdent, , , heHdg, length] = out.AMS?.[1] ?? [];
    expect([leIdent, heIdent]).toEqual(["09", "27"]);
    // Along a parallel the initial bearing east is just under 90, and west just over 270.
    expect(leHdg).toBeGreaterThanOrEqual(89);
    expect(leHdg).toBeLessThanOrEqual(90);
    expect(heHdg).toBeGreaterThanOrEqual(270);
    expect(heHdg).toBeLessThanOrEqual(271);
    expect(length).toBe(1524);
  });

  it("joins only the idents whose IATA we ship", () => {
    expect([...identToIata(AIRPORTS, new Set(["AMS"]))]).toEqual([["EHAM", "AMS"]]);
  });
});

describe("buildNavaids", () => {
  const rows = parseCsv(
    [
      '"id","filename","ident","name","type","frequency_khz","latitude_deg","longitude_deg"',
      '1,"a","SPL","Schiphol","VOR-DME",108400,52.332100,4.749900',
      '2,"b","NV","Schiphol Locator","NDB",332.0,52.151401,4.764801',
      '3,"c","SSB","Soesterberg","TACAN",,52.1283,5.2756',
      '4,"d","DMX","Only a DME","DME",110000,52,5',
      '5,"e","BAD","No position","VOR",100,,',
    ].join("\n"),
  );

  it("keeps the VOR and NDB families and TACAN, south to north", () => {
    expect(buildNavaids(rows)).toEqual([
      ["SSB", "TACAN", 52.1283, 5.2756],
      ["NV", "NDB", 52.1514, 4.7648],
      ["SPL", "VOR-DME", 52.3321, 4.7499],
    ]);
  });
});

describe("loader validation", () => {
  it("accepts what the build writes and rejects other shapes", () => {
    const out = buildRunways(
      parseCsv(
        `${RUNWAY_HEADER}\n10,1,"EHAM",11319,200,"ASPH",1,0,"18R",52.36,4.71,,183,,"36L",52.33,4.70,,3,`,
      ),
      AIRPORTS,
      new Set(["AMS"]),
    );
    expect(parseRunways(out)).toBe(out);
    expect(() => parseRunways([])).toThrow();
    expect(() => parseRunways({ AMS: [["18R", 1]] })).toThrow();
    expect(parseNavaids([["NV", "NDB", 52, 4]])).toHaveLength(1);
    expect(() => parseNavaids([[42, "NDB", 52, 4]])).toThrow();
    expect(() => parseNavaids([["NV", 42, 52, 4]])).toThrow();
    expect(() => parseNavaids([["NV", "NDB", "52", 4]])).toThrow();
    expect(() => parseNavaids([["NV", "NDB", 52, Number.NaN]])).toThrow();
    expect(() => parseNavaids([["NV", "NDB", 52, 4, 332]])).toThrow();
  });
});
