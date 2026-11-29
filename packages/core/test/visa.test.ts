import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ETA_TABLE,
  type EtaInfo,
  type EtaTable,
  entryFor,
  entryMap,
  hideEntryLine,
  isSchengenPair,
  MAX_PASSPORTS,
  SCHENGEN_MEMBERS,
  VISA_CATEGORY_ORDER,
  type VisaCategory,
  type VisaMatrix,
} from "../src/visa/index.ts";

/**
 * The tests run on a made-up matrix of the real shape and size (see
 * data/make-visa-matrix-synthetic.mjs): the public repository does not ship the dataset. Where a
 * test is about the generated file itself it runs only if `pnpm ref:visa` has been run here.
 */
const real = JSON.parse(
  readFileSync(new URL("./data/visa-matrix.synthetic.json", import.meta.url), "utf8"),
) as VisaMatrix;
const generatedUrl = new URL("../../../apps/web/public/ref/visa-matrix.json", import.meta.url);
const hasGenerated = existsSync(generatedUrl);

/** Tiny matrix: cells[passport][destination] = [category, days]. */
function tiny(
  cells: Record<string, Record<string, [VisaCategory, number | null]>>,
  countries: string[],
): VisaMatrix {
  const categories: [VisaCategory, number | null][] = [];
  const alphabet = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const rows: Record<string, string> = {};
  for (const [passport, row] of Object.entries(cells)) {
    rows[passport] = countries
      .map((dest) => {
        const cell = row[dest] ?? ["visa-required", null];
        let i = categories.findIndex((c) => c[0] === cell[0] && c[1] === cell[1]);
        if (i < 0) i = categories.push(cell) - 1;
        return alphabet[i];
      })
      .join("");
  }
  return { source: "test", dataDate: "2026-01-01", generatedAt: "", countries, categories, rows };
}

const spot: [string, string, string, number | null][] = [
  ["DE", "JP", "visa-free", 90],
  ["VN", "DE", "visa-required", null],
  ["CN", "US", "visa-required", null],
  ["XK", "DE", "visa-free", 90],
  ["DE", "DE", "home", null],
  ["US", "GB", "eta", null],
  ["DE", "US", "eta", null],
  ["DE", "FR", "visa-free", null],
  ["JP", "TH", "visa-free", 30],
  ["DE", "BR", "visa-free", 90],
];

