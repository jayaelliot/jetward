import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createInvite } from "../src/routes/invites.ts";
import { Client, claim, db, emailFor, ORIGIN, owner, resetDb } from "./helpers.ts";
import { softAuthenticator } from "./soft-authenticator.ts";

interface RegOptions {
  challengeId: string;
  options: { user: { name: string; displayName: string } } & never;
}

const tokenOf = (url: string) => url.split("/invite/")[1] ?? "";

async function signupInvite(admin: Client) {
  const inv = await admin.json<{ url: string }>("/api/admin/invites", { kind: "signup" });
  return inv.body.url;
}

async function regOptions(c: Client, body: Record<string, unknown>) {
  return c.json<RegOptions & { error?: string }>("/api/auth/register/options", body);
}

describe("account email", () => {
  beforeEach(resetDb);

  it("stores the owner's email trimmed and lowercase, and /me returns it", async () => {
    const { client } = await owner();
    const me = await client.json<{ email: string | null }>("/api/me");
    expect(me.body.email).toBe("dee@example.com");

    const ada = await claim(await signupInvite(client), "Ada", "  Ada.L@Example.COM ");
    expect(ada.res.body).toEqual({ ok: true });
    expect((await ada.client.json<{ email: string }>("/api/me")).body.email).toBe(
      "ada.l@example.com",
    );
  });

  it("requires a valid email to make a new account, at options and at verify", async () => {
    const { client } = await owner();
    const url = await signupInvite(client);
    const c = new Client();
    for (const [email, error] of [
      [undefined, "email_required"],
      ["   ", "email_required"],
      ["not-an-email", "email_invalid"],
      ["a@b", "email_invalid"],
    ] as const) {
      const res = await regOptions(c, {
        inviteToken: tokenOf(url),
        firstName: "Ada",
        ...(email === undefined ? {} : { email }),
      });
      expect(res, `${email}`).toMatchObject({ status: 400, body: { error } });
    }

    // Verify checks it again (a client that skipped options, or changed it in between).
    const key = await softAuthenticator(new URL(ORIGIN).hostname, ORIGIN);
    const opt = await regOptions(c, {
      inviteToken: tokenOf(url),
      firstName: "Ada",
      email: "ada@example.com",
    });
    const res = await c.json("/api/auth/register/verify", {
      challengeId: opt.body.challengeId,
      response: await key.create(opt.body.options as never),
      firstName: "Ada",
    });
    expect(res).toMatchObject({ status: 400, body: { error: "email_required" } });
    // Nothing was made, and the invite is still good.
    const users = await db().first<{ n: number }>("SELECT COUNT(*) AS n FROM user");
    expect(users?.n).toBe(1);
    expect((await claim(url, "Ada")).res.body).toEqual({ ok: true });
  });

  it("the first (owner) invite needs an email too", async () => {
    const inv = await createInvite(db(), ORIGIN, { kind: "owner", createdBy: null });
    const res = await regOptions(new Client(), { inviteToken: tokenOf(inv.url), firstName: "Dee" });
    expect(res).toMatchObject({ status: 400, body: { error: "email_required" } });
    expect((await claim(inv.url, "Dee")).res.body).toEqual({ ok: true });
  });

  it("names the passkey with the email and shows the first name as the display name", async () => {
    const { client } = await owner();
    const url = await signupInvite(client);
    const opt = await regOptions(new Client(), {
      inviteToken: tokenOf(url),
      firstName: "Ada",
      email: "Ada@Example.com",
    });
    const user = (opt.body.options as unknown as { user: { name: string; displayName: string } })
      .user;
    expect(user).toMatchObject({ name: "ada@example.com", displayName: "Ada" });
  });

  it("a re-invite takes no email and names the passkey after the existing account", async () => {
    const { client } = await owner();
    const url = await signupInvite(client);
    const ada = await claim(url, "Ada");
    const adaId = (await ada.client.json<{ id: string }>("/api/me")).body.id;
    const re = await client.json<{ url: string }>("/api/admin/invites", {
      kind: "reinvite",
      bindUserId: adaId,
    });
    const opt = await regOptions(new Client(), { inviteToken: tokenOf(re.body.url) });
    expect(opt.status).toBe(200);
    const user = (opt.body.options as unknown as { user: { name: string; displayName: string } })
      .user;
    expect(user).toMatchObject({ name: "ada@example.com", displayName: "Ada" });
    // The account keeps its address.
    const restored = await claim(re.body.url);
    expect(restored.res.body).toEqual({ ok: true });
    expect((await restored.client.json<{ email: string }>("/api/me")).body.email).toBe(
      "ada@example.com",
    );
  });

  it("a re-invite for an account without an email falls back to the first name", async () => {
    const { client } = await owner();
    const me = (await client.json<{ id: string }>("/api/me")).body;
    await db().run("UPDATE user SET email = NULL WHERE id = ?", me.id);
    const re = await client.json<{ url: string }>("/api/admin/invites", {
      kind: "reinvite",
      bindUserId: me.id,
    });
    const opt = await regOptions(new Client(), { inviteToken: tokenOf(re.body.url) });
    expect((opt.body.options as unknown as { user: { name: string } }).user.name).toBe("Dee");
  });

  it("adding a passkey while signed in uses the email, or the first name when there is none", async () => {
    const { client } = await owner();
    const withEmail = await client.json<RegOptions>("/api/auth/register/options", {});
    expect(
      (withEmail.body.options as unknown as { user: { name: string; displayName: string } }).user,
    ).toMatchObject({ name: "dee@example.com", displayName: "Dee" });
    await db().run("UPDATE user SET email = NULL");
    const without = await client.json<RegOptions>("/api/auth/register/options", {});
    expect((without.body.options as unknown as { user: { name: string } }).user.name).toBe("Dee");
  });

  it("refuses an email another account has, ignoring case, at options time", async () => {
    const { client } = await owner();
    const first = await signupInvite(client);
    expect((await claim(first, "Ada", "ada@example.com")).res.body).toEqual({ ok: true });
    const second = await signupInvite(client);
    const res = await regOptions(new Client(), {
      inviteToken: tokenOf(second),
      firstName: "Eve",
      email: "ADA@Example.com",
    });
    expect(res).toMatchObject({ status: 409, body: { error: "email_taken" } });
    // The owner's address counts too.
    const own = await regOptions(new Client(), {
      inviteToken: tokenOf(second),
      firstName: "Eve",
      email: emailFor("Dee"),
    });
    expect(own.status).toBe(409);
  });

  it("the index settles a race at verify: email_taken, no account, invite not spent", async () => {
    const { client } = await owner();
    const urlA = await signupInvite(client);
    const urlB = await signupInvite(client);
    // Both get past the options-time check with the same address...
    const a = new Client();
    const b = new Client();
    const keyA = await softAuthenticator(new URL(ORIGIN).hostname, ORIGIN);
    const keyB = await softAuthenticator(new URL(ORIGIN).hostname, ORIGIN);
    const body = (url: string, firstName: string) => ({
      inviteToken: tokenOf(url),
      firstName,
      email: "race@example.com",
    });
    const optA = await regOptions(a, body(urlA, "Ann"));
    const optB = await regOptions(b, body(urlB, "Bob"));
    expect([optA.status, optB.status]).toEqual([200, 200]);
    // ...and then A finishes first.
    const resA = await a.json("/api/auth/register/verify", {
      challengeId: optA.body.challengeId,
      response: await keyA.create(optA.body.options as never),
      firstName: "Ann",
      email: "race@example.com",
    });
    expect(resA.body).toEqual({ ok: true });
    const resB = await b.json("/api/auth/register/verify", {
      challengeId: optB.body.challengeId,
      response: await keyB.create(optB.body.options as never),
      firstName: "Bob",
      email: "Race@Example.com",
    });
    expect(resB).toMatchObject({ status: 409, body: { error: "email_taken" } });
    const users = await db().first<{ n: number }>("SELECT COUNT(*) AS n FROM user");
    expect(users?.n).toBe(2);
    expect((await b.call("/api/me")).status).toBe(401);
    // B's invite is still unspent, so B can try again with another address.
    const info = await new Client().json(`/api/invite/${tokenOf(urlB)}`);
    expect(info.body).toEqual({ valid: true, kind: "signup" });
    expect((await claim(urlB, "Bob", "bob@example.com")).res.body).toEqual({ ok: true });
  });

  describe("PUT /me/email", () => {
    it("needs a session", async () => {
      const res = await new Client().json("/api/me/email", { email: "x@example.com" }, "PUT");
      expect(res.status).toBe(401);
    });

    it("sets and changes the address, normalised", async () => {
      const { client } = await owner();
      await db().run("UPDATE user SET email = NULL");
      expect((await client.json<{ email: string | null }>("/api/me")).body.email).toBeNull();
      const set = await client.json("/api/me/email", { email: " Dee@Example.COM " }, "PUT");
      expect(set).toMatchObject({ status: 200, body: { email: "dee@example.com" } });
      expect((await client.json<{ email: string }>("/api/me")).body.email).toBe("dee@example.com");
      // Saving your own address again is fine (changing only the case, too).
      expect((await client.json("/api/me/email", { email: "DEE@example.com" }, "PUT")).status).toBe(
        200,
      );
    });

    it("says what is wrong", async () => {
      const { client } = await owner();
      expect(await client.json("/api/me/email", { email: "" }, "PUT")).toMatchObject({
        status: 400,
        body: { error: "email_required" },
      });
      expect(await client.json("/api/me/email", {}, "PUT")).toMatchObject({
        status: 400,
        body: { error: "email_required" },
      });
      expect(await client.json("/api/me/email", { email: "nope" }, "PUT")).toMatchObject({
        status: 400,
        body: { error: "email_invalid" },
      });
      expect((await client.json("/api/me/email", "text", "PUT")).status).toBe(400);
      // Nothing changed.
      expect((await client.json<{ email: string }>("/api/me")).body.email).toBe("dee@example.com");
    });

    it("409s when another account has it, ignoring case", async () => {
      const { client } = await owner();
      const ada = await claim(await signupInvite(client), "Ada");
      const res = await ada.client.json("/api/me/email", { email: "DEE@example.com" }, "PUT");
      expect(res).toMatchObject({ status: 409, body: { error: "email_taken" } });
      expect((await ada.client.json<{ email: string }>("/api/me")).body.email).toBe(
        "ada@example.com",
      );
    });

    it("is rate limited", async () => {
      const { client } = await owner();
      let last = 0;
      for (let i = 0; i < 21; i++) {
        last = (await client.json("/api/me/email", { email: "dee@example.com" }, "PUT")).status;
      }
      expect(last).toBe(429);
    });
  });

  it("a deleted account's address can be used again", async () => {
    const { client } = await owner();
    const ada = await claim(await signupInvite(client), "Ada", "ada@example.com");
    expect((await ada.client.json("/api/me", undefined, "DELETE")).body).toEqual({ ok: true });
    const again = await claim(await signupInvite(client), "Ada2", "ada@example.com");
    expect(again.res.body).toEqual({ ok: true });
  });

  it("a soft-deleted row doesn't hold its address either", async () => {
    const { client } = await owner();
    await claim(await signupInvite(client), "Ada", "ada@example.com");
    await db().run("UPDATE user SET deleted_at = 1 WHERE first_name = 'Ada'");
    const again = await claim(await signupInvite(client), "Eve", "ada@example.com");
    expect(again.res.body).toEqual({ ok: true });
  });

  it("Admin lists every user's email; members can't read it", async () => {
    const { client } = await owner();
    const ada = await claim(await signupInvite(client), "Ada");
    const ov = await client.json<{ users: { firstName: string; email: string | null }[] }>(
      "/api/admin/overview",
    );
    expect(ov.body.users.map((u) => [u.firstName, u.email])).toEqual([
      ["Dee", "dee@example.com"],
      ["Ada", "ada@example.com"],
    ]);
    expect((await ada.client.call("/api/admin/overview")).status).toBe(403);
    // A member's own /me shows only their own address.
    const me = await ada.client.json("/api/me");
    expect(JSON.stringify(me.body)).not.toContain("dee@example.com");
  });
});

describe("migration 0003", () => {
  beforeEach(resetDb);
  const insert = (id: string, email: string | null, deletedAt: number | null = null) =>
    env.DB.prepare(
      "INSERT INTO user (id, first_name, email, created_at, deleted_at) VALUES (?, 'X', ?, 1, ?)",
    )
      .bind(id, email, deletedAt)
      .run();

  it("adds a nullable email column; many accounts may have none", async () => {
    await insert("a", null);
    await insert("b", null);
    const { results } = await env.DB.prepare("PRAGMA table_info(user)").all<{
      name: string;
      notnull: number;
    }>();
    expect(results.find((r) => r.name === "email")).toMatchObject({ notnull: 0 });
  });

  it("keeps live addresses unique, ignoring case", async () => {
    await insert("a", "ada@example.com");
    await expect(insert("b", "Ada@Example.com")).rejects.toThrow(/user_email_unique/);
  });

  it("lets a deleted row's address be used again", async () => {
    await insert("a", "ada@example.com", 5);
    await insert("b", "ada@example.com");
    await expect(insert("c", "ada@example.com")).rejects.toThrow();
  });
});
