import { readFileSync } from "node:fs";
import { entryFor, entryMap, type VisaMatrix } from "@jetward/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { countryPaths } from "../src/pages/where/countries.ts";
import {
  getEntryData,
  isVisaMatrix,
  loadEntryData,
  resetEntryData,
  retryEntryData,
} from "../src/ref/entry-data.ts";

const matrixJson = readFileSync("../../packages/core/test/data/visa-matrix.synthetic.json", "utf8");
const countriesJson = readFileSync("public/map/countries-110m.json", "utf8");

const sq = (id: string, x: number, size: number) => ({
  properties: { id },
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [x, 0],
        [x + size, 0],
        [x + size, size],
        [x, size],
        [x, 0],
      ],
    ],
  },
});

describe("countryPaths", () => {
  it("sorts by bounding-box area, largest first, and leaves Antarctica out", () => {
    const out = countryPaths({
      noShape: ["MC"],
      features: [sq("SMALL", 0, 1), sq("AQ", 0, 90), sq("BIG", 0, 40), sq("MID", 0, 10)],
    });
    expect(out.paths.map((p) => p.id)).toEqual(["BIG", "MID", "SMALL"]);
    expect(out.noShape).toEqual(["MC"]);
    expect(out.paths[0]?.d.startsWith("M0 ")).toBe(true);
    expect(out.paths[0]?.d.endsWith("Z")).toBe(true);
  });

  it("skips empty geometry and keeps holes as extra subpaths", () => {
    const ring = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 0],
    ];
    const out = countryPaths({
      features: [
        { properties: { id: "XX" }, geometry: null },
        { properties: { id: "HOLE" }, geometry: { type: "Polygon", coordinates: [ring, ring] } },
      ],
    });
    expect(out.paths.map((p) => p.id)).toEqual(["HOLE"]);
    expect(out.paths[0]?.d.match(/M/g)).toHaveLength(2);
  });

  it("builds the bundled file: AQ is not drawn, territories without a matrix row are known", () => {
    const shapes = countryPaths(JSON.parse(countriesJson));
    const matrix = JSON.parse(matrixJson) as VisaMatrix;
    expect(shapes.paths.length).toBeGreaterThan(150);
    expect(shapes.paths.some((p) => p.id === "AQ")).toBe(false);
    const missing = shapes.paths.filter((p) => !matrix.countries.includes(p.id)).map((p) => p.id);
    // Territories the matrix has no row for: the map draws them as "No data".
    expect(missing.sort()).toEqual(["EH", "FK", "GL", "NC", "PR", "TF"]);
    for (let i = 1; i < shapes.paths.length; i++) {
      expect((shapes.paths[i - 1] as { area: number }).area).toBeGreaterThanOrEqual(
        (shapes.paths[i] as { area: number }).area,
      );
    }
  });
});

describe("entry data loader", () => {
  beforeEach(() => {
    resetEntryData();
    vi.unstubAllGlobals();
  });

  it("accepts the bundled matrix and rejects a corrupt one", () => {
    const m = JSON.parse(matrixJson);
    expect(isVisaMatrix(m)).toBe(true);
    expect(isVisaMatrix({ ...m, rows: null })).toBe(false);
    expect(isVisaMatrix({ ...m, countries: "AL" })).toBe(false);
    expect(isVisaMatrix(null)).toBe(false);
  });

  it("accepts a matrix without overrides and rejects malformed ones", () => {
    const m = JSON.parse(matrixJson);
    const { overrides: _gone, ...old } = m;
    expect(isVisaMatrix(old)).toBe(true);
    expect(isVisaMatrix({ ...m, overrides: "x" })).toBe(false);
    expect(isVisaMatrix({ ...m, overrides: [{ passport: 1 }] })).toBe(false);
  });

  it("loads once, then serves the cache; the matrix works with core", async () => {
    const fetchMock = vi.fn(async () => new Response(matrixJson));
    vi.stubGlobal("fetch", fetchMock);
    expect(getEntryData().status).toBe("loading");
    const [a, b] = await Promise.all([loadEntryData(), loadEntryData()]);
    expect(a.status).toBe("ready");
    expect(b).toBe(a);
    await loadEntryData();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const matrix = getEntryData().matrix as VisaMatrix;
    expect(entryFor(["DE"], "DE", matrix).category).toBe("home");
    expect(Object.keys(entryMap(["DE"], matrix))).toHaveLength(matrix.countries.length);
  });

  // The public repository does not ship the dataset: a server without the file answers 404, or
  // (single-page fallback) the app's own HTML page. Both mean "not installed", not "broken".
  it("says absent when the file is missing, with no crash, and recovers once it exists", async () => {
    vi.stubGlobal("fetch", async () => new Response("not found", { status: 404 }));
    const missing = await loadEntryData();
    expect(missing).toEqual({ status: "absent", matrix: null });
    expect(getEntryData().status).toBe("absent");
    vi.stubGlobal(
      "fetch",
      async () => new Response("<!doctype html><html><body></body></html>", { status: 200 }),
    );
    expect((await retryEntryData()).status).toBe("absent");
    vi.stubGlobal("fetch", async () => new Response(matrixJson));
    expect((await retryEntryData()).status).toBe("ready");
  });

  it("reports an error for a failed or corrupt file, and retry recovers", async () => {
    vi.stubGlobal("fetch", async () => new Response("oops", { status: 500 }));
    expect((await loadEntryData()).status).toBe("error");
    vi.stubGlobal("fetch", async () => new Response("{not json"));
    expect((await retryEntryData()).status).toBe("error");
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("offline");
    });
    expect((await retryEntryData()).status).toBe("error");
    vi.stubGlobal("fetch", async () => new Response(matrixJson));
    expect((await retryEntryData()).status).toBe("ready");
  });
});
