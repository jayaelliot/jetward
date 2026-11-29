import { b64uDecode, b64uEncode, encryptWebPush } from "../src/index.ts";

// Values transcribed from the raw text of RFC 8291 §5 and Appendix A
// (https://www.rfc-editor.org/rfc/rfc8291.txt, whitespace removed).
export const asPublic =
  "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIg" + "Dll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8";
export const asPrivate = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw";
export const uaPublic =
  "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcx" + "aOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4";
export const authSecret = "BTBZMqHH6r4Tts7J_aSIgg";
export const salt = "DGv6ra1nlYgDCS1FRnbzlw";
export const plaintext = "V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24";
export const header86 =
  "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z" +
  "9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml" +
  "mlMoZIIgDll6e3vCYLocInmYWAmS6Tlz" +
  "AC8wEqKK6PBru3jl7A8";
export const ciphertext =
  "8pfeW0KbunFT06SuDKoJH9Ql87S1QUrd" + "irN6GcG7sFz1y1sqLgVi1VhjVkHsUoEs" + "bI_0LpXMuGvnzQ";
export const section5Body =
  "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml" +
  "mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT" +
  "pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN";

export async function senderKeyPair(): Promise<CryptoKeyPair> {
  const pub = b64uDecode(asPublic);
  const jwk = {
    kty: "EC",
    crv: "P-256",
    x: b64uEncode(pub.slice(1, 33)),
    y: b64uEncode(pub.slice(33, 65)),
  };
  const alg = { name: "ECDH", namedCurve: "P-256" };
  return {
    publicKey: await crypto.subtle.importKey("jwk", jwk, alg, true, []),
    privateKey: await crypto.subtle.importKey("jwk", { ...jwk, d: asPrivate }, alg, false, [
      "deriveBits",
    ]),
  };
}

/** Encrypts the RFC 8291 example with its fixed salt and sender key; returns the body as base64url. */
export async function encryptRfcExample(): Promise<string> {
  const body = await encryptWebPush({
    payload: b64uDecode(plaintext),
    uaPublic: b64uDecode(uaPublic),
    authSecret: b64uDecode(authSecret),
    salt: b64uDecode(salt),
    asKeyPair: await senderKeyPair(),
  });
  return b64uEncode(body);
}
