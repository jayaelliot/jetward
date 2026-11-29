import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildGates } from "../../../../scripts/ref/airport-detail.mjs";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("buildGates", () => {
  const node = (lat: number, lon: number, tags?: Record<string, string>) => ({
    type: "node",
    lat,
    lon,
    tags,
  });

  it("writes [ref, lat, lon] to 5 decimals, falling back to the name", () => {
    const out = buildGates([
      node(52.3086123, 4.7639987, { aeroway: "gate", ref: "B32" }),
      node(52.31, 4.77, { aeroway: "gate", name: "Gate 7" }),
    ]);
    expect(out).toEqual([
      ["B32", 52.30861, 4.764],
      ["Gate 7", 52.31, 4.77],
    ]);
  });

  it("skips nameless gates and nodes without a position, and keeps a repeat once", () => {
    const out = buildGates([
      node(52.3, 4.7, { aeroway: "gate" }),
      node(52.3, 4.7, { aeroway: "gate", ref: "  " }),
      { type: "node", tags: { ref: "A1" } },
      { type: "way", tags: { ref: "A2" } },
      node(52.3, 4.7, { ref: "A3" }),
      node(52.3, 4.7, { ref: "A3" }),
      node(52.3, 4.71, { ref: "A3" }),
    ]);
    expect(out).toEqual([
      ["A3", 52.3, 4.7],
      ["A3", 52.3, 4.71],
    ]);
  });
});

describe("gate data", () => {
  it("accepts what the build writes, and rejects other shapes", async () => {
    const { parseGates } = await import("../../src/ref/gates.ts");
    const rows = [["B32", 52.3, 4.76]];
    expect(parseGates(rows)).toBe(rows);
    expect(() => parseGates({})).toThrow();
    expect(() => parseGates([["B32", 52.3]])).toThrow();
    expect(() => parseGates([[32, 52.3, 4.76]])).toThrow();
    expect(() => parseGates([["B32", "52.3", 4.76]])).toThrow();
    expect(() => parseGates([["B32", Number.NaN, 4.76]])).toThrow();
  });

  it("is valid in the committed file", async () => {
    const { parseGates } = await import("../../src/ref/gates.ts");
    const file = new URL("../../public/ref/gates.json", import.meta.url);
    const rows = parseGates(JSON.parse(readFileSync(file, "utf8")));
    expect(rows.length).toBeGreaterThan(10_000);
  });

  it("fetches once, and tries again after a failure", async () => {
    const { loadGates } = await import("../../src/ref/gates.ts");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValue({ ok: true, json: async () => [["B32", 52.3, 4.76]] });
    vi.stubGlobal("fetch", fetchMock);
    await expect(loadGates()).rejects.toThrow("gates 503");
    const rows = await loadGates();
    expect(rows).toEqual([["B32", 52.3, 4.76]]);
    expect(await loadGates()).toBe(rows);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledWith("/ref/gates.json");
  });
});
