import { b64uEncode } from "@jetward/push";

/** Epoch seconds. The only clock in the Worker; tests pass `now` explicitly where it matters. */
export const nowSec = () => Math.floor(Date.now() / 1000);

/** Random URL-safe token of `bytes` bytes (default 16 = 128 bits). */
export const randomToken = (bytes = 16) =>
  b64uEncode(crypto.getRandomValues(new Uint8Array(bytes)));

export const newId = () => randomToken(12);

export async function sha256(text: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return b64uEncode(new Uint8Array(d));
}

export const DAY = 86400;

/** "YYYY-MM" in UTC: the AeroDataBox billing period key. */
export const periodOf = (epochSec: number) => new Date(epochSec * 1000).toISOString().slice(0, 7);

export function parseJson<T>(text: string | null | undefined, fallback: T): T {
  if (!text) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}
