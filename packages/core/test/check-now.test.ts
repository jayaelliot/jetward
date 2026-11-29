import { describe, expect, it } from "vitest";
import { CHECK_NOW } from "../src/check-now.ts";

describe("CHECK_NOW", () => {
  it("is 15 minutes between checks, within 6 hours of departure", () => {
    expect(CHECK_NOW).toEqual({ minGap: 900, window: 21600 });
  });
});
