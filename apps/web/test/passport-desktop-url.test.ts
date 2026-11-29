import { describe, expect, it } from "vitest";
import {
  desktopPassportHref,
  parseDesktopUrl,
  parseView,
} from "../src/pages/passport/desktop-url.ts";

describe("desktop Passport URL", () => {
  it("defaults to Routes and All", () => {
    expect(parseDesktopUrl("")).toEqual({ view: "routes", year: null });
    expect(parseDesktopUrl("?view=nonsense&year=abc")).toEqual({ view: "routes", year: null });
  });
  it("reads the view and the year", () => {
    expect(parseDesktopUrl("?view=visa&year=2024")).toEqual({ view: "visa", year: 2024 });
    expect(parseView("?view=routes")).toBe("routes");
    expect(parseView("?year=2023")).toBe("routes");
  });
  it("writes the one URL, keeping the year in both views", () => {
    expect(desktopPassportHref("routes", null)).toBe("/passport?view=routes");
    expect(desktopPassportHref("routes", 2024)).toBe("/passport?view=routes&year=2024");
    expect(desktopPassportHref("visa", null)).toBe("/passport?view=visa");
    expect(desktopPassportHref("visa", 2024)).toBe("/passport?view=visa&year=2024");
  });
  it("round-trips", () => {
    for (const view of ["routes", "visa"] as const) {
      for (const year of [null, 2019]) {
        const href = desktopPassportHref(view, year);
        expect(parseDesktopUrl(href.slice("/passport".length))).toEqual({ view, year });
      }
    }
  });
});
