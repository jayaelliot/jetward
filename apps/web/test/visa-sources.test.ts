import { describe, expect, it } from "vitest";
import {
  classifyHonru,
  diffCategories,
  encodeMatrix,
  parseHonru,
  parseTidy,
  tidyCategory,
  validateWatch,
} from "../../../scripts/ref/visa-sources.mjs";

const HEADER =
  "passport_code,passport,destination_code,destination,status,max_stay_days,verified,last_verified,source_url,source_name";

/** A 199 x 198 honru09-style CSV: every pair visa required, with `patch` rows replaced. */
function fixture(patch: Record<string, string> = {}, dropRow?: string): string {
  const codes = Array.from({ length: 199 }, (_, i) => {
    const a = String.fromCharCode(65 + Math.floor(i / 26));
    const b = String.fromCharCode(65 + (i % 26));
    return a + b;
  });
  const lines = [HEADER];
  for (const p of codes) {
    for (const d of codes) {
      if (p === d || `${p}>${d}` === dropRow) continue;
      lines.push(
        patch[`${p}>${d}`] ??
          `${p},Name ${p},${d},Name ${d},visa required,,False,,https://example.org,"Source, with comma"`,
      );
    }
  }
  return `${lines.join("\n")}\n`;
}

const row = (p: string, d: string, status: string, days = "", verified = "2026-11-05") =>
  `${p},Name ${p},${d},Name ${d},${status},${days},True,${verified},https://example.org,"Src, one"`;

describe("classifyHonru", () => {
  it.each([
    ["visa free", "30", ["visa-free", 30]],
    ["visa free", "", ["visa-free", null]],
    ["visa on arrival", "30", ["visa-on-arrival", null]],
    ["eta", "90", ["eta", null]],
    ["e-visa", "30", ["e-visa", null]],
    ["visa required", "", ["visa-required", null]],
    ["no admission", "", ["no-admission", null]],
    [" Visa Free ", " 90 ", ["visa-free", 90]],
  ])("%s / %s", (status, days, expected) => {
    expect(classifyHonru(status, days)).toEqual(expected);
  });

  it("fails on an unknown status or bad days", () => {
    expect(() => classifyHonru("freedom", "")).toThrow(/Unknown visa status/);
    expect(() => classifyHonru("visa free", "0")).toThrow(/max_stay_days/);
    expect(() => classifyHonru("visa free", "400")).toThrow(/max_stay_days/);
    expect(() => classifyHonru("visa free", "unlimited")).toThrow(/max_stay_days/);
  });
});

describe("parseHonru", () => {
  const today = new Date("2026-11-13T12:00:00Z");

  it("reads 199 x 198 routes, quoted commas included, and finds the newest last_verified", () => {
    const text = fixture({
      "AA>AB": row("AA", "AB", "visa free", "90", "2026-11-11"),
      "AA>AC": row("AA", "AC", "eta", "", "2026-11-05"),
      "AB>AA": row("AB", "AA", "e-visa", "", "not a date"),
    });
    const parsed = parseHonru(text, { today });
    expect(parsed.countries).toHaveLength(199);
    expect(parsed.cells.size).toBe(199 * 198);
    expect(parsed.cells.get("AA>AB")).toEqual(["visa-free", 90]);
    expect(parsed.cells.get("AA>AC")).toEqual(["eta", null]);
    expect(parsed.cells.get("AB>AA")).toEqual(["e-visa", null]);
    expect(parsed.cells.get("AA>AD")).toEqual(["visa-required", null]);
    expect(parsed.latestVerified).toBe("2026-11-11");
  });

  it("has no latestVerified when no row carries a usable date, and ignores future dates", () => {
    expect(parseHonru(fixture(), { today }).latestVerified).toBeNull();
    const future = fixture({ "AA>AB": row("AA", "AB", "eta", "", "2099-01-01") });
    expect(parseHonru(future, { today }).latestVerified).toBeNull();
  });

  it("fails loudly on a changed shape", () => {
    expect(() => parseHonru(fixture({}, "AA>AB"), { today })).toThrow(/Expected 39402 routes/);
    expect(() => parseHonru(fixture({ "AA>AB": row("AA", "AB", "maybe") }), { today })).toThrow(
      /Unknown visa status/,
    );
    expect(() => parseHonru(fixture({ "AA>AB": row("AA", "AA", "visa free") }), { today })).toThrow(
      /home row/,
    );
    expect(() => parseHonru(fixture().replace("status", "state"), { today })).toThrow(/column/);
    expect(() => parseHonru(HEADER, { today })).toThrow(/no rows/);
    expect(() => parseHonru(`${fixture()}${row("AA", "AB", "eta")}\n`, { today })).toThrow(
      /Duplicate pair/,
    );
  });
});

