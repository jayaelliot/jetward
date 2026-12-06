import { describe, expect, it } from "vitest";
import {
  b64uDecode,
  b64uEncode,
  encryptWebPush,
  generateVapidKeys,
  vapidAuthorization,
} from "../src/index.ts";
import {
  authSecret,
  ciphertext,
  encryptRfcExample,
  header86,
  section5Body,
  uaPublic,
} from "./rfc8291.ts";

describe("encryptWebPush (RFC 8291)", () => {
  it("reproduces the RFC 8291 Appendix A header and ciphertext", async () => {
    const body = b64uDecode(await encryptRfcExample());
    expect(b64uEncode(body.slice(0, 86))).toBe(header86);
    expect(b64uEncode(body.slice(86))).toBe(ciphertext);
  });

  it("reproduces the RFC 8291 §5 request body byte for byte", async () => {
    expect(await encryptRfcExample()).toBe(section5Body);
  });

  it("uses fresh salt and key for each message", async () => {
    const args = {
      payload: new TextEncoder().encode("hi"),
      uaPublic: b64uDecode(uaPublic),
      authSecret: b64uDecode(authSecret),
    };
    const a = await encryptWebPush(args);
    const b = await encryptWebPush(args);
    expect(b64uEncode(a)).not.toBe(b64uEncode(b));
  });
});

describe("VAPID (RFC 8292)", () => {
  it("signs a verifiable ES256 JWT with the right claims", async () => {
    const keys = await generateVapidKeys();
    const auth = await vapidAuthorization({
      endpoint: "https://web.push.apple.com/abc",
      subject: "mailto:owner@example.invalid",
      keys,
      nowSeconds: 1_000_000,
    });
    const m = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(auth);
    expect(m, auth).not.toBeNull();
    const [, h, c, s, k] = m as RegExpExecArray;
    expect(k).toBe(keys.publicKey);
    const claims = JSON.parse(new TextDecoder().decode(b64uDecode(c as string)));
    expect(claims).toEqual({
      aud: "https://web.push.apple.com",
      exp: 1_000_000 + 12 * 3600,
      sub: "mailto:owner@example.invalid",
    });
    const pub = await crypto.subtle.importKey(
      "raw",
      b64uDecode(keys.publicKey),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    const ok = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      pub,
      b64uDecode(s as string),
      new TextEncoder().encode(`${h}.${c}`),
    );
    expect(ok).toBe(true);
  });
});
