import { encryptRfcExample, section5Body } from "@jetward/push/test/rfc8291";
import { describe, expect, it } from "vitest";

// Same RFC 8291 vector as packages/push, but inside workerd: proves the WebCrypto calls
// (ECDH `public` member, HKDF, AES-GCM) behave the same in the Workers runtime as in Node.
describe("push encryption in workerd", () => {
  it("reproduces the RFC 8291 §5 body", async () => {
    expect(await encryptRfcExample()).toBe(section5Body);
  });
});
