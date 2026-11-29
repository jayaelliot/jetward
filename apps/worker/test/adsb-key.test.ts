import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ADSB_KEY_WARNING,
  resetAdsbKeyWarning,
  warnIfAdsbKeyMissing,
} from "../src/lib/adsb-key.ts";

afterEach(() => {
  vi.restoreAllMocks();
  resetAdsbKeyWarning();
});

describe("adsb.lol key warning", () => {
  it("warns once, in one line, when the key is missing", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    warnIfAdsbKeyMissing({});
    warnIfAdsbKeyMissing({ ADSBLOL_API_KEY: "  " });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(ADSB_KEY_WARNING);
    expect(ADSB_KEY_WARNING).not.toContain("\n");
    expect(ADSB_KEY_WARNING).toContain("docs/self-hosting.md#adsblol-api-key");
  });

  it("stays quiet when the key is set", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    warnIfAdsbKeyMissing({ ADSBLOL_API_KEY: "abc" });
    expect(warn).not.toHaveBeenCalled();
  });
});
