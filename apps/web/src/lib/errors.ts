import { ApiError } from "../data/api.ts";

/**
 * Plain-words messages for API error codes. `during` only changes the
 * offline wording: looking a flight up or adding the one found both need a connection.
 */
export function lookupError(
  err: unknown,
  during: "lookup" | "add" = "lookup",
): { text: string; offerManual: boolean } {
  if (err instanceof ApiError) {
    switch (err.code) {
      case "offline":
        return {
          text:
            during === "add"
              ? "Adding this flight needs a connection. You can still add it by hand."
              : "Looking up a flight needs a connection. You can still add it by hand.",
          offerManual: true,
        };
      case "not_found":
        return {
          text: "We couldn't find that flight on that date. Check the number and the date, or add it by hand.",
          offerManual: true,
        };
      case "not_a_flight_number":
        return {
          text: "That doesn't look like a flight number. Try something like KL 1521.",
          offerManual: false,
        };
      case "budget_exhausted":
        return {
          text: "The shared flight lookups are used up for now. Try again later, or add the flight by hand.",
          offerManual: true,
        };
      case "provider_unavailable":
      case "provider_error":
        return {
          text: "The flight data service isn't answering. Try again in a few minutes, or add the flight by hand.",
          offerManual: true,
        };
      case "too_many_requests":
        return {
          text: "Too many tries in a short time. Wait a minute and try again.",
          offerManual: false,
        };
      default:
        if (err.status === 429) {
          return {
            text: "Too many tries in a short time. Wait a minute and try again.",
            offerManual: false,
          };
        }
        if (err.status === 401)
          return {
            text: "You've been signed out. Sign in again to add flights.",
            offerManual: false,
          };
    }
  }
  return { text: "Something went wrong. Please try again.", offerManual: true };
}

/**
 * Splits a message at its first sentence, for a banner: the first sentence is the title, the rest
 * the body ("We couldn't find that flight." / "Check the number and the date.").
 */
export function splitMessage(text: string): { title: string; body: string | null } {
  const m = /^(.+?[.!?])\s+(\S.*)$/s.exec(text.trim());
  return m ? { title: m[1] ?? text, body: m[2] ?? null } : { title: text.trim(), body: null };
}

/** Plain words for the email error codes the server (and `normalizeEmail`) use; null for others. */
export function emailErrorText(code: unknown): string | null {
  if (code === "email_required") return "Type your email address.";
  if (code === "email_invalid")
    return "That doesn't look like an email address. Check it and try again.";
  if (code === "email_taken") return "That email already has an account.";
  return null;
}

/** Plain-words message for a failed passkey ceremony. */
export function passkeyError(err: unknown): string {
  const name = err instanceof Error ? err.name : "";
  const code = (err as { code?: unknown } | null)?.code;
  if (name === "NotAllowedError" || name === "AbortError" || code === "ERROR_CEREMONY_ABORTED")
    return "That was cancelled. Tap the button to try again.";
  if (code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED")
    return "This device already has a passkey for Jetward. Try signing in instead.";
  if (code === "offline") return "You're offline. Connect and try again.";
  if (code === "invite_invalid") return "This invite link isn't valid any more. Ask for a new one.";
  if (code === "first_name_required") return "Type your first name first.";
  const mail = emailErrorText(code);
  if (mail) return mail;
  if (code === "rate_limited") return "Too many tries. Wait a few minutes and try again.";
  if (code === "unknown_passkey")
    return "No passkey for this app was found on this device. Use your invite link first.";
  return "That didn't work. Try again, or ask for a new invite.";
}

/** Toast text for Settings → Passkeys "Add a passkey". Unlike `passkeyError` it is about adding
 * a second one: Apple's save sheet is refused when iCloud Keychain already holds the account's passkey. */
export function addPasskeyError(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  const name = err instanceof Error ? err.name : "";
  // Checked before the cancelled case: the browser reports this as a refusal, not a cancel.
  if (code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED" || name === "InvalidStateError")
    return "Your iCloud Keychain already has a passkey for Jetward. For a second one, use another password manager (like 1Password) or a device on a different Apple account.";
  if (name === "NotAllowedError" || name === "AbortError" || code === "ERROR_CEREMONY_ABORTED")
    return "Passkey setup was cancelled.";
  if (err instanceof ApiError && err.offline) return "Adding a passkey needs a connection.";
  return "Couldn't add a passkey. Try again.";
}
