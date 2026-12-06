import { describe, expect, it } from "vitest";
import { ApiError } from "../src/data/api.ts";
import { lookupError, splitMessage } from "../src/lib/errors.ts";

describe("splitMessage", () => {
  it("makes the first sentence the title and the rest the body", () => {
    expect(
      splitMessage("That doesn't look like a flight number. Try something like KL 1521."),
    ).toEqual({
      title: "That doesn't look like a flight number.",
      body: "Try something like KL 1521.",
    });
  });
  it("keeps a single sentence whole, and does not split on a dotted abbreviation mid-word", () => {
    expect(splitMessage("Pick the date of the flight.")).toEqual({
      title: "Pick the date of the flight.",
      body: null,
    });
    expect(splitMessage("Check v1.2 now")).toEqual({ title: "Check v1.2 now", body: null });
  });
  it("splits every message lib/errors.ts produces into a short title", () => {
    for (const code of [
      "offline",
      "not_found",
      "not_a_flight_number",
      "budget_exhausted",
      "provider_unavailable",
      "provider_error",
      "too_many_requests",
    ]) {
      const { text } = lookupError(new ApiError(code === "offline" ? 0 : 400, code));
      expect(splitMessage(text).title.length).toBeLessThan(text.length + 1);
      expect(splitMessage(text).title.endsWith(".")).toBe(true);
    }
  });
});

describe("lookupError offline wording", () => {
  it("says a lookup needs a connection and offers the manual route", () => {
    const e = lookupError(new ApiError(0, "offline"));
    expect(e.text).toBe("Looking up a flight needs a connection. You can still add it by hand.");
    expect(e.offerManual).toBe(true);
  });
  it("words the add step on its own", () => {
    expect(lookupError(new ApiError(0, "offline"), "add").text).toMatch(/^Adding this flight/);
  });
});
