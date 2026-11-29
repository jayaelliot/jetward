import { describe, expect, it } from "vitest";
import { pickFresh } from "../src/pages/passport/fresh-stamps.ts";

describe("new stamps", () => {
  it("presses nothing on the very first look", () => {
    expect(pickFresh(["GB", "JP"], null)).toEqual([]);
  });
  it("presses only the stamps not seen before", () => {
    expect(pickFresh(["GB", "JP", "AU"], ["GB"])).toEqual(["JP", "AU"]);
    expect(pickFresh(["GB"], ["GB", "JP"])).toEqual([]);
  });
});
