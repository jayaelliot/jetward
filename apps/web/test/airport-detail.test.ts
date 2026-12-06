import { describe, expect, it } from "vitest";
import {
  AIRPORT_DETAIL_KEY,
  ALL_DETAIL_ON,
  anyDetailOn,
  DETAIL_KEY,
  DETAIL_KINDS,
  readDetailPrefs,
  writeDetailPrefs,
} from "../src/map/airport-detail.ts";

function memory() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  };
}

const throwing = {
  getItem: (): string | null => {
    throw new Error("SecurityError");
  },
  setItem: () => {
    throw new Error("QuotaExceededError");
  },
};

describe("airport detail preferences", () => {
  it("are all on when nothing is saved", () => {
    expect(readDetailPrefs(memory())).toEqual(ALL_DETAIL_ON);
    expect(readDetailPrefs(null)).toEqual(ALL_DETAIL_ON);
    expect(readDetailPrefs(undefined)).toEqual(ALL_DETAIL_ON);
  });

  it("remember each kind on its own", () => {
    const s = memory();
    writeDetailPrefs(s, { ...ALL_DETAIL_ON, tags: false, ndb: false });
    const back = readDetailPrefs(s);
    expect(back.tags).toBe(false);
    expect(back.ndb).toBe(false);
    expect(back.runways && back.vor && back.gates && back.ownGate).toBe(true);
  });

  it("treat anything but an explicit false as on, and survive junk", () => {
    const s = memory();
    s.setItem(DETAIL_KEY, JSON.stringify({ tags: "no", runways: 0, vor: false }));
    expect(readDetailPrefs(s)).toEqual({ ...ALL_DETAIL_ON, vor: false });
    s.setItem(DETAIL_KEY, "not json");
    expect(readDetailPrefs(s)).toEqual(ALL_DETAIL_ON);
    s.setItem(DETAIL_KEY, "null");
    expect(readDetailPrefs(s)).toEqual(ALL_DETAIL_ON);
  });

  it("carry the old single switch over: off hides everything but the flight's gate", () => {
    const s = memory();
    s.setItem(AIRPORT_DETAIL_KEY, "0");
    expect(readDetailPrefs(s)).toEqual({
      tags: false,
      runways: false,
      vor: false,
      ndb: false,
      gates: false,
      ownGate: true,
    });
    const on = memory();
    on.setItem(AIRPORT_DETAIL_KEY, "1");
    expect(readDetailPrefs(on)).toEqual(ALL_DETAIL_ON);
  });

  it("prefer the new record over the old switch", () => {
    const s = memory();
    s.setItem(AIRPORT_DETAIL_KEY, "0");
    writeDetailPrefs(s, ALL_DETAIL_ON);
    expect(readDetailPrefs(s)).toEqual(ALL_DETAIL_ON);
  });

  it("work without storage: reads fall back to on, writes are dropped", () => {
    expect(readDetailPrefs(throwing)).toEqual(ALL_DETAIL_ON);
    expect(() => writeDetailPrefs(throwing, ALL_DETAIL_ON)).not.toThrow();
    expect(() => writeDetailPrefs(null, ALL_DETAIL_ON)).not.toThrow();
  });

  it("light the map button while any kind shows", () => {
    expect(anyDetailOn(ALL_DETAIL_ON)).toBe(true);
    const none = Object.fromEntries(DETAIL_KINDS.map((k) => [k, false])) as typeof ALL_DETAIL_ON;
    expect(anyDetailOn(none)).toBe(false);
    expect(anyDetailOn({ ...none, ownGate: true })).toBe(true);
  });
});
