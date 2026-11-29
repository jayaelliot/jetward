import { readFileSync } from "node:fs";
import { ENTRY_KINDS, entryKind, entryMap, summarize, type VisaMatrix } from "@jetward/core";
import { describe, expect, it } from "vitest";
import { landCopies, project, toScreen } from "../src/pages/passport/route-map.ts";
import {
  activeFilter,
  chipLabel,
  chipsFor,
  codesFor,
  drawCountries,
  entryView,
  kindsOf,
  MAP_ASPECT,
  nextFilter,
} from "../src/pages/where/entry-map.ts";
import { type WhereData, whereRow } from "../src/pages/where/where-row.ts";

const matrix = JSON.parse(
  readFileSync("../../packages/core/test/data/visa-matrix.synthetic.json", "utf8"),
) as VisaMatrix;
const ready: WhereData = { status: "ready", matrix };

describe("entry map geometry", () => {
  it("is about 0.633 high per unit of width and covers the world once", () => {
    expect(MAP_ASPECT).toBeCloseTo(0.633, 2);
    const { h, view } = entryView(390);
    expect(h).toBe(Math.round(390 * MAP_ASPECT));
    expect(view.s).toBeCloseTo(390 / (2 * Math.PI), 6);
    expect(view.centerLon).toBe(10);
  });

  it("puts 10°E mid-width, 82°N at the top and 60°S at the bottom", () => {
    const { w, h, view } = entryView(400);
    const mid = toScreen(project(0, 10, 10), view);
    expect(mid.x).toBeCloseTo(w / 2, 4);
    expect(toScreen(project(82, 10, 10), view).y).toBeCloseTo(0, 3);
    expect(toScreen(project(-60, 10, 10), view).y).toBeCloseTo(h, 0);
  });

  it("draws the world and one neighbour strip (the 180° seam is covered by the copy)", () => {
    const { w, view } = entryView(390);
    expect(landCopies(view, w).length).toBe(2);
  });
});

describe("the still map's draw list", () => {
  it("draws every country in its tier, home also outlined, and no data as land", () => {
    const shapes = [
      { id: "AA", d: "M0 0", area: 4 },
      { id: "BB", d: "M0 0", area: 3 },
      { id: "CC", d: "M0 0", area: 2 },
      { id: "DD", d: "M0 0", area: 1 },
      { id: "ZZ", d: "M0 0", area: 0 },
    ];
    const kinds = { AA: "home", BB: "voa", CC: "required", DD: "none" } as const;
    expect(drawCountries(shapes, kinds).map((c) => [c.id, c.fill, c.home])).toEqual([
      ["AA", "free", true],
      ["BB", "easy", false],
      ["CC", "req", false],
      ["DD", "none", false],
      ["ZZ", "land", false],
    ]);
  });

  it("keeps draw order and counts", () => {
    const map = entryMap(["DE"], matrix);
    const kinds = kindsOf(map, entryKind);
    expect(Object.keys(kinds).length).toBe(matrix.countries.length);
    expect(codesFor(kinds, "all").length).toBe(matrix.countries.length);
    expect(codesFor(kinds, "home")).toEqual(["DE"]);
  });
});

describe("chips", () => {
  const counts = summarize(entryMap(["DE"], matrix)).counts;
  const chips = chipsFor(counts, matrix.countries.length);

  it("starts with All and follows the rank order, leaving out empty kinds", () => {
    expect(chips[0]).toMatchObject({ filter: "all", word: "All" });
    const order = chips.slice(1).map((c) => c.filter);
    expect(order).toEqual(ENTRY_KINDS.filter((k) => counts[k] > 0));
    expect(chips.slice(1).every((c) => c.count > 0)).toBe(true);
  });

  it("taps: select, then the pressed chip goes back to All", () => {
    expect(nextFilter("all", "free")).toBe("free");
    expect(nextFilter("free", "eta")).toBe("eta");
    expect(nextFilter("eta", "eta")).toBe("all");
  });

  it("a filter whose chip has gone (the passports changed) counts as All", () => {
    const ofKind = (k: (typeof ENTRY_KINDS)[number]) => ({ ...counts, [k]: 0 });
    const gone = ENTRY_KINDS.find((k) => counts[k] > 0);
    if (!gone) throw new Error("the fixture has no kinds");
    const after = chipsFor(ofKind(gone), matrix.countries.length);
    expect(activeFilter(chips, gone)).toBe(gone);
    expect(activeFilter(after, gone)).toBe("all");
    expect(activeFilter(after, "all")).toBe("all");
  });

  it("names the count for screen readers", () => {
    expect(chipLabel({ filter: "free", word: "Visa-free", count: 92, kind: "free" })).toBe(
      "Visa-free, 92 countries",
    );
    expect(chipLabel({ filter: "home", word: "Home", count: 1, kind: "home" })).toBe(
      "Home, 1 country",
    );
  });
});

describe("whereRow", () => {
  it("asks for a passport when there is none", () => {
    const r = whereRow([], ready);
    expect(r.href).toBe("/passport/where");
    expect(r.title).toBe("Where can I go");
    expect(r.sub).toBe("Add your passport to see where it takes you");
    expect(r.spoken).toBe(r.sub);
    expect(whereRow([], { status: "error" }).sub).toBe(r.sub);
  });

  it("names the country for one passport and counts without a visa", () => {
    const n = summarize(entryMap(["DE"], matrix)).withoutVisa;
    const r = whereRow(["DE"], ready);
    expect(r.sub).toBe(`Germany passport · ${n} without a visa`);
    expect(r.spoken).toBe(`Germany passport, ${n} countries without a visa`);
  });

  it("counts the passports for two or three", () => {
    const n = summarize(entryMap(["DE", "US"], matrix)).withoutVisa;
    expect(whereRow(["DE", "US"], ready).sub).toBe(`2 passports · ${n} without a visa`);
    expect(whereRow(["DE", "US", "JP"], ready).sub).toMatch(/^3 passports · \d+ without a visa$/);
  });

  it("drops the count while loading and says so on error", () => {
    expect(whereRow(["DE"], { status: "loading" }).sub).toBe("1 passport");
    expect(whereRow(["DE", "US"], { status: "loading" }).sub).toBe("2 passports");
    expect(whereRow(["DE"], { status: "error" }).sub).toBe("Entry table not on this device yet");
  });

  it("says the rules are not installed when the server has no entry table", () => {
    const r = whereRow(["DE"], { status: "absent" });
    expect(r.sub).toBe("Entry rules aren't installed on this server");
    expect(whereRow([], { status: "absent" }).sub).toBe(r.sub);
  });

  it("ignores a saved passport the table does not know", () => {
    expect(whereRow(["ZZ"], ready).sub).toBe("Add your passport to see where it takes you");
  });
});
