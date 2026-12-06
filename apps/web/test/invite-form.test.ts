import { describe, expect, it } from "vitest";
import { addPasskeyError } from "../src/lib/errors.ts";
import { checkInviteForm } from "../src/lib/invite-form.ts";
import {
  emailErrorText,
  invitePasskeyLabel,
  passkeyError,
  userAgentLabel,
} from "../src/lib/platform.ts";

describe("checkInviteForm", () => {
  it("passes cleaned values for a new account", () => {
    expect(checkInviteForm(false, "  Ada ", " Ada@Example.COM ")).toEqual({
      nameError: null,
      emailError: null,
      value: { firstName: "Ada", email: "ada@example.com" },
    });
  });
  it("needs an email for a new account", () => {
    const c = checkInviteForm(false, "Ada", "  ");
    expect(c.value).toBeNull();
    expect(c.emailError).toBe("Type your email address.");
    expect(c.nameError).toBeNull();
  });
  it("says when it doesn't look like an email", () => {
    for (const bad of ["ada", "ada@", "ada@example", "a b@example.com"])
      expect(checkInviteForm(false, "Ada", bad).emailError).toMatch(/doesn't look like an email/);
  });
  it("reports the name and the email together", () => {
    const c = checkInviteForm(false, " ", "nope");
    expect(c.nameError).toBe("Type your first name first.");
    expect(c.emailError).not.toBeNull();
    expect(c.value).toBeNull();
  });
  it("asks for nothing on a re-invite", () => {
    expect(checkInviteForm(true, "", "")).toEqual({ nameError: null, emailError: null, value: {} });
  });
});

describe("email error wording", () => {
  it("maps the server's codes to plain words", () => {
    expect(passkeyError({ code: "email_taken" })).toBe("That email already has an account.");
    expect(passkeyError({ code: "email_required" })).toBe("Type your email address.");
    expect(passkeyError({ code: "email_invalid" })).toMatch(/email address/);
  });
  it("has no text for other codes", () => {
    expect(emailErrorText("rate_limited")).toBeNull();
    expect(emailErrorText(undefined)).toBeNull();
  });
});

describe("user-agent labels", () => {
  it("keeps the existing Settings and device label copy", () => {
    expect(userAgentLabel("Mozilla iPhone")).toBe("iPhone");
    expect(userAgentLabel("Mozilla iPad Macintosh")).toBe("iPad");
    expect(userAgentLabel("Mozilla Macintosh")).toBe("Mac");
    expect(userAgentLabel("Mozilla Android")).toBe("Android");
    expect(userAgentLabel("Mozilla Windows")).toBe("Windows");
    expect(userAgentLabel("Mozilla Android", "device")).toBe("Android device");
    expect(userAgentLabel("Mozilla Windows", "device")).toBe("Windows PC");
    expect(userAgentLabel("unknown", "device")).toBe("Device");
    expect(userAgentLabel("unknown")).toBe("This device");
  });

  it("keeps Invite's passkey-specific labels", () => {
    expect(invitePasskeyLabel("Mozilla iPhone", 0)).toBe("iPhone or iPad");
    expect(invitePasskeyLabel("Mozilla Macintosh", 5)).toBe("iPhone or iPad");
    expect(invitePasskeyLabel("Mozilla Macintosh", 0)).toBe("Mac");
    expect(invitePasskeyLabel("unknown", 0)).toBe("This device");
  });
});

describe("add-a-passkey error wording", () => {
  it("explains a passkey the iCloud Keychain already holds", () => {
    const text = addPasskeyError({ code: "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED" });
    expect(text).toMatch(/^Your iCloud Keychain already has a passkey for Jetward\./);
    expect(text).toMatch(/1Password/);
    const err = new Error("x");
    err.name = "InvalidStateError";
    expect(addPasskeyError(err)).toBe(text);
  });
  it("keeps the cancelled and generic wording", () => {
    const err = new Error("x");
    err.name = "NotAllowedError";
    expect(addPasskeyError(err)).toBe("Passkey setup was cancelled.");
    expect(addPasskeyError(new Error("boom"))).toBe("Couldn't add a passkey. Try again.");
  });
});
