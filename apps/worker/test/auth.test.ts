import { beforeEach, describe, expect, it } from "vitest";
import { createInvite } from "../src/routes/invites.ts";
import { Client, claim, db, ORIGIN, owner, resetDb } from "./helpers.ts";
import { softAuthenticator } from "./soft-authenticator.ts";

describe("accounts", () => {
  beforeEach(resetDb);

  it("owner invite → passkey → signed in as owner", async () => {
    const { client, res } = await owner();
    expect(res.body).toEqual({ ok: true });
    const me = await client.json<{
      firstName: string;
      role: string;
      suggestSecondPasskey: boolean;
    }>("/api/me");
    expect(me.body).toMatchObject({ firstName: "Dee", role: "owner", suggestSecondPasskey: true });
    // Signing in counts as being seen (admin "Last seen" is not "never").
    const seen = await db().first<{ t: number | null }>("SELECT last_seen_at AS t FROM user");
    expect(seen?.t).toBeTypeOf("number");
  });

  it("suggests a second passkey only for one passkey that is not backed up", async () => {
    const { client } = await owner();
    const me = async () =>
      (await client.json<{ id: string; suggestSecondPasskey: boolean }>("/api/me")).body;
    expect((await me()).suggestSecondPasskey).toBe(true);
    await db().run("UPDATE credential SET backed_up = 1");
    expect((await me()).suggestSecondPasskey).toBe(false);
    await db().run("UPDATE credential SET backed_up = 0");
    await db().run(
      "INSERT INTO credential (id, user_id, public_key, counter, created_at) VALUES ('second', ?, 'x', 0, 1)",
      (await me()).id,
    );
    expect((await me()).suggestSecondPasskey).toBe(false);
  });

  it("an invite works once", async () => {
    const { client } = await owner();
    const inv = await client.json<{ url: string }>("/api/admin/invites", { kind: "signup" });
    const first = await claim(inv.body.url, "Ada");
    expect(first.res.body).toEqual({ ok: true });
    const second = await claim(inv.body.url, "Eve");
    expect(second.res.status).toBe(400);
    const info = await new Client().json(`/api/invite/${inv.body.url.split("/invite/")[1]}`);
    expect(info.body).toEqual({ valid: false });
  });

  it("members can't create invites", async () => {
    const { client } = await owner();
    const inv = await client.json<{ url: string }>("/api/admin/invites", { kind: "signup" });
    const ada = await claim(inv.body.url, "Ada");
    const res = await ada.client.json("/api/admin/invites", { kind: "signup" });
    expect(res.status).toBe(403);
  });

  it("signs in again with the same passkey (e.g. inside the installed app)", async () => {
    const { passkey } = await owner();
    const app = new Client();
    const opt = await app.json<{ challengeId: string; options: never }>(
      "/api/auth/login/options",
      {},
    );
    const res = await app.json("/api/auth/login/verify", {
      challengeId: opt.body.challengeId,
      response: await passkey.get(opt.body.options),
    });
    expect(res.body).toEqual({ ok: true });
    expect((await app.json("/api/me")).status).toBe(200);
    // The challenge is single use.
    const replay = await app.json("/api/auth/login/verify", {
      challengeId: opt.body.challengeId,
      response: await passkey.get(opt.body.options),
    });
    expect(replay.status).toBe(400);
  });

  it("re-invite binds a new passkey to the existing account (recovery)", async () => {
    const { client } = await owner();
    const inv = await client.json<{ url: string }>("/api/admin/invites", { kind: "signup" });
    const ada = await claim(inv.body.url, "Ada");
    const adaId = (await ada.client.json<{ id: string }>("/api/me")).body.id;
    const re = await client.json<{ url: string }>("/api/admin/invites", {
      kind: "reinvite",
      bindUserId: adaId,
    });
    const info = await new Client().json(`/api/invite/${re.body.url.split("/invite/")[1]}`);
    expect(info.body).toEqual({ valid: true, kind: "reinvite", firstName: "Ada" });
    const restored = await claim(re.body.url);
    const me = await restored.client.json<{ id: string; passkeys: unknown[] }>("/api/me");
    expect(me.body.id).toBe(adaId);
    expect(me.body.passkeys).toHaveLength(2);
    const users = await db().first<{ n: number }>("SELECT COUNT(*) AS n FROM user");
    expect(users?.n).toBe(2);
  });

  it("an invite is not spent when creating the account fails", async () => {
    const { client } = await owner();
    const me = (await client.json<{ id: string }>("/api/me")).body;
    const inv = await client.json<{ url: string }>("/api/admin/invites", { kind: "signup" });
    const token = inv.body.url.split("/invite/")[1] ?? "";
    const c = new Client();
    const key = await softAuthenticator(new URL(ORIGIN).hostname, ORIGIN);
    const opt = await c.json<{ challengeId: string; options: never }>(
      "/api/auth/register/options",
      { inviteToken: token, firstName: "Ada", email: "ada@example.com" },
    );
    const response = (await key.create(opt.body.options)) as { id: string };
    // Make the account batch fail: the credential id is already taken.
    await db().run(
      "INSERT INTO credential (id, user_id, public_key, counter, created_at) VALUES (?, ?, 'x', 0, 0)",
      response.id,
      me.id,
    );
    const res = await c.call("/api/auth/register/verify", {
      challengeId: opt.body.challengeId,
      response,
      firstName: "Ada",
      email: "ada@example.com",
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    const users = await db().first<{ n: number }>("SELECT COUNT(*) AS n FROM user");
    expect(users?.n).toBe(1);
    const info = await new Client().json(`/api/invite/${token}`);
    expect(info.body).toEqual({ valid: true, kind: "signup" });
    // ...and still works.
    const again = await claim(inv.body.url, "Ada");
    expect(again.res.body).toEqual({ ok: true });
  });

  it("an invite spent by someone else between options and verify makes no account", async () => {
    const { client } = await owner();
    const inv = await client.json<{ url: string }>("/api/admin/invites", {
      kind: "reinvite",
      bindUserId: (await client.json<{ id: string }>("/api/me")).body.id,
    });
    const token = inv.body.url.split("/invite/")[1] ?? "";
    const c = new Client();
    const key = await softAuthenticator(new URL(ORIGIN).hostname, ORIGIN);
    const opt = await c.json<{ challengeId: string; options: never }>(
      "/api/auth/register/options",
      { inviteToken: token },
    );
    await db().run("UPDATE invite SET used_at = 1 WHERE kind = 'reinvite'");
    const res = await c.json("/api/auth/register/verify", {
      challengeId: opt.body.challengeId,
      response: await key.create(opt.body.options),
    });
    expect(res).toMatchObject({ status: 400, body: { error: "invite_invalid" } });
    const creds = await db().first<{ n: number }>("SELECT COUNT(*) AS n FROM credential");
    expect(creds?.n).toBe(1);
    expect((await c.call("/api/me")).status).toBe(401);
  });

  it("a second owner invite is refused without being spent", async () => {
    await owner();
    const inv = await createInvite(db(), ORIGIN, { kind: "owner", createdBy: null });
    const second = await claim(inv.url, "Eve");
    expect(second.res.status).toBe(400);
    const row = await db().first<{ used_at: number | null }>(
      "SELECT used_at FROM invite WHERE id = ?",
      inv.id,
    );
    expect(row?.used_at).toBeNull();
    const owners = await db().first<{ n: number }>(
      "SELECT COUNT(*) AS n FROM user WHERE role = 'owner'",
    );
    expect(owners?.n).toBe(1);
  });

  it("rejects a passkey made for another origin", async () => {
    const { client } = await owner();
    const inv = await client.json<{ url: string }>("/api/admin/invites", { kind: "signup" });
    const evil = await softAuthenticator(new URL(ORIGIN).hostname, "https://evil.example");
    const c = new Client();
    const opt = await c.json<{ challengeId: string; options: never }>(
      "/api/auth/register/options",
      {
        inviteToken: inv.body.url.split("/invite/")[1],
        firstName: "Eve",
        email: "eve@example.com",
      },
    );
    const res = await c.json("/api/auth/register/verify", {
      challengeId: opt.body.challengeId,
      response: await evil.create(opt.body.options),
      firstName: "Eve",
      email: "eve@example.com",
    });
    expect(res.status).toBe(400);
  });

  it("rejects cross-origin POSTs", async () => {
    const res = await exportsFetch("/api/auth/login/options", "https://evil.example");
    expect(res.status).toBe(403);
  });

  it("signs out", async () => {
    const { client } = await owner();
    await client.json("/api/auth/logout", {});
    expect((await client.json("/api/me")).status).toBe(401);
  });
});

async function exportsFetch(path: string, origin: string) {
  const { exports } = await import("cloudflare:workers");
  return exports.default.fetch(
    new Request(`${ORIGIN}${path}`, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: "{}",
    }),
  );
}
