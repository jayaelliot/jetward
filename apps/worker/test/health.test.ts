import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

describe("worker", () => {
  it("answers /api/health from D1", async () => {
    const res = await exports.default.fetch(new Request("https://example.com/api/health"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, environment: "local" });
  });
});
