import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  dataSourceLine,
  ENTRY_KINDS,
  type EntryResult,
  entriesByPassport,
  entryFor,
  entryHead,
  entryKind,
  entryLine,
  entryMap,
  entrySub,
  groupEntries,
  KIND_WORD,
  summarize,
  usablePassports,
  type VisaMatrix,
  viaMap,
  viaPassport,
} from "../src/visa/index.ts";

const real = JSON.parse(
  readFileSync(new URL("./data/visa-matrix.synthetic.json", import.meta.url), "utf8"),
) as VisaMatrix;

const r = (over: Partial<EntryResult>): EntryResult => ({
  category: "visa-free",
  days: null,
  viaPassport: "DE",
  label: "",
  ...over,
});

describe("entry words", () => {
  it("maps categories to kinds and keeps their order", () => {
    expect(entryKind(r({ category: "visa-on-arrival" }))).toBe("voa");
    expect(entryKind(r({ category: "e-visa" }))).toBe("evisa");
    expect(entryKind(r({ category: "no-admission" }))).toBe("none");
    expect(entryKind(r({ category: "unknown" }))).toBe("nodata");
    expect(ENTRY_KINDS).toHaveLength(8);
    for (const k of ENTRY_KINDS) expect(KIND_WORD[k].length).toBeGreaterThan(0);
  });

  it("writes the entry line, card head and sub line", () => {
    const eta = r({ category: "eta", eta: { name: "UK ETA", feeText: null, officialUrl: "x" } });
    expect(entryLine(r({ days: 90 }))).toBe("Visa-free, 90 days");
    expect(entryLine(r({}))).toBe("Visa-free");
    expect(entryLine(eta)).toBe("eTA needed, UK ETA");
    expect(entryLine(r({ category: "eta" }))).toBe("eTA needed");
    expect(entryLine(r({ category: "home" }))).toBe("Home");
    expect(entryLine(r({ category: "e-visa" }))).toBe("eVisa needed");
    expect(entryLine(r({ category: "unknown" }))).toBeNull();
    expect(entryHead(r({ category: "unknown" }))).toBe("No data");
    expect(entrySub(r({ days: 90 }))).toBe("Stays of up to 90 days.");
    expect(entrySub(r({ category: "home" }), "Germany")).toBe("You hold a Germany passport.");
    expect(entrySub(r({ category: "no-admission" }))).toContain("according to the data");
  });
});

describe("via rule", () => {
  it("shows via only when the passports give different results", () => {
    const agree = entriesByPassport(["DE", "FR"], "JP", real).map((x) => x.result);
    expect(viaPassport(entryFor(["DE", "FR"], "JP", real), agree)).toBeNull();
    const diff = entriesByPassport(["CN", "DE"], "US", real).map((x) => x.result);
    expect(viaPassport(entryFor(["CN", "DE"], "US", real), diff)).toBe("DE");
  });

  it("is null for one passport", () => {
    const one = entriesByPassport(["DE"], "JP", real).map((x) => x.result);
    expect(viaPassport(entryFor(["DE"], "JP", real), one)).toBeNull();
  });
});

describe("summary and groups", () => {
  const map = entryMap(["DE"], real);
  const s = summarize(map);

  it("counts every destination once; the hero is visa-free plus eTA, home excluded", () => {
    expect(Object.values(s.counts).reduce((a, b) => a + b, 0)).toBe(real.countries.length);
    expect(s.counts.home).toBe(1);
    expect(s.withoutVisa).toBe(s.counts.free + s.counts.eta);
    expect(s.withVisaEasy).toBe(s.counts.voa + s.counts.evisa);
    expect(s.withoutVisa).toBeGreaterThan(100);
  });

  it("groups in rank order with Home last and every destination covered", () => {
    const groups = groupEntries(map);
    expect(groups.reduce((n, g) => n + g.codes.length, 0)).toBe(real.countries.length);
    expect(groups.at(-1)?.kind).toBe("home");
    const free = groups.filter((g) => g.kind === "free" && g.key !== "free:none");
    const days = free.map((g) => Number(g.key.split(":")[1]));
    expect(days).toEqual([...days].sort((a, b) => b - a));
    const kinds = groups.map((g) => g.kind);
    expect(kinds.indexOf("free")).toBeLessThan(kinds.indexOf("eta"));
    expect(kinds.indexOf("eta")).toBeLessThan(kinds.indexOf("home"));
    expect(groups.find((g) => g.key === "eta:UK ETA")?.head).toBe("eTA · UK ETA");
    expect(groups.find((g) => g.key === "eta:ESTA")?.head).toBe("eTA · US ESTA");
    expect(groups.find((g) => g.key === "eta:ESTA")?.eta).toBe("ESTA");
  });

  it("puts a visa-free stay with no day count after the day groups, and unnamed eTAs in other", () => {
    const groups = groupEntries({
      A: r({ days: 30 }),
      B: r({ days: 90 }),
      C: r({ days: null }),
      D: r({ category: "eta" }),
      E: r({ category: "eta", eta: { name: "ESTA", feeText: null, officialUrl: "x" } }),
    });
    expect(groups.map((g) => g.head)).toEqual([
      "Visa-free · 90 days",
      "Visa-free · 30 days",
      "Visa-free · stay length not listed",
      "eTA · US ESTA",
      "eTA · other",
    ]);
  });
});

describe("data source line", () => {
  it("formats the date and flags data older than a year", () => {
    const now = new Date("2026-11-11T00:00:00Z");
    expect(dataSourceLine("2026-02-17", now)).toBe("visafreely.com data, 17 Feb 2026");
    expect(dataSourceLine("2025-11-10", now)).toBe(
      "visafreely.com data, 10 Nov 2025 · may be out of date",
    );
    expect(dataSourceLine("2025-11-12", now)).toBe("visafreely.com data, 12 Nov 2025");
    expect(dataSourceLine("garbage", now)).toBe("visafreely.com data");
  });
});

describe("usablePassports and viaMap", () => {
  it("drops unknown and duplicate passports and upper-cases", () => {
    expect(usablePassports(["de", "DE", "ZZ", "fr"], real)).toEqual(["DE", "FR"]);
  });

  it("has via only where passports differ", () => {
    const passports = ["CN", "DE"];
    const best = entryMap(passports, real);
    const via = viaMap(passports, real, best);
    expect(via.US).toBe("DE");
    expect(Object.keys(via)).toEqual(Object.keys(best));
    const same = viaMap(["DE", "FR"], real, entryMap(["DE", "FR"], real));
    expect(same.JP).toBeNull();
  });

  it("is all null with one passport", () => {
    const best = entryMap(["DE"], real);
    expect(Object.values(viaMap(["DE"], real, best)).every((v) => v === null)).toBe(true);
  });
});