describe("encodeMatrix", () => {
  it("synthesises the home diagonal and shares category slots", () => {
    const cells = new Map<string, [string, number | null]>([
      ["AA>BB", ["visa-free", 90]],
      ["BB>AA", ["visa-required", null]],
    ]);
    const { categories, rows } = encodeMatrix(["AA", "BB"], cells);
    expect(categories).toEqual([
      ["home", null],
      ["visa-free", 90],
      ["visa-required", null],
    ]);
    expect(rows).toEqual({ AA: "01", BB: "20" });
  });

  it("fails on a missing pair", () => {
    expect(() => encodeMatrix(["AA", "BB"], new Map())).toThrow(/Missing pair AA -> BB/);
  });

  it("round-trips the parsed fixture with the diagonal as home", () => {
    const { countries, cells } = parseHonru(fixture(), { today: new Date("2026-11-13") });
    const { categories, rows } = encodeMatrix(countries, cells);
    expect(rows.AA?.[0]).toBe("0");
    expect(categories[0]).toEqual(["home", null]);
    expect(rows.AA).toHaveLength(199);
  });
});

describe("cross-check", () => {
  const matrix = (() => {
    const cells = new Map<string, [string, number | null]>([
      ["AA>BB", ["visa-free", 90]],
      ["AA>CC", ["eta", null]],
      ["BB>AA", ["visa-required", null]],
      ["BB>CC", ["e-visa", null]],
      ["CC>AA", ["visa-free", 30]],
      ["CC>BB", ["visa-required", null]],
    ]);
    const countries = ["AA", "BB", "CC"];
    return { countries, ...encodeMatrix(countries, cells) };
  })();

  it("reads the tidy CSV, numbers as visa-free", () => {
    const other = parseTidy(
      "Passport,Destination,Requirement\nAA,AA,-1\nAA,BB,60\nAA,CC,visa on arrival\nBB,AA,visa required\n",
    );
    expect(other.get("AA>AA")).toBe("home");
    expect(other.get("AA>BB")).toBe("visa-free");
    expect(other.get("AA>CC")).toBe("visa-on-arrival");
    expect(() => tidyCategory("sometimes")).toThrow(/Unknown value/);
    expect(() => parseTidy("Passport,Destination,Requirement\n")).toThrow(/no rows/);
  });

  it("counts every category disagreement, ignores day counts, lists only the watched passports", () => {
    const other = new Map([
      ["AA>BB", "visa-free"], // same category, days differ in ours: no disagreement
      ["AA>CC", "visa-on-arrival"], // differs
      ["BB>AA", "visa-required"],
      ["BB>CC", "visa-free"], // differs
      ["CC>AA", "visa-free"],
      ["CC>BB", "eta"], // differs
      ["AA>AA", "home"], // diagonal: skipped
    ]);
    const result = diffCategories(matrix, other, ["BB", "AA"]);
    expect(result.compared).toBe(6);
    expect(result.total).toBe(3);
    expect(result.watched).toEqual([
      { passport: "AA", destination: "CC", ours: "eta", theirs: "visa-on-arrival" },
      { passport: "BB", destination: "CC", ours: "e-visa", theirs: "visa-free" },
    ]);
  });

  it("skips pairs the other source lacks and takes an empty watch list", () => {
    const result = diffCategories(matrix, new Map([["AA>CC", "visa-free"]]), []);
    expect(result).toEqual({ compared: 1, total: 1, watched: [] });
  });

  it("validates the watch list", () => {
    expect(validateWatch(["AA"], ["AA", "BB"])).toEqual(["AA"]);
    expect(validateWatch([], ["AA"])).toEqual([]);
    expect(() => validateWatch(["ZZ"], ["AA"])).toThrow(/unknown passport/);
    expect(() => validateWatch("DE", ["DE"])).toThrow(/list/);
  });
});
