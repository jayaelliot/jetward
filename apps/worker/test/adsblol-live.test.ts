import { describe, expect, it } from "vitest";
import { fetchAdsb, lookupUrl } from "../src/adsb/adsblol.ts";

const json = (body: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify(body), { status: 200, ...init });
const fetchOf = (res: Response) => (async () => res) as unknown as typeof fetch;

describe("adsb.lol parse of the live extras", () => {
  it("reads mach, selected altitude, squawk and emergency", async () => {
    const res = await fetchAdsb(
      { registration: "PH-BXA" },
      {
        userAgent: "ua",
        fetchFn: fetchOf(
          json({
            ac: [
              {
                hex: "484506",
                r: "PH-BXA",
                flight: "KLM1521 ",
                lat: 52.1,
                lon: 4.5,
                alt_baro: 37000,
                gs: 472.3,
                track: 274.1,
                baro_rate: -64,
                seen_pos: 1.2,
                mach: 0.782,
                nav_altitude_mcp: 36992,
                squawk: "2312",
                emergency: "None",
              },
            ],
          }),
        ),
      },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.aircraft[0]).toMatchObject({
      hex: "484506",
      altFt: 37000,
      onGround: false,
      rateFpm: -64,
      seenPos: 1.2,
      mach: 0.782,
      navAltFt: 36992,
      squawk: "2312",
      emergency: "none",
    });
  });

  it("turns missing or odd extras into null and keeps the existing fields", async () => {
    const res = await fetchAdsb(
      { hex: "ABC123" },
      {
        userAgent: "ua",
        fetchFn: fetchOf(
          json({
            ac: [
              {
                hex: "abc123",
                alt_baro: "ground",
                mach: "fast",
                nav_altitude_mcp: null,
                squawk: "99",
                emergency: 7,
              },
            ],
          }),
        ),
      },
    );
    expect(res.ok && res.aircraft[0]).toMatchObject({
      hex: "abc123",
      altFt: null,
      onGround: true,
      mach: null,
      navAltFt: null,
      squawk: null,
      emergency: null,
    });
  });

  it("reads Retry-After from a 429", async () => {
    const res = await fetchAdsb(
      { registration: "PH-BXA" },
      {
        userAgent: "ua",
        fetchFn: fetchOf(new Response("", { status: 429, headers: { "Retry-After": "42" } })),
      },
    );
    expect(res).toMatchObject({ ok: false, error: "rate_limited", retryAfterSec: 42 });
    const none = await fetchAdsb(
      { registration: "PH-BXA" },
      { userAgent: "ua", fetchFn: fetchOf(new Response("", { status: 429 })) },
    );
    expect(none).toMatchObject({ ok: false, error: "rate_limited", retryAfterSec: null });
  });

  it("builds the lookup URL in the poller's order: registration, hex, callsign", () => {
    expect(lookupUrl({ registration: "ph-bxa", hex: "abc123", callsign: "klm1" })).toBe(
      "https://api.adsb.lol/v2/registration/PH-BXA",
    );
    expect(lookupUrl({ registration: null, hex: "ABC123", callsign: "klm1" })).toBe(
      "https://api.adsb.lol/v2/hex/abc123",
    );
    expect(lookupUrl({ callsign: "klm1" })).toBe("https://api.adsb.lol/v2/callsign/KLM1");
    expect(lookupUrl({})).toBeNull();
  });
});
