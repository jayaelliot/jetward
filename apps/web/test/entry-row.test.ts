import { readFileSync } from "node:fs";
import { entryMap, summarize, type VisaMatrix } from "@jetward/core";
import { describe, expect, it } from "vitest";
import { type EntryRowInput, entryRowModel } from "../src/flights/entry-row.ts";
import { heroSub, moreLine, summarySentence, withLine } from "../src/pages/where/where-text.ts";

const matrix = JSON.parse(
  readFileSync("../../packages/core/test/data/visa-matrix.synthetic.json", "utf8"),
) as VisaMatrix;

const base: EntryRowInput = {
  role: "traveller",
  status: "scheduled",
  step: 0,
  originCountry: "DE",
  destCountry: "US",
  destIata: "JFK",
  passports: ["DE"],
  matrix,
};

describe("entryRowModel show-conditions", () => {
  it("shows an own, upcoming, international flight", () => {
    const m = entryRowModel(base);
    expect(m).not.toBeNull();
    expect(m?.country).toBe("US");
    expect(m?.value).toMatch(/^eTA needed, ESTA$/);
    expect(m?.spoken).toBe("Entry: eTA needed, ESTA. Show details.");
  });

  it("hides followed flights, no passport, and a missing table", () => {
    expect(entryRowModel({ ...base, role: "follower" })).toBeNull();
    expect(entryRowModel({ ...base, passports: [] })).toBeNull();
    expect(entryRowModel({ ...base, passports: ["ZZ"] })).toBeNull();
    expect(entryRowModel({ ...base, matrix: null })).toBeNull();
  });

  it("hides cancelled, diverted and landed flights", () => {
    expect(entryRowModel({ ...base, status: "cancelled", step: null })).toBeNull();
    expect(entryRowModel({ ...base, status: "diverted", step: 2 })).toBeNull();
    expect(entryRowModel({ ...base, step: 3 })).toBeNull();
    expect(entryRowModel({ ...base, step: 2 })).not.toBeNull();
  });

  it("hides unknown, domestic and Schengen arrivals", () => {
    expect(entryRowModel({ ...base, destCountry: null })).toBeNull();
    expect(entryRowModel({ ...base, originCountry: null })).toBeNull();
    expect(entryRowModel({ ...base, originCountry: "US" })).toBeNull();
    expect(entryRowModel({ ...base, originCountry: "FR", destCountry: "DE" })).toBeNull();
  });

  it("hides home and no-data results", () => {
    expect(
      entryRowModel({ ...base, originCountry: "US", destCountry: "DE", passports: ["DE"] }),
    ).toBeNull();
    expect(entryRowModel({ ...base, destCountry: "ZZ" })).toBeNull();
  });

  it("adds via only when the passports differ", () => {
    const diff = entryRowModel({ ...base, passports: ["CN", "DE"] });
    expect(diff?.value.endsWith(" · via DE")).toBe(true);
    const same = entryRowModel({ ...base, destCountry: "JP", passports: ["DE", "FR"] });
    expect(same?.value).not.toContain("via");
  });
});

describe("summary words", () => {
  it("handles the singular and the hidden line", () => {
    expect(heroSub(1)).toBe("country you can enter without a visa");
    expect(heroSub(0)).toBe("countries you can enter without a visa");
    expect(moreLine(0)).toBeNull();
    expect(moreLine(12)).toBe("12 more with a visa on arrival or an eVisa");
  });

  it("names the passports", () => {
    expect(withLine(["DE"])).toBe("With your Germany passport");
    expect(withLine(["DE", "US"])).toBe("With your Germany and United States passports");
    expect(withLine(["DE", "US", "JP"])).toBe(
      "With your Germany, United States and Japan passports",
    );
  });

  it("writes one sentence for screen readers", () => {
    const s = summarize(entryMap(["DE"], matrix));
    const text = summarySentence(s, ["DE"]);
    expect(text).toContain(`${s.withoutVisa} countries you can enter without a visa`);
    expect(text.endsWith("With your Germany passport.")).toBe(true);
  });
});
