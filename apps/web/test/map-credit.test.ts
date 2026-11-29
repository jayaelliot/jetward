import { describe, expect, it } from "vitest";
import { creditParts } from "../src/shell/MapCredit.tsx";

/* The map credit: what it names for each look of the map. */

describe("creditParts", () => {
  it("names OpenFreeMap, OpenMapTiles and OpenStreetMap on the Map, each part whole", () => {
    expect(creditParts({ offline: false, satellite: false })).toEqual([
      "© OpenFreeMap",
      "© OpenMapTiles",
      "© OpenStreetMap",
    ]);
  });

  it("adds EOX and NASA GIBS in Satellite, keeping the label credit", () => {
    const parts = creditParts({ offline: false, satellite: true });
    const text = parts.join(" ");
    expect(parts).toHaveLength(2); // two rows: imagery, labels
    expect(parts[0]).toMatch(/^Imagery: /);
    expect(parts[1]).toBe("Labels: © OpenFreeMap © OpenMapTiles © OpenStreetMap");
    expect(text).toContain(
      "EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2025)",
    );
    expect(text).toContain("NASA GIBS Blue Marble");
  });

  it("names the outline map offline, whatever the choice", () => {
    expect(creditParts({ offline: true, satellite: true })).toEqual([
      "Offline map · Natural Earth",
    ]);
    expect(creditParts({ offline: true })).toEqual(["Offline map · Natural Earth"]);
  });
});
