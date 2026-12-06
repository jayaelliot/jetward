import { describe, expect, it } from "vitest";
import { parseCsv } from "../src/csv.ts";
import { zonedToUtc, zonedToUtcStrict } from "../src/time.ts";

describe("parseCsv", () => {
  it("reads plain rows with LF, CRLF and a final line without a break", () => {
    expect(parseCsv("a,b\n1,2\r\n3,4")).toEqual([
      ["a", "b"],
      ["1", "2"],
      ["3", "4"],
    ]);
  });

  it("drops a BOM and blank lines, and keeps empty fields", () => {
    expect(parseCsv("﻿a,b,c\n\n1,,3\n\n")).toEqual([
      ["a", "b", "c"],
      ["1", "", "3"],
    ]);
  });

  it("handles quotes: commas, doubled quotes and line breaks inside a field", () => {
    expect(parseCsv('n,note\n1,"hello, ""world"""\n2,"two\r\nlines"\n')).toEqual([
      ["n", "note"],
      ["1", 'hello, "world"'],
      ["2", "two\r\nlines"],
    ]);
  });

  it("keeps a trailing empty field", () => {
    expect(parseCsv("a,b,\n1,2,")).toEqual([
      ["a", "b", ""],
      ["1", "2", ""],
    ]);
  });

  it("refuses a file that ends inside a quote", () => {
    expect(() => parseCsv('a,b\n1,"oops')).toThrow(/quote/);
  });
});

describe("zonedToUtcStrict (Europe/Amsterdam, DST 2026: 29 March 02:00→03:00, 25 October 03:00→02:00)", () => {
  const tz = "Europe/Amsterdam";
  it("converts ordinary winter and summer times", () => {
    expect(zonedToUtcStrict("2026-01-21", "20:30", tz)).toBe(Date.UTC(2026, 0, 21, 19, 30) / 1000);
    expect(zonedToUtcStrict("2026-06-03", "10:10", tz)).toBe(Date.UTC(2026, 5, 3, 8, 10) / 1000);
  });
  it("takes the earlier instant for the repeated hour in autumn", () => {
    // 02:30 happens twice on 2026-10-25: 00:30Z (CEST) and 01:30Z (CET).
    expect(zonedToUtcStrict("2026-10-25", "02:30", tz)).toBe(Date.UTC(2026, 9, 25, 0, 30) / 1000);
    expect(zonedToUtc("2026-10-25", "02:30", tz)).toBe(Date.UTC(2026, 9, 25, 0, 30) / 1000);
  });
  it("returns null for a time skipped in spring, while zonedToUtc still moves it forward", () => {
    expect(zonedToUtcStrict("2026-03-29", "02:30", tz)).toBeNull();
    expect(zonedToUtc("2026-03-29", "02:30", tz)).toBe(Date.UTC(2026, 2, 29, 1, 30) / 1000);
    expect(zonedToUtcStrict("2026-03-29", "03:00", tz)).toBe(Date.UTC(2026, 2, 29, 1, 0) / 1000);
    expect(zonedToUtcStrict("2026-03-29", "01:59", tz)).toBe(Date.UTC(2026, 2, 29, 0, 59) / 1000);
  });
});

describe("zonedToUtcStrict in a zone without DST", () => {
  it("has no skipped or repeated times (Asia/Shanghai, Asia/Kolkata)", () => {
    expect(zonedToUtcStrict("2026-03-29", "02:30", "Asia/Shanghai")).toBe(
      Date.UTC(2026, 2, 28, 18, 30) / 1000,
    );
    expect(zonedToUtcStrict("2026-10-25", "02:30", "Asia/Shanghai")).toBe(
      Date.UTC(2026, 9, 24, 18, 30) / 1000,
    );
    expect(zonedToUtcStrict("2026-02-12", "05:20", "Asia/Kolkata")).toBe(
      Date.UTC(2026, 1, 11, 23, 50) / 1000,
    );
  });
});
