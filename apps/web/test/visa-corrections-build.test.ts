import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { validateCorrections } from "../../../scripts/ref/visa-corrections.mjs";

/** Snapshot: AA, BB, CC; every pair visa-required, AA -> CC visa-free 90. */
const snapshot = (passport: string, destination: string): [string, number | null] | undefined => {
  const codes = ["AA", "BB", "CC"];
  if (!codes.includes(passport) || !codes.includes(destination)) return undefined;
  if (passport === destination) return ["home", null];
  if (passport === "AA" && destination === "CC") return ["visa-free", 90];
  return ["visa-required", null];
};

const good = {
  passport: "AA",
  destination: "BB",
  category: "visa-free",
  days: 30,
  from: "2026-02-17",
  until: "2026-12-31",
  source: "https://example.org/notice",
  checked: "2026-11-13",
};

describe("validateCorrections", () => {
  it("passes a good correction through as an override", () => {
    expect(validateCorrections([good], snapshot)).toEqual([
      {
        passport: "AA",
        destination: "BB",
        category: "visa-free",
        days: 30,
        until: "2026-12-31",
        checked: "2026-11-13",
        source: "https://example.org/notice",
      },
    ]);
  });

  it("accepts a null until and null days", () => {
    const [o] = validateCorrections([{ ...good, until: null, days: null }], snapshot);
    expect(o).toMatchObject({ until: null, days: null });
  });

  it.each([
    ["an unknown passport", { passport: "ZZ" }, /unknown passport or destination/],
    ["an unknown destination", { destination: "ZZ" }, /unknown passport or destination/],
    ["an unknown category", { category: "free-ish" }, /unknown category/],
    ["the home diagonal", { destination: "AA" }, /home country/],
    ["a bad date", { from: "17/02/2026" }, /from must be/],
    ["until before from", { until: "2026-01-01" }, /until is before from/],
    ["days on a non-visa-free category", { category: "e-visa" }, /days only applies/],
    ["a non-https source", { source: "http://example.org" }, /https/],
    ["a value equal to the snapshot", { destination: "CC", days: 90 }, /same as the snapshot/],
  ])("fails loudly on %s", (_name, patch, message) => {
    expect(() => validateCorrections([{ ...good, ...patch }], snapshot)).toThrow(message);
  });

  it("fails on a duplicate", () => {
    expect(() => validateCorrections([good, good], snapshot)).toThrow(/duplicate/);
  });

  it("accepts the shipped corrections file shape", () => {
    const file = JSON.parse(
      readFileSync(new URL("../../../scripts/ref/visa-corrections.json", import.meta.url), "utf8"),
    );
    expect(Array.isArray(file)).toBe(true);
  });

  it("accepts an empty list (nothing to correct)", () => {
    expect(validateCorrections([], snapshot)).toEqual([]);
  });
});
