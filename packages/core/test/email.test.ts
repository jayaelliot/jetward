import { describe, expect, it } from "vitest";
import { EMAIL_MAX, normalizeEmail } from "../src/email.ts";

describe("normalizeEmail", () => {
  it("trims and lowercases", () => {
    expect(normalizeEmail("  Ada.Lovelace@Example.COM ")).toEqual({
      ok: true,
      email: "ada.lovelace@example.com",
    });
  });
  it("accepts plus tags, subdomains and hyphens", () => {
    for (const e of ["a+b@example.com", "a@mail.example.com", "a_b-c@my-host.example.org"])
      expect(normalizeEmail(e)).toMatchObject({ ok: true });
  });
  it("says required for empty, blank or missing values", () => {
    for (const v of ["", "   ", undefined, null, 5])
      expect(normalizeEmail(v)).toEqual({ ok: false, error: "email_required" });
  });
  it("says invalid for things that are not addresses", () => {
    for (const v of [
      "ada",
      "ada@",
      "@example.com",
      "ada@example",
      "ada@@example.com",
      "a b@example.com",
      "ada@example..com",
      "ada@.example.com",
      "ada@example.com.",
      "ada@-example.com",
      "ada@example.c",
      ".ada@example.com",
      "ada.@example.com",
      "a..b@example.com",
    ])
      expect(normalizeEmail(v), v).toEqual({ ok: false, error: "email_invalid" });
  });
  it("caps the length at 254", () => {
    const ok = `${"a".repeat(60)}@${"b".repeat(EMAIL_MAX - 60 - 5)}.com`;
    expect(ok).toHaveLength(EMAIL_MAX);
    expect(normalizeEmail(ok)).toMatchObject({ ok: true });
    expect(normalizeEmail(`a${ok}`)).toEqual({ ok: false, error: "email_invalid" });
  });
  it("caps the local part at 64", () => {
    expect(normalizeEmail(`${"a".repeat(65)}@example.com`)).toEqual({
      ok: false,
      error: "email_invalid",
    });
    expect(normalizeEmail(`${"a".repeat(64)}@example.com`)).toMatchObject({ ok: true });
  });
});
