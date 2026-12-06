// Minimal software passkey (ES256, "none" attestation) to drive SimpleWebAuthn inside workerd.
// Test-only. Encodes just the CBOR subset WebAuthn needs: maps, ints, byte and text strings.
const enc = new TextEncoder();
type Cbor = number | string | Uint8Array | Map<Cbor, Cbor>;

function head(major: number, n: number): number[] {
  if (n < 24) return [(major << 5) | n];
  if (n < 256) return [(major << 5) | 24, n];
  if (n < 65536) return [(major << 5) | 25, n >> 8, n & 255];
  throw new Error("too long");
}
function cbor(v: Cbor): number[] {
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") {
    const b = enc.encode(v);
    return [...head(3, b.length), ...b];
  }
  if (v instanceof Uint8Array) return [...head(2, v.length), ...v];
  const out = head(5, v.size);
  for (const [k, val] of v) out.push(...cbor(k), ...cbor(val));
  return out;
}
const cat = (...p: Uint8Array[]) => {
  const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0));
  let i = 0;
  for (const x of p) {
    o.set(x, i);
    i += x.length;
  }
  return o;
};
const b64u = (b: Uint8Array) =>
  btoa(String.fromCharCode(...b))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
const sha256 = async (b: Uint8Array) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", b as Uint8Array<ArrayBuffer>));

// WebAuthn ES256 signatures are ASN.1 DER; WebCrypto returns raw r||s.
function derSig(raw: Uint8Array): Uint8Array {
  const int = (x: Uint8Array) => {
    let i = 0;
    while (i < x.length - 1 && x[i] === 0) i++;
    let v = x.slice(i);
    if ((v[0] ?? 0) & 0x80) v = cat(new Uint8Array([0]), v);
    return cat(new Uint8Array([2, v.length]), v);
  };
  const body = cat(int(raw.slice(0, 32)), int(raw.slice(32)));
  return cat(new Uint8Array([0x30, body.length]), body);
}

export async function softAuthenticator(rpId: string, origin: string) {
  const keys = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
  ])) as CryptoKeyPair;
  const raw = new Uint8Array((await crypto.subtle.exportKey("raw", keys.publicKey)) as ArrayBuffer);
  const credId = crypto.getRandomValues(new Uint8Array(16));
  const rpIdHash = await sha256(enc.encode(rpId));
  let counter = 0;
  let userHandle = new Uint8Array();
  const u32 = (n: number) => new Uint8Array([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);

  return {
    async create(options: { challenge: string; user: { id: string } }) {
      userHandle = Uint8Array.from(
        atob(
          options.user.id.replaceAll("-", "+").replaceAll("_", "/") +
            "==".slice(0, (4 - (options.user.id.length % 4)) % 4),
        ),
        (c) => c.charCodeAt(0),
      );
      const cose = new Map<Cbor, Cbor>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, raw.slice(1, 33)],
        [-3, raw.slice(33, 65)],
      ]);
      const authData = cat(
        rpIdHash,
        new Uint8Array([0x45]),
        u32(counter),
        new Uint8Array(16),
        new Uint8Array([0, credId.length]),
        credId,
        new Uint8Array(cbor(cose)),
      );
      const attestationObject = new Uint8Array(
        cbor(
          new Map<Cbor, Cbor>([
            ["fmt", "none"],
            ["attStmt", new Map()],
            ["authData", authData],
          ]),
        ),
      );
      const clientDataJSON = enc.encode(
        JSON.stringify({ type: "webauthn.create", challenge: options.challenge, origin }),
      );
      return {
        id: b64u(credId),
        rawId: b64u(credId),
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: b64u(clientDataJSON),
          attestationObject: b64u(attestationObject),
          transports: ["internal"],
        },
      };
    },
    async get(options: { challenge: string }) {
      counter += 1;
      const authData = cat(rpIdHash, new Uint8Array([0x05]), u32(counter));
      const clientDataJSON = enc.encode(
        JSON.stringify({ type: "webauthn.get", challenge: options.challenge, origin }),
      );
      const sig = new Uint8Array(
        await crypto.subtle.sign(
          { name: "ECDSA", hash: "SHA-256" },
          keys.privateKey,
          cat(authData, await sha256(clientDataJSON)) as Uint8Array<ArrayBuffer>,
        ),
      );
      return {
        id: b64u(credId),
        rawId: b64u(credId),
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: b64u(clientDataJSON),
          authenticatorData: b64u(authData),
          signature: b64u(derSig(sig)),
          userHandle: b64u(userHandle),
        },
      };
    },
  };
}