describe("the test matrix (synthetic fixture)", () => {
  it("has 199 passports and 199 destinations", () => {
    expect(Object.keys(real.rows)).toHaveLength(199);
    expect(real.countries).toHaveLength(199);
    expect(real.dataDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    for (const row of Object.values(real.rows)) expect(row).toHaveLength(199);
  });

  it.each(spot)("%s -> %s decodes as %s", (from, to, category, days) => {
    const r = entryFor([from], to, real);
    expect(r.category).toBe(category);
    expect(r.days).toBe(days);
  });
});

// Only where `pnpm ref:visa` has generated the real file; skipped in the public repository.
describe.skipIf(!hasGenerated)("generated visa-matrix.json", () => {
  const generated = (): VisaMatrix => JSON.parse(readFileSync(generatedUrl, "utf8")) as VisaMatrix;

  it("has 199 passports and 199 destinations", () => {
    const g = generated();
    expect(Object.keys(g.rows)).toHaveLength(199);
    expect(g.countries).toHaveLength(199);
    expect(g.dataDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(g.source).toContain("honru09");
    for (const row of Object.values(g.rows)) expect(row).toHaveLength(199);
  });

  it("lists the same countries as the synthetic test matrix", () => {
    expect([...generated().countries].sort()).toEqual([...real.countries].sort());
  });

  // Values copied by hand from honru09 visa-requirements.csv (2026-11-11).
  it.each(spot)("%s -> %s decodes as %s", (from, to, category, days) => {
    const r = entryFor([from], to, generated());
    expect(r.category).toBe(category);
    expect(r.days).toBe(days);
  });
});

describe("entryFor", () => {
  const m = tiny(
    {
      AA: {
        AA: ["home", null],
        BB: ["visa-free", 30],
        CC: ["e-visa", null],
        DD: ["visa-free", null],
      },
      BB: {
        AA: ["visa-free", 90],
        BB: ["home", null],
        CC: ["visa-on-arrival", null],
        DD: ["visa-free", 90],
      },
      CC: { AA: ["no-admission", null], BB: ["eta", null], CC: ["home", null], DD: ["eta", null] },
    },
    ["AA", "BB", "CC", "DD"],
  );

  it("returns home for the home country", () => {
    expect(entryFor(["AA"], "AA", m)).toMatchObject({ category: "home", label: "Home country" });
  });

  it("keeps the days and puts them in the label", () => {
    expect(entryFor(["AA"], "BB", m)).toMatchObject({
      category: "visa-free",
      days: 30,
      label: "Visa-free · 30 days",
    });
  });

  it("ranks home > visa-free > eta > visa on arrival > eVisa > required > no admission", () => {
    expect([...VISA_CATEGORY_ORDER]).toEqual([
      "home",
      "visa-free",
      "eta",
      "visa-on-arrival",
      "e-visa",
      "visa-required",
      "no-admission",
    ]);
    // Best of three: AA gives e-visa, BB gives visa on arrival, CC is home.
    expect(entryFor(["AA", "BB"], "CC", m)).toMatchObject({
      category: "visa-on-arrival",
      viaPassport: "BB",
    });
    expect(entryFor(["AA", "BB", "CC"], "CC", m)).toMatchObject({
      category: "home",
      viaPassport: "CC",
    });
    expect(entryFor(["CC", "AA"], "AA", m)).toMatchObject({ category: "home", viaPassport: "AA" });
  });

  it("prefers more visa-free days, and unknown days (free movement) over a count", () => {
    expect(entryFor(["AA", "BB"], "DD", m)).toMatchObject({ viaPassport: "AA", days: null });
    expect(entryFor(["BB", "AA"], "DD", m)).toMatchObject({ viaPassport: "AA", days: null });
    const n = tiny(
      { AA: { BB: ["visa-free", 30] }, BB: { BB: ["home", null] }, CC: { BB: ["visa-free", 90] } },
      ["AA", "BB"],
    );
    expect(entryFor(["AA", "CC"], "BB", n)).toMatchObject({ viaPassport: "CC", days: 90 });
  });

  it("goes to the first passport on a tie", () => {
    expect(entryFor(["BB", "AA"], "AA", m).viaPassport).toBe("AA"); // home beats BB's 90 days
    const n = tiny(
      { AA: { BB: ["e-visa", null] }, CC: { BB: ["e-visa", null] }, BB: { BB: ["home", null] } },
      ["AA", "BB", "CC"],
    );
    expect(entryFor(["CC", "AA"], "BB", n).viaPassport).toBe("CC");
  });

  it("returns unknown for a destination that is not in the matrix", () => {
    expect(entryFor(["AA"], "ZZ", m)).toMatchObject({ category: "unknown", days: null });
  });

  it("rejects an unknown passport, a duplicate, none, and a fourth passport", () => {
    expect(() => entryFor(["QQ"], "AA", m)).toThrow(RangeError);
    expect(() => entryFor(["AA", "AA"], "BB", m)).toThrow(RangeError);
    expect(() => entryFor([], "BB", m)).toThrow(RangeError);
    expect(MAX_PASSPORTS).toBe(3);
    expect(() => entryFor(["DE", "US", "JP", "FR"], "BR", real)).toThrow(RangeError);
    expect(() => entryMap(["DE", "US", "JP", "FR"], real)).toThrow(RangeError);
    expect(() => entryFor(["DE", "US", "JP"], "BR", real)).not.toThrow();
  });

  it("is case-insensitive", () => {
    expect(entryFor(["de"], "jp", real)).toMatchObject({ category: "visa-free", days: 90 });
  });
});

describe("eTA names", () => {
  it("names live schemes with fee and official link", () => {
    const r = entryFor(["DE"], "US", real);
    expect(r.category).toBe("eta");
    expect(r.eta).toMatchObject({
      name: "ESTA",
      feeText: null,
      officialUrl: "https://esta.cbp.gov",
    });
    expect(r.label).toBe("ESTA needed");
    expect(entryFor(["US"], "GB", real).eta).toMatchObject({ name: "UK ETA", feeText: "GBP 20" });
  });

  it("never shows ETIAS while it is not live, and shows it with one flag flip", () => {
    expect(ETA_TABLE.FR?.name).toBe("ETIAS");
    expect(ETA_TABLE.FR?.live).toBe(false);
    const m = tiny({ AA: { FR: ["eta", null] }, FR: { FR: ["home", null] } }, ["AA", "FR"]);
    const off = entryFor(["AA"], "FR", m);
    expect(off.category).toBe("eta");
    expect(off.eta).toBeUndefined();
    expect(off.label).not.toContain("ETIAS");
    expect(JSON.stringify(entryMap(["AA"], m))).not.toContain("ETIAS");

    const etias = ETA_TABLE.FR as EtaInfo;
    const on: EtaTable = { ...ETA_TABLE, FR: { ...etias, live: true } };
    const shown = entryFor(["AA"], "FR", m, on);
    expect(shown.eta?.name).toBe("ETIAS");
    expect(shown.label).toBe("ETIAS needed");
  });
});

describe("entryMap", () => {
  it("covers every country with the best of the passports", () => {
    const map = entryMap(["DE", "VN"], real);
    expect(Object.keys(map)).toHaveLength(199);
    expect(map.DE).toMatchObject({ category: "home", viaPassport: "DE" });
    expect(map.JP).toMatchObject({ category: "visa-free", days: 90, viaPassport: "DE" });
    expect(map.US?.category).toBe("eta");
  });
});

describe("countries-110m.json", () => {
  const shapes = JSON.parse(
    readFileSync(
      new URL("../../../apps/web/public/map/countries-110m.json", import.meta.url),
      "utf8",
    ),
  ) as { noShape: string[]; features: { properties: { id: string } }[] };

  it("gives every matrix country a shape or lists it in noShape", () => {
    const ids = new Set(shapes.features.map((f) => f.properties.id));
    for (const code of real.countries) {
      expect(ids.has(code) || shapes.noShape.includes(code), code).toBe(true);
    }
    for (const code of shapes.noShape) expect(ids.has(code)).toBe(false);
  });

  it("fixes the -99 codes (France, Norway, Kosovo)", () => {
    const ids = new Set(shapes.features.map((f) => f.properties.id));
    for (const code of ["FR", "NO", "XK"]) expect(ids.has(code)).toBe(true);
    expect(ids.has("-99")).toBe(false);
  });
});

describe("Schengen", () => {
  it("lists the 29 members incl. Bulgaria and Romania, not Ireland or Cyprus", () => {
    expect(SCHENGEN_MEMBERS).toHaveLength(29);
    expect(SCHENGEN_MEMBERS).toContain("BG");
    expect(SCHENGEN_MEMBERS).toContain("RO");
    expect(SCHENGEN_MEMBERS).not.toContain("IE");
    expect(SCHENGEN_MEMBERS).not.toContain("CY");
    for (const code of SCHENGEN_MEMBERS) expect(real.countries).toContain(code);
  });

  it("hides intra-Schengen and domestic trips only", () => {
    expect(isSchengenPair("NL", "DE")).toBe(true);
    expect(isSchengenPair("NO", "CH")).toBe(true);
    expect(isSchengenPair("NL", "GB")).toBe(false);
    expect(isSchengenPair("IE", "FR")).toBe(false);
    expect(hideEntryLine("NL", "DE")).toBe(true);
    expect(hideEntryLine("US", "US")).toBe(true);
    expect(hideEntryLine("NL", "JP")).toBe(false);
    expect(hideEntryLine("GB", "FR")).toBe(false);
  });
});
