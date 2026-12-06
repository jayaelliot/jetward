/**
 * Account email. One normaliser for the Worker and the app, so both agree on what a valid
 * address is. It checks the shape only; nothing is ever sent to the address (for now).
 */
export const EMAIL_MAX = 254;

export type EmailCheck =
  | { ok: true; email: string }
  | { ok: false; error: "email_required" | "email_invalid" };

/** local@domain.tld: one @, no spaces, a dot inside the domain, no empty labels. */
const SHAPE = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;

/** Trims and lowercases `raw`, then checks it looks like an address (max 254 characters). */
export function normalizeEmail(raw: unknown): EmailCheck {
  if (typeof raw !== "string") return { ok: false, error: "email_required" };
  const email = raw.trim().toLowerCase();
  if (email === "") return { ok: false, error: "email_required" };
  if (email.length > EMAIL_MAX || !SHAPE.test(email)) return { ok: false, error: "email_invalid" };
  const at = email.lastIndexOf("@");
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const tld = domain.slice(domain.lastIndexOf(".") + 1);
  // Local part max 64 (RFC 5321), no leading, trailing or double dots; a one-letter TLD is never real.
  if (local.length > 64 || local.startsWith(".") || local.endsWith(".") || local.includes(".."))
    return { ok: false, error: "email_invalid" };
  if (tld.length < 2 || domain.startsWith("-")) return { ok: false, error: "email_invalid" };
  return { ok: true, email };
}
