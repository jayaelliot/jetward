import { concat } from "./base64url.ts";

const enc = new TextEncoder();
// The casts below make this file compile against both the DOM lib and @cloudflare/workers-types,
// which declare some WebCrypto returns as unions. Runtime behaviour is covered by the RFC 8291
// vector test, which runs in Node and in workerd (apps/worker/test/push-runtime.test.ts).
const utf8 = (s: string) => enc.encode(s) as Uint8Array<ArrayBuffer>;

export interface EncryptInput {
  /** Plaintext message (UTF-8 bytes). Must fit one record: at most 3993 bytes. */
  payload: Uint8Array;
  /** Subscription `keys.p256dh`: the user agent's uncompressed P-256 public key (65 bytes). */
  uaPublic: Uint8Array;
  /** Subscription `keys.auth`: 16-byte authentication secret. */
  authSecret: Uint8Array;
  /** Test hooks. Production code leaves these unset (fresh random values per message). */
  salt?: Uint8Array;
  asKeyPair?: CryptoKeyPair;
}

async function hkdf(
  salt: Uint8Array<ArrayBuffer>,
  ikm: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  bytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info },
    key,
    bytes * 8,
  );
  return new Uint8Array(bits);
}

/**
 * RFC 8291 aes128gcm encryption of one Web Push message (single record, no padding).
 * Returns the complete request body: header (salt, rs, idlen, keyid) + ciphertext (RFC 8188).
 */
export async function encryptWebPush(input: EncryptInput): Promise<Uint8Array<ArrayBuffer>> {
  const { payload, uaPublic, authSecret } = input;
  if (payload.length > 3993) throw new Error("payload too large for one record");

  const salt = input.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const asKeys =
    input.asKeyPair ??
    ((await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
      "deriveBits",
    ])) as CryptoKeyPair);
  const asPublic = new Uint8Array(
    (await crypto.subtle.exportKey("raw", asKeys.publicKey)) as ArrayBuffer,
  );

  const uaKey = await crypto.subtle.importKey(
    "raw",
    uaPublic as Uint8Array<ArrayBuffer>,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const ecdhSecret = new Uint8Array(
    // Standard WebCrypto member name is `public`; workers-types spells it `$public` (codegen artefact).
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: uaKey } as unknown as Parameters<SubtleCrypto["deriveBits"]>[0],
      asKeys.privateKey,
      256,
    ),
  );

  const keyInfo = concat(utf8("WebPush: info\0"), uaPublic, asPublic);
  const ikm = await hkdf(authSecret as Uint8Array<ArrayBuffer>, ecdhSecret, keyInfo, 32);
  const saltBytes = salt as Uint8Array<ArrayBuffer>;
  const cek = await hkdf(saltBytes, ikm, utf8("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(saltBytes, ikm, utf8("Content-Encoding: nonce\0"), 12);

  // 0x02 marks the last (and only) record.
  const plaintext = concat(payload, new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, plaintext),
  );

  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096);
  return concat(saltBytes, rs, new Uint8Array([asPublic.length]), asPublic, ciphertext);
}
