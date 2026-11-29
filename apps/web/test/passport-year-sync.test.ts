import { describe, expect, it } from "vitest";
import { yearAfterToggle } from "../src/pages/passport/year-sync.ts";

describe("yearAfterToggle (desktop year sync)", () => {
  it("opening a row sets the year, from All or from another year", () => {
    expect(yearAfterToggle(null, 2025, true)).toBe(2025);
    expect(yearAfterToggle(2023, 2025, true)).toBe(2025);
  });
  it("the last opened row wins", () => {
    let year: number | null = null;
    year = yearAfterToggle(year, 2024, true);
    year = yearAfterToggle(year, 2026, true);
    expect(year).toBe(2026);
  });
  it("closing the current year's row goes back to All", () => {
    expect(yearAfterToggle(2026, 2026, false)).toBeNull();
  });
  it("closing another row leaves the year alone", () => {
    expect(yearAfterToggle(2026, 2024, false)).toBe(2026);
    expect(yearAfterToggle(null, 2024, false)).toBeNull();
  });
  it("a chip pick is independent: the rule only sees row toggles", () => {
    // Chip: year := 2023 while rows 2024 and 2026 stay open. Closing 2026 then changes nothing.
    const afterChip = 2023;
    expect(yearAfterToggle(afterChip, 2026, false)).toBe(2023);
  });
});
