import { b64uDecode, b64uEncode } from "./base64url.ts";

const enc = new TextEncoder();

export interface VapidKeys {
  /** Uncompressed P-256 public key, base64url (65 bytes decoded). Safe to publish. */
  publicKey: string;
  /** Raw 32-byte private scalar, base64url. A secret: Worker secret only. */
  privateKey: string;
}

export async function generateVapidKeys(): Promise<VapidKeys> {
  // Casts: workers-types declare unions for these returns; the DOM lib is narrower.
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
  ])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
  const pub = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  return { publicKey: b64uEncode(pub), privateKey: jwk.d as string };
}

/** RFC 8292: `Authorization: vapid t=<JWT>, k=<public key>`. */
export async function vapidAuthorization(opts: {
  endpoint: string;
  subject: string; // mailto: or https: URL identifying the sender
  keys: VapidKeys;
  nowSeconds: number;
  ttlSeconds?: number; // must stay under 24 h
}): Promise<string> {
  const pub = b64uDecode(opts.keys.publicKey);
  const jwk: JsonWebKey = {
    kty: "EC",
    crv: "P-256",
    x: b64uEncode(pub.slice(1, 33)),
    y: b64uEncode(pub.slice(33, 65)),
    d: opts.keys.privateKey,
  };
  const key = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const header = b64uEncode(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64uEncode(
    enc.encode(
      JSON.stringify({
        aud: new URL(opts.endpoint).origin,
        exp: opts.nowSeconds + (opts.ttlSeconds ?? 12 * 3600),
        sub: opts.subject,
      }),
    ),
  );
  const signingInput = `${header}.${claims}`;
  const sig = new Uint8Array(
    await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(signingInput)),
  );
  return `vapid t=${signingInput}.${b64uEncode(sig)}, k=${opts.keys.publicKey}`;
}
