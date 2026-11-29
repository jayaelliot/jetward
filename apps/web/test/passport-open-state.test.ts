import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  initialOpen,
  OPEN_KEY,
  readOpen,
  resolveOpen,
  sameOpen,
  toggled,
  writeOpen,
  type YearOpenInfo,
} from "../src/pages/passport/open-state.ts";

const years: YearOpenInfo[] = [
  { id: "year-2026", hasStamps: false, fresh: false },
  { id: "year-2025", hasStamps: true, fresh: false },
  { id: "year-2024", hasStamps: true, fresh: false },
];

describe("resolveOpen", () => {
  it("first visit: only the newest year with stamps is open", () => {
    expect(resolveOpen(null, years)).toEqual({ "year-2025": true });
  });
  it("stored state wins, and unknown ids are closed", () => {
    const r = resolveOpen({ "year-2024": true, "year-2025": false }, years);
    expect(!!r["year-2024"]).toBe(true);
    expect(!!r["year-2025"]).toBe(false);
    expect(!!r["year-2026"]).toBe(false);
  });
  it("an empty stored object is a stored state: nothing opens by default", () => {
    expect(resolveOpen({}, years)).toEqual({});
  });
  it("a year with a fresh stamp is opened whatever is stored", () => {
    const fresh = years.map((y) => (y.id === "year-2024" ? { ...y, fresh: true } : y));
    expect(resolveOpen({ "year-2024": false }, fresh)["year-2024"]).toBe(true);
    expect(resolveOpen(null, fresh)).toEqual({ "year-2025": true, "year-2024": true });
  });
  it("keeps other stored ids (records, top lists)", () => {
    expect(resolveOpen({ "rec-Flights": true, "top-routes": false }, years)).toEqual({
      "rec-Flights": true,
      "top-routes": false,
    });
  });
  it("no stamps anywhere: nothing opens", () => {
    expect(resolveOpen(null, [{ id: "year-2026", hasStamps: false, fresh: false }])).toEqual({});
  });
});

describe("toggled / sameOpen", () => {
  it("flips one id without touching the others", () => {
    const a = { x: true };
    expect(toggled(a, "x")).toEqual({ x: false });
    expect(toggled(a, "y")).toEqual({ x: true, y: true });
    expect(a).toEqual({ x: true });
  });
  it("treats false and missing alike", () => {
    expect(sameOpen({ a: false }, {})).toBe(true);
    expect(sameOpen({ a: true }, {})).toBe(false);
  });
});

describe("storage", () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("round-trips per user", () => {
    writeOpen("u1", { "year-2025": true, "rec-Flights": false });
    expect(readOpen("u1")).toEqual({ "year-2025": true, "rec-Flights": false });
    expect(readOpen("u2")).toBeNull();
    expect([...store.keys()][0]?.startsWith(OPEN_KEY)).toBe(true);
  });
  it("reads null for junk", () => {
    store.set(`${OPEN_KEY}:u1`, "[1,2]");
    expect(readOpen("u1")).toBeNull();
    store.set(`${OPEN_KEY}:u1`, "not json");
    expect(readOpen("u1")).toBeNull();
    store.set(`${OPEN_KEY}:u1`, '{"a":true,"b":"yes"}');
    expect(readOpen("u1")).toEqual({ a: true });
  });
  it("has no user: reads null and writes nothing", () => {
    writeOpen(null, { a: true });
    expect(store.size).toBe(0);
    expect(readOpen(null)).toBeNull();
  });
  it("survives blocked storage", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    expect(readOpen("u1")).toBeNull();
    expect(() => writeOpen("u1", { a: true })).not.toThrow();
  });
});

describe("initialOpen (the state a Booklet starts with)", () => {
  const store = new Map<string, string>();
  let reads = 0;
  const model = {
    years: [
      { year: 2026, stamps: [] },
      { year: 2025, stamps: [{ country: "DE" }] },
      { year: 2024, stamps: [{ country: "US" }] },
    ],
  };
  beforeEach(() => {
    store.clear();
    reads = 0;
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => {
        reads++;
        return store.get(k) ?? null;
      },
      setItem: (k: string, v: string) => void store.set(k, v),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("no user id yet: the defaults, and storage is not touched", () => {
    store.set(`${OPEN_KEY}:u1`, JSON.stringify({ "year-2024": true }));
    expect(initialOpen(null, model)).toEqual({ "year-2025": true });
    expect(reads).toBe(0);
    expect(store.size).toBe(1);
  });
  it("a real id with a saved record: the saved record", () => {
    store.set(`${OPEN_KEY}:u1`, JSON.stringify({ "year-2024": true, "year-2025": false }));
    expect(initialOpen("u1", model)).toEqual({ "year-2024": true, "year-2025": false });
  });
  it("a real id with nothing saved: the defaults", () => {
    expect(initialOpen("u1", model)).toEqual({ "year-2025": true });
  });
});
