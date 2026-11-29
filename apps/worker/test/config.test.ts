import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { meRoutes, satelliteImageryOn } from "../src/routes/me.ts";

describe("/api/config", () => {
  it("keeps Satellite imagery off unless the flag says on", () => {
    expect(satelliteImageryOn({})).toBe(false);
    expect(satelliteImageryOn({ SATELLITE_IMAGERY: "" })).toBe(false);
    expect(satelliteImageryOn({ SATELLITE_IMAGERY: "off" })).toBe(false);
    expect(satelliteImageryOn({ SATELLITE_IMAGERY: "true" })).toBe(false);
    expect(satelliteImageryOn({ SATELLITE_IMAGERY: "on" })).toBe(true);
    expect(satelliteImageryOn({ SATELLITE_IMAGERY: " ON " })).toBe(true);
  });

  it("says off when the flag is missing from the config", async () => {
    const res = await exports.default.fetch(new Request("https://example.com/api/config"));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ satelliteImagery: false });
  });

  it("says on when the config turns it on", async () => {
    const res = await meRoutes.request("/config", {}, { ...env, SATELLITE_IMAGERY: "on" });
    expect(await res.json()).toMatchObject({ satelliteImagery: true });
  });
});
