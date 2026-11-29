import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  countryName,
  foldText,
  joinCountryNames,
  matchesCountry,
  searchCountries,
  sortCountries,
} from "../src/pages/where/country-names.ts";

const matrix = JSON.parse(
  readFileSync("../../packages/core/test/data/visa-matrix.synthetic.json", "utf8"),
) as {
  countries: string[];
};

describe("country names", () => {
  it("uses CLDR English names and falls back to the code", () => {
    expect(countryName("NL")).toBe("Netherlands");
    expect(countryName("nl")).toBe("Netherlands");
    expect(countryName("CI")).toMatch(/Ivoire/);
    expect(countryName("QQ")).toBe("QQ");
    expect(countryName("not a code")).toBe("NOT A CODE");
  });

  it("names every matrix country, with Kosovo covered", () => {
    for (const c of matrix.countries) expect(countryName(c).length).toBeGreaterThan(1);
    expect(countryName("XK")).toMatch(/Kosovo|XK/);
  });

  it("folds case, diacritics and punctuation", () => {
    expect(foldText("Côte d’Ivoire")).toBe("cote d ivoire");
    expect(foldText("  São  Tomé ")).toBe("sao tome");
  });
});

describe("country search", () => {
  const all = matrix.countries;

  it("matches the start of any word, ignoring case and diacritics", () => {
    expect(matchesCountry("CI", "cote")).toBe(true);
    expect(matchesCountry("CI", "ivoire")).toBe(true);
    expect(matchesCountry("CI", "COTE D'IV")).toBe(true);
    expect(matchesCountry("CI", "oire")).toBe(false);
    expect(matchesCountry("US", "united st")).toBe(true);
    expect(matchesCountry("US", "states")).toBe(true);
  });

  it("matches a two-letter query to the ISO code exactly", () => {
    expect(searchCountries(all, "nl")).toContain("NL");
    expect(searchCountries(all, "de")).toContain("DE");
    expect(matchesCountry("NL", "n")).toBe(true);
    expect(matchesCountry("DE", "nl")).toBe(false);
  });

  it("knows the aliases", () => {
    expect(searchCountries(all, "uk")).toContain("GB");
    expect(searchCountries(all, "britain")).toContain("GB");
    expect(searchCountries(all, "england")).toContain("GB");
    expect(searchCountries(all, "usa")).toContain("US");
    expect(searchCountries(all, "america")).toContain("US");
    expect(searchCountries(all, "uae")).toContain("AE");
    expect(searchCountries(all, "holland")).toContain("NL");
    expect(searchCountries(all, "czech republic")).toContain("CZ");
  });

  it("returns everything for an empty query, sorted by name, and nothing for nonsense", () => {
    const sorted = sortCountries(all);
    expect(searchCountries(all, "  ")).toEqual(sorted);
    const names = sorted.map(countryName);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "en")));
    expect(searchCountries(all, "qqqq")).toEqual([]);
  });

  it("joins names for the summary line", () => {
    expect(joinCountryNames(["NL"])).toBe("Netherlands");
    expect(joinCountryNames(["NL", "US"])).toBe("Netherlands and United States");
    expect(joinCountryNames(["NL", "US", "JP"])).toBe("Netherlands, United States and Japan");
    expect(joinCountryNames([])).toBe("");
  });
});
