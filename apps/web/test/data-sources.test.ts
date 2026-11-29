import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SOURCE_GROUPS, sourceGroups } from "../src/lib/data-sources.ts";

const all = SOURCE_GROUPS.flatMap((g) => g.sources);

describe("data sources", () => {
  it("keeps the credits the sources' terms require", () => {
    const names = all.map((s) => s.name);
    for (const n of [
      "AeroDataBox",
      "adsb.lol",
      "OpenFreeMap",
      "OpenMapTiles",
      "Positron GL style",
      "OpenStreetMap contributors",
      "EOX Sentinel-2 cloudless",
      "NASA GIBS",
      "Natural Earth",
      "OurAirports",
      "mwgg/Airports",
      "OpenFlights",
      "Lucide",
      "visafreely.com",
      "MapLibre GL JS",
      "Cloudflare",
    ]) {
      expect(names).toContain(n);
    }
  });

  it("links the ODbL for the databases published under it", () => {
    for (const n of ["adsb.lol", "OpenStreetMap contributors", "OpenFlights"]) {
      const s = all.find((x) => x.name === n);
      expect(s?.license?.url).toContain("odbl");
    }
  });

  it("credits the satellite imagery: EOX with its licence, NASA GIBS with its sentence", () => {
    const eox = all.find((x) => x.name === "EOX Sentinel-2 cloudless");
    expect(eox?.url).toBe("https://cloudless.eox.at");
    expect(eox?.note).toContain(
      "EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2025)",
    );
    expect(eox?.used).toContain("non-commercial");
    expect(eox?.license?.label).toBe("CC BY-NC-SA 4.0");
    const gibs = all.find((x) => x.name === "NASA GIBS");
    expect(gibs?.url).toBe("https://earthdata.nasa.gov/gibs");
    expect(gibs?.note).toContain("Global Imagery Browse Services (GIBS)");
  });

  it("gives every source an https link and a note, in the six groups", () => {
    expect(SOURCE_GROUPS.map((g) => g.title)).toEqual([
      "Flight status",
      "Positions",
      "Map",
      "Reference data",
      "Entry rules",
      "Icons",
      "Hosting",
    ]);
    for (const s of all) {
      expect(s.url.startsWith("https://")).toBe(true);
      for (const l of [s.license, s.link]) if (l) expect(l.url.startsWith("https://")).toBe(true);
      expect(s.note.length).toBeGreaterThan(0);
    }
  });

  it("dates the visafreely.com credit like the bundled matrix", () => {
    const matrix = JSON.parse(
      readFileSync("../../packages/core/test/data/visa-matrix.synthetic.json", "utf8"),
    ) as {
      dataDate: string;
      source: string;
    };
    const dated = sourceGroups(matrix.dataDate)
      .flatMap((g) => g.sources)
      .find((x) => x.name === "visafreely.com");
    const [y, m, d] = matrix.dataDate.split("-").map(Number) as [number, number, number];
    const month = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", {
      month: "short",
      timeZone: "UTC",
    });
    expect(dated?.note).toContain(`data from ${d} ${month} ${y}`);
    // The date follows whatever data date it is given, and is absent without one.
    const other = sourceGroups("2027-03-05")
      .flatMap((g) => g.sources)
      .find((x) => x.name === "visafreely.com");
    expect(other?.note).toContain("data from 5 Mar 2027");
    for (const none of [null, undefined, "garbage"]) {
      const s = sourceGroups(none)
        .flatMap((g) => g.sources)
        .find((x) => x.name === "visafreely.com");
      expect(s?.note).not.toContain("data from");
    }
    const s = all.find((x) => x.name === "visafreely.com");
    expect(s?.note).toContain("honru09/visa-requirements-dataset");
    expect(s?.note).toContain("MIT licence");
    expect(s?.license?.label).toBe("CC BY 4.0");
    expect(s?.license?.url).toContain("creativecommons.org/licenses/by/4.0");
    expect(matrix.source).toContain("visafreely.com");
    expect(matrix.source).toContain("honru09");
  });
});
