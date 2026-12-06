import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  activeOverride,
  deviceToday,
  entriesByPassport,
  entryFor,
  entryMap,
  overrideSourceLine,
  type VisaMatrix,
  type VisaOverride,
  viaMap,
} from "../src/visa/index.ts";

// A made-up matrix of the real shape (see data/make-visa-matrix-synthetic.mjs); the public
// repository does not ship the real dataset.
const real = JSON.parse(
  readFileSync(new URL("./data/visa-matrix.synthetic.json", import.meta.url), "utf8"),
) as VisaMatrix;
const generatedUrl = new URL("../../../apps/web/public/ref/visa-matrix.json", import.meta.url);

/** AA -> BB is visa-required in the snapshot; the override makes it visa-free for 30 days. */
function withOverride(over: Partial<VisaOverride> = {}): VisaMatrix {
  return {
    source: "test",
    dataDate: "2026-01-01",
    generatedAt: "",
    countries: ["AA", "BB"],
    categories: [
      ["home", null],
      ["visa-required", null],
    ],
    rows: { AA: "01", BB: "10" },
    overrides: [
      {
        passport: "AA",
        destination: "BB",
        category: "visa-free",
        days: 30,
        until: "2026-12-31",
        checked: "2026-11-13",
        source: "https://example.org/notice",
        ...over,
      },
    ],
  };
}

describe("overrides", () => {
  it("applies before and on `until`, not after", () => {
    const m = withOverride();
    expect(entryFor(["AA"], "BB", m, undefined, "2026-11-13")).toMatchObject({
      category: "visa-free",
      days: 30,
    });
    expect(entryFor(["AA"], "BB", m, undefined, "2026-12-31").category).toBe("visa-free");
    const after = entryFor(["AA"], "BB", m, undefined, "2027-01-01");
    expect(after.category).toBe("visa-required");
    expect(after.override).toBeUndefined();
  });

  it("is open-ended when `until` is null", () => {
    const m = withOverride({ until: null });
    expect(entryFor(["AA"], "BB", m, undefined, "2099-01-01").category).toBe("visa-free");
  });

  it("returns the snapshot value when there is no override", () => {
    const { overrides: _unused, ...plain } = withOverride();
    const r = entryFor(["AA"], "BB", plain, undefined, "2026-11-13");
    expect(r.category).toBe("visa-required");
    expect(r.override).toBeUndefined();
    expect(activeOverride(plain, "AA", "BB", "2026-11-13")).toBeUndefined();
  });

  it("marks the result with where it came from", () => {
    const r = entryFor(["AA"], "BB", withOverride(), undefined, "2026-11-13");
    expect(r.override).toEqual({
      checked: "2026-11-13",
      until: "2026-12-31",
      source: "https://example.org/notice",
    });
  });

  it("does not touch other passports or destinations", () => {
    const m = withOverride();
    expect(entryFor(["BB"], "AA", m, undefined, "2026-11-13").category).toBe("visa-required");
    expect(entryFor(["AA"], "AA", m, undefined, "2026-11-13").category).toBe("home");
  });

  it("flows through entryMap, entriesByPassport and viaMap", () => {
    const m = withOverride();
    expect(entryMap(["AA"], m, undefined, "2026-11-13").BB?.category).toBe("visa-free");
    expect(entryMap(["AA"], m, undefined, "2027-01-01").BB?.category).toBe("visa-required");
    expect(entriesByPassport(["AA"], "BB", m, undefined, "2026-11-13")[0]?.result.days).toBe(30);
    // Passports AA (overridden to free) and BB (home): "via BB" because BB is better and they differ.
    const best = entryMap(["AA", "BB"], m, undefined, "2026-11-13");
    const via = viaMap(["AA", "BB"], m, best, undefined, "2026-11-13");
    expect(via.BB).toBe("BB");
  });

  it("deviceToday is the local calendar date", () => {
    expect(deviceToday(new Date(2026, 10, 3, 23, 59))).toBe("2026-11-03");
    expect(deviceToday(new Date(2027, 0, 1, 0, 0))).toBe("2027-01-01");
  });
});

describe("overrides in the test matrix", () => {
  it("has CA -> CN and AU -> CN visa-free for 30 days from the base data, with no override", () => {
    for (const passport of ["CA", "AU"]) {
      for (const day of ["2026-11-13", "2027-01-01"]) {
        const r = entryFor([passport], "CN", real, undefined, day);
        expect(r).toMatchObject({ category: "visa-free", days: 30 });
        expect(r.override).toBeUndefined();
      }
    }
  });
});

describe("overrides in the test matrix (stale check)", () => {
  it("every override differs from the snapshot value (the synthetic matrix has none)", () => {
    expect(real.overrides ?? []).toEqual([]);
    for (const o of real.overrides ?? []) {
      const snap = entryFor([o.passport], o.destination, real, undefined, "9999-12-31");
      expect([snap.category, snap.days]).not.toEqual([o.category, o.days]);
    }
  });
});

// Only where `pnpm ref:visa` has generated the real file; skipped in the public repository.
describe.skipIf(!existsSync(generatedUrl))("overrides in the generated matrix", () => {
  it("every override differs from the snapshot value (none is stale)", () => {
    const generated = JSON.parse(readFileSync(generatedUrl, "utf8")) as VisaMatrix;
    for (const o of generated.overrides ?? []) {
      const snap = entryFor([o.passport], o.destination, generated, undefined, "9999-12-31");
      expect([snap.category, snap.days]).not.toEqual([o.category, o.days]);
    }
  });
});

describe("overrideSourceLine", () => {
  it("reads 'Updated … · until …' and drops the until part when open-ended", () => {
    expect(overrideSourceLine({ checked: "2026-11-13", until: "2026-12-31" })).toBe(
      "Updated 13 Nov 2026 · until 31 Dec 2026",
    );
    expect(overrideSourceLine({ checked: "2026-11-13", until: null })).toBe("Updated 13 Nov 2026");
  });
});
