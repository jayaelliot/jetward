import { normalizeEmail } from "@jetward/core";
import { emailErrorText } from "./platform.ts";

export interface InviteFormCheck {
  nameError: string | null;
  emailError: string | null;
  /** The cleaned values to send, when both are fine (or not needed, for a re-invite). */
  value: { firstName?: string; email?: string } | null;
}

/**
 * Checks the invite form before the passkey step. A new account needs a first name and an
 * email; a re-invite needs neither. Both fields are checked at once so one tap shows every problem.
 */
export function checkInviteForm(reinvite: boolean, name: string, email: string): InviteFormCheck {
  if (reinvite) return { nameError: null, emailError: null, value: {} };
  const firstName = name.trim();
  const mail = normalizeEmail(email);
  const nameError = firstName ? null : "Type your first name first.";
  const emailError = mail.ok ? null : emailErrorText(mail.error);
  if (nameError || !mail.ok) return { nameError, emailError, value: null };
  return { nameError: null, emailError: null, value: { firstName, email: mail.email } };
}
