import { describe, expect, it } from "vitest";
import { generateVapidKeys } from "../src/vapid.ts";
import { VapidSigner } from "../src/vapidCache.ts";

describe("VapidSigner", () => {
  it("reuses the header per push origin and re-signs near expiry", async () => {
    const s = new VapidSigner(await generateVapidKeys(), "https://example.com");
    const a = await s.authorization("https://web.push.apple.com/a", 1000);
    const b = await s.authorization("https://web.push.apple.com/b", 2000);
    const other = await s.authorization("https://fcm.googleapis.com/x", 2000);
    expect(b).toBe(a);
    expect(other).not.toBe(a);
    const later = await s.authorization("https://web.push.apple.com/c", 1000 + 11.5 * 3600);
    expect(later).not.toBe(a);
  });
});
