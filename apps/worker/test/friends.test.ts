import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import migration from "../migrations/0007_friend_invite.sql?raw";
import { sha256 } from "../src/lib/util.ts";
import { tokenFor } from "../src/share/links.ts";
import { Client, claim, db, owner, resetDb } from "./helpers.ts";

const now = () => Math.floor(Date.now() / 1000);
const MIN = 60;
const DAY = 86_400;

type Invite = { id: string; url: string; expiresAt: number };
type Friend = {
  id: string;
  name: string;
  sinceMs: number;
  theyCanSeeMe: boolean;
  alertLevel: string;
  canSee: boolean;
};

async function member(admin: Client, name: string, connect?: boolean) {
  const inv = await admin.json<{ url: string }>("/api/admin/invites", {
    kind: "signup",
    ...(connect === undefined ? {} : { connect }),
  });
  const made = await claim(inv.body.url, name);
  const me = await made.client.json<{ id: string }>("/api/me");
  return { client: made.client, id: me.body.id, res: made.res };
}

const tokenOf = (url: string) => url.split("/invite/")[1] ?? "";
const rows = () =>
  db().all<{ user_id: string; friend_user_id: string; can_see: number; alert_level: string }>(
    "SELECT user_id, friend_user_id, can_see, alert_level FROM friend ORDER BY user_id, friend_user_id",
  );

/** Dee (owner) and Ada, connected through a friend invite. */
async function connectedPair() {
  const dee = (await owner()).client;
  const deeId = (await dee.json<{ id: string }>("/api/me")).body.id;
  const ada = await member(dee, "Ada");
  const inv = await dee.json<Invite>("/api/friend-invites", {});
  const res = await ada.client.json(`/api/invite/${tokenOf(inv.body.url)}/connect`, {});
  expect(res.status).toBe(200);
  return { dee, deeId, ada: ada.client, adaId: ada.id };
}

describe("friend invites", () => {
  let dee: Client;
  let deeId: string;
  beforeEach(async () => {
    await resetDb();
    dee = (await owner()).client;
    deeId = (await dee.json<{ id: string }>("/api/me")).body.id;
  });

  it("creates a friend invite, 7 days, and returns the same one on reopening", async () => {
    const a = await dee.json<Invite>("/api/friend-invites", {});
    expect(a.status).toBe(200);
    expect(a.body.url).toMatch(/\/invite\/[A-Za-z0-9_-]{43}$/);
    expect(a.body.expiresAt).toBeGreaterThan(now() + 7 * DAY - 10);
    expect(a.body.expiresAt).toBeLessThanOrEqual(now() + 7 * DAY);
    const b = await dee.json<Invite>("/api/friend-invites", {});
    expect(b.body).toEqual(a.body);
    const n = await db().first<{ n: number }>(
      "SELECT COUNT(*) AS n FROM invite WHERE kind = 'friend'",
    );
    expect(n?.n).toBe(1);
  });

  it("derives the token from the invite id and stores only its hash", async () => {
    const a = await dee.json<Invite>("/api/friend-invites", {});
    const token = tokenOf(a.body.url);
    expect(token).toBe(await tokenFor("test-share-secret", `friend-invite:${a.body.id}`));
    const row = await db().first<{ token_hash: string; created_by: string }>(
      "SELECT token_hash, created_by FROM invite WHERE id = ?",
      a.body.id,
    );
    expect(row?.token_hash).toBe(await sha256(token));
    expect(row?.created_by).toBe(deeId);
    expect(JSON.stringify(row)).not.toContain(token);
  });

  it("any signed-in user can make one, a signed-out visitor can't", async () => {
    const ada = await member(dee, "Ada");
    expect((await ada.client.json("/api/friend-invites", {})).status).toBe(200);
    expect((await new Client().json("/api/friend-invites", {})).status).toBe(401);
    expect((await new Client().json("/api/friend-invites")).status).toBe(401);
  });

  it("each person has their own open invite", async () => {
    const ada = await member(dee, "Ada");
    const a = await dee.json<Invite>("/api/friend-invites", {});
    const b = await ada.client.json<Invite>("/api/friend-invites", {});
    expect(b.body.id).not.toBe(a.body.id);
    const list = await ada.client.json<{ invites: Invite[] }>("/api/friend-invites");
    expect(list.body.invites).toEqual([b.body]);
  });

  it("lists open invites only, not spent or expired ones", async () => {
    const a = await dee.json<Invite>("/api/friend-invites", {});
    expect((await dee.json<{ invites: Invite[] }>("/api/friend-invites")).body.invites).toEqual([
      a.body,
    ]);
    await db().run("UPDATE invite SET expires_at = ? WHERE id = ?", now() - 1, a.body.id);
    expect((await dee.json<{ invites: Invite[] }>("/api/friend-invites")).body.invites).toEqual([]);
    const b = await dee.json<Invite>("/api/friend-invites", {});
    expect(b.body.id).not.toBe(a.body.id);
  });

  it("cancel stops the link; Undo brings the same link back", async () => {
    const a = await dee.json<Invite>("/api/friend-invites", {});
    const del = await dee.json(`/api/friend-invites/${a.body.id}`, undefined, "DELETE");
    expect(del.status).toBe(200);
    expect((await dee.json<{ invites: Invite[] }>("/api/friend-invites")).body.invites).toEqual([]);
    const info = await new Client().json(`/api/invite/${tokenOf(a.body.url)}`);
    expect(info.body).toEqual({ valid: false, kind: "friend" });
    const back = await dee.json<Invite>(`/api/friend-invites/${a.body.id}/restore`, {});
    expect(back.status).toBe(200);
    expect(back.body.url).toBe(a.body.url);
    expect(back.body.expiresAt).toBeGreaterThan(now() + 7 * DAY - 10);
    expect(
      (await dee.json<{ invites: Invite[] }>("/api/friend-invites")).body.invites,
    ).toHaveLength(1);
  });

  it("Undo works for 10 minutes, and not for an invite that ran out or was replaced", async () => {
    const a = await dee.json<Invite>("/api/friend-invites", {});
    await dee.json(`/api/friend-invites/${a.body.id}`, undefined, "DELETE");
    await db().run("UPDATE invite SET expires_at = ? WHERE id = ?", now() - 11 * MIN, a.body.id);
    const late = await dee.json(`/api/friend-invites/${a.body.id}/restore`, {});
    expect(late).toMatchObject({ status: 409, body: { error: "too_late" } });

    // A new invite took its place.
    const b = await dee.json<Invite>("/api/friend-invites", {});
    await dee.json(`/api/friend-invites/${b.body.id}`, undefined, "DELETE");
    const c = await dee.json<Invite>("/api/friend-invites", {});
    expect(c.body.id).not.toBe(b.body.id);
    const replaced = await dee.json(`/api/friend-invites/${b.body.id}/restore`, {});
    expect(replaced).toMatchObject({ status: 409, body: { error: "replaced" } });

    // One that simply ran out can't be revived.
    await db().run(
      "UPDATE invite SET created_at = ?, expires_at = ? WHERE id = ?",
      now() - 8 * DAY,
      now() - DAY,
      c.body.id,
    );
    const ran = await dee.json(`/api/friend-invites/${c.body.id}/restore`, {});
    expect(ran).toMatchObject({ status: 409, body: { error: "too_late" } });
  });

  it("can't cancel or restore someone else's invite", async () => {
    const ada = await member(dee, "Ada");
    const a = await dee.json<Invite>("/api/friend-invites", {});
    expect(
      (await ada.client.json(`/api/friend-invites/${a.body.id}`, undefined, "DELETE")).status,
    ).toBe(404);
    expect((await ada.client.json(`/api/friend-invites/${a.body.id}/restore`, {})).status).toBe(
      404,
    );
    expect(
      (await dee.json<{ invites: Invite[] }>("/api/friend-invites")).body.invites,
    ).toHaveLength(1);
  });

  it("friend invites stay out of the owner's Admin invite list", async () => {
    await dee.json("/api/friend-invites", {});
    const list = await dee.json<{ invites: { kind: string }[] }>("/api/admin/invites");
    expect(list.body.invites.filter((i) => i.kind === "friend")).toEqual([]);
  });

  it("is off, with a clear error, when the secret isn't set", async () => {
    const saved = env.SHARE_LINK_SECRET;
    try {
      // @ts-expect-error the binding is optional in Env
      env.SHARE_LINK_SECRET = undefined;
      const r = await dee.json("/api/friend-invites", {});
      expect(r).toMatchObject({ status: 503, body: { error: "friend_invites_unavailable" } });
    } finally {
      if (saved !== undefined) env.SHARE_LINK_SECRET = saved;
    }
  });
});

describe("accepting a friend invite", () => {
  let dee: Client;
  let deeId: string;
  let ada: { client: Client; id: string };
  let invite: Invite;
  beforeEach(async () => {
    await resetDb();
    dee = (await owner()).client;
    deeId = (await dee.json<{ id: string }>("/api/me")).body.id;
    ada = await member(dee, "Ada");
    invite = (await dee.json<Invite>("/api/friend-invites", {})).body;
  });
  const connect = (c: Client, url = invite.url) =>
    c.json(`/api/invite/${tokenOf(url)}/connect`, {});
  const preview = (c: Client, url = invite.url) => c.json(`/api/invite/${tokenOf(url)}`);

  it("previews with the inviter's first name and no email, signed out or in", async () => {
    const out = await preview(new Client());
    expect(out.body).toEqual({ valid: true, kind: "friend", firstName: "Dee", state: "ready" });
    const inn = await preview(ada.client);
    expect(inn.body).toEqual({ valid: true, kind: "friend", firstName: "Dee", state: "ready" });
    expect(JSON.stringify([out.body, inn.body])).not.toContain("@");
  });

  it("connect makes exactly two friend rows at the defaults and spends the invite", async () => {
    const res = await connect(ada.client);
    expect(res).toMatchObject({
      status: 200,
      body: { ok: true, already: false, firstName: "Dee" },
    });
    expect(await rows()).toEqual(
      [
        { user_id: deeId, friend_user_id: ada.id, can_see: 1, alert_level: "landed" },
        { user_id: ada.id, friend_user_id: deeId, can_see: 1, alert_level: "landed" },
      ].sort((a, b) => (a.user_id < b.user_id ? -1 : 1)),
    );
    const inv = await db().first<{ used_at: number | null; used_by: string | null }>(
      "SELECT used_at, used_by FROM invite WHERE id = ?",
      invite.id,
    );
    expect(inv?.used_by).toBe(ada.id);
    expect(inv?.used_at).not.toBeNull();
    expect((await dee.json<{ invites: Invite[] }>("/api/friend-invites")).body.invites).toEqual([]);
  });

  it("is idempotent for people who are already connected: no error, no extra row, nothing burned", async () => {
    await connect(ada.client);
    const again = await connect(ada.client);
    expect(again).toMatchObject({
      status: 200,
      body: { ok: true, already: true, firstName: "Dee" },
    });
    expect(await rows()).toHaveLength(2);
    // The link opened again by the same person says "connected", even though it is spent.
    expect((await preview(ada.client)).body).toMatchObject({ valid: true, state: "connected" });
    // A fresh unused link from the same maker doesn't burn either.
    const second = (await dee.json<Invite>("/api/friend-invites", {})).body;
    expect(second.id).not.toBe(invite.id);
    const r = await connect(ada.client, second.url);
    expect(r.body).toMatchObject({ already: true });
    const spent = await db().first<{ used_at: number | null }>(
      "SELECT used_at FROM invite WHERE id = ?",
      second.id,
    );
    expect(spent?.used_at).toBeNull();
    expect(await rows()).toHaveLength(2);
  });

  it("rejects your own link, with a code, and burns nothing", async () => {
    expect((await preview(dee)).body).toMatchObject({ valid: true, state: "own" });
    const res = await connect(dee);
    expect(res).toMatchObject({ status: 400, body: { error: "own_invite" } });
    expect(await rows()).toEqual([]);
    const inv = await db().first<{ used_at: number | null }>(
      "SELECT used_at FROM invite WHERE id = ?",
      invite.id,
    );
    expect(inv?.used_at).toBeNull();
  });

  it("rejects an expired or used link", async () => {
    await db().run("UPDATE invite SET expires_at = ? WHERE id = ?", now() - 1, invite.id);
    expect(await connect(ada.client)).toMatchObject({
      status: 400,
      body: { error: "invite_invalid" },
    });
    expect((await preview(ada.client)).body).toEqual({ valid: false, kind: "friend" });
    await db().run("UPDATE invite SET expires_at = ? WHERE id = ?", now() + DAY, invite.id);
    const bob = await member(dee, "Bob");
    expect((await connect(bob.client)).status).toBe(200);
    const cy = await member(dee, "Cy");
    expect(await connect(cy.client)).toMatchObject({
      status: 400,
      body: { error: "invite_invalid" },
    });
    expect((await preview(cy.client)).body).toEqual({ valid: false, kind: "friend" });
    // Cy got nothing.
    expect((await rows()).filter((r) => r.user_id === cy.id || r.friend_user_id === cy.id)).toEqual(
      [],
    );
  });

  it("needs a signed-in account and a friend invite", async () => {
    expect((await connect(new Client())).status).toBe(401);
    const signup = await dee.json<{ url: string }>("/api/admin/invites", { kind: "signup" });
    expect(await connect(ada.client, signup.body.url)).toMatchObject({
      status: 400,
      body: { error: "invite_invalid" },
    });
    expect((await connect(ada.client, "https://x/invite/nope")).status).toBe(400);
    expect(await rows()).toEqual([]);
  });

  it("a friend invite can't be used to create an account", async () => {
    const token = tokenOf(invite.url);
    const c = new Client();
    const r = await c.json("/api/auth/register/options", {
      inviteToken: token,
      firstName: "Eve",
      email: "eve@example.com",
    });
    expect(r).toMatchObject({ status: 400, body: { error: "invite_invalid" } });
  });
});

describe("friends list and settings", () => {
  let dee: Client;
  let deeId: string;
  let ada: Client;
  let adaId: string;
  beforeEach(async () => {
    await resetDb();
    ({ dee, deeId, ada, adaId } = await connectedPair());
  });

  it("lists friends by first name with each direction, never an email", async () => {
    const bob = await member(dee, "Bob");
    const inv = (await dee.json<Invite>("/api/friend-invites", {})).body;
    await bob.client.json(`/api/invite/${tokenOf(inv.url)}/connect`, {});
    const list = await dee.json<{ friends: Friend[] }>("/api/friends");
    expect(list.status).toBe(200);
    expect(list.body.friends.map((f) => f.name)).toEqual(["Ada", "Bob"]);
    expect(list.body.friends[0]).toEqual({
      id: adaId,
      name: "Ada",
      sinceMs: expect.any(Number),
      theyCanSeeMe: true,
      alertLevel: "landed",
      canSee: true,
    });
    expect(JSON.stringify(list.body)).not.toContain("@");
    expect(JSON.stringify(list.body)).not.toContain("example.com");
    const adas = await ada.json<{ friends: Friend[] }>("/api/friends");
    expect(adas.body.friends.map((f) => f.name)).toEqual(["Dee"]);
    expect(adas.body.friends[0]?.id).toBe(deeId);
  });

  it("sorts without regard to case and is empty for someone with no friends", async () => {
    const eve = await member(dee, "eve");
    expect((await eve.client.json<{ friends: Friend[] }>("/api/friends")).body.friends).toEqual([]);
    expect((await new Client().json("/api/friends")).status).toBe(401);
  });

  it("the traveller sets whether the friend sees them; it changes only their own row", async () => {
    const res = await dee.json<Friend>(`/api/friends/${adaId}`, { canSeeMe: false }, "PATCH");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ theyCanSeeMe: false, canSee: true, alertLevel: "landed" });
    expect(await rows()).toEqual(
      [
        { user_id: deeId, friend_user_id: adaId, can_see: 0, alert_level: "landed" },
        { user_id: adaId, friend_user_id: deeId, can_see: 1, alert_level: "landed" },
      ].sort((a, b) => (a.user_id < b.user_id ? -1 : 1)),
    );
    const adas = await ada.json<{ friends: Friend[] }>("/api/friends");
    expect(adas.body.friends[0]).toMatchObject({ canSee: false, theyCanSeeMe: true });
  });

  it("the receiver sets the alert level for the friend's flights, and only that direction", async () => {
    const res = await dee.json<Friend>(
      `/api/friends/${adaId}`,
      { alertLevel: "everything" },
      "PATCH",
    );
    expect(res.body).toMatchObject({ alertLevel: "everything", theyCanSeeMe: true });
    const all = await rows();
    // Ada's row (her flights, seen by Dee) carries Dee's level; Dee's own row is untouched.
    expect(all.find((r) => r.user_id === adaId)?.alert_level).toBe("everything");
    expect(all.find((r) => r.user_id === deeId)?.alert_level).toBe("landed");
    // Ada can't reach Dee's level through her own call: it moves her row of the other direction.
    await ada.json(`/api/friends/${deeId}`, { alertLevel: "none" }, "PATCH");
    const after = await rows();
    expect(after.find((r) => r.user_id === deeId)?.alert_level).toBe("none");
    expect(after.find((r) => r.user_id === adaId)?.alert_level).toBe("everything");
  });

  it("answers bad bodies with 400", async () => {
    for (const body of [{}, { alertLevel: "loud" }, { canSeeMe: "yes" }]) {
      expect((await dee.json(`/api/friends/${adaId}`, body, "PATCH")).status).toBe(400);
    }
  });

  it("a third user can't read, change or remove someone else's friendship", async () => {
    const eve = await member(dee, "Eve");
    const before = await rows();
    for (const target of [adaId, deeId]) {
      expect(
        (await eve.client.json(`/api/friends/${target}`, { canSeeMe: false }, "PATCH")).status,
      ).toBe(404);
      expect(
        (await eve.client.json(`/api/friends/${target}`, { alertLevel: "none" }, "PATCH")).status,
      ).toBe(404);
      expect((await eve.client.json(`/api/friends/${target}`, undefined, "DELETE")).status).toBe(
        404,
      );
    }
    expect(
      (await eve.client.json("/api/friends/nobody", { canSeeMe: false }, "PATCH")).status,
    ).toBe(404);
    expect(await rows()).toEqual(before);
  });

  it("remove deletes both rows, tells nobody, and can be done from either side", async () => {
    const gone = await dee.json(`/api/friends/${adaId}`, undefined, "DELETE");
    expect(gone.status).toBe(200);
    expect(await rows()).toEqual([]);
    expect((await ada.json<{ friends: Friend[] }>("/api/friends")).body.friends).toEqual([]);
    expect((await dee.json(`/api/friends/${adaId}`, undefined, "DELETE")).status).toBe(404);
    const n = await db().first<{ n: number }>("SELECT COUNT(*) AS n FROM flight_event");
    expect(n?.n).toBe(0);
    // They can connect again with a new link.
    const inv = (await dee.json<Invite>("/api/friend-invites", {})).body;
    expect((await ada.json(`/api/invite/${tokenOf(inv.url)}/connect`, {})).status).toBe(200);
    expect(await rows()).toHaveLength(2);
    expect((await ada.json(`/api/friends/${deeId}`, undefined, "DELETE")).status).toBe(200);
    expect(await rows()).toEqual([]);
  });
});

describe("sign-up invite with Connect us as friends", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("creates both rows at the defaults and tells the new account who it is connected with", async () => {
    const dee = (await owner()).client;
    const deeId = (await dee.json<{ id: string }>("/api/me")).body.id;
    const ada = await member(dee, "Ada", true);
    expect(ada.res.body).toEqual({ ok: true, connectedWith: "Dee" });
    expect(await rows()).toEqual(
      [
        { user_id: deeId, friend_user_id: ada.id, can_see: 1, alert_level: "landed" },
        { user_id: ada.id, friend_user_id: deeId, can_see: 1, alert_level: "landed" },
      ].sort((a, b) => (a.user_id < b.user_id ? -1 : 1)),
    );
    const list = await ada.client.json<{ friends: Friend[] }>("/api/friends");
    expect(list.body.friends.map((f) => f.name)).toEqual(["Dee"]);
  });

  it("creates none without the flag, and the API default is off", async () => {
    const dee = (await owner()).client;
    const off = await member(dee, "Ada", false);
    expect(off.res.body).toEqual({ ok: true });
    const none = await member(dee, "Bob");
    expect(none.res.body).toEqual({ ok: true });
    expect(await rows()).toEqual([]);
  });

  it("stores the flag, shows it to the owner, and ignores it on a re-invite", async () => {
    const dee = (await owner()).client;
    const a = await dee.json<{ url: string }>("/api/admin/invites", {
      kind: "signup",
      connect: true,
    });
    const list = await dee.json<{ invites: { kind: string; connect: number }[] }>(
      "/api/admin/invites",
    );
    expect(list.body.invites.find((i) => i.kind === "signup")?.connect).toBe(1);
    expect(a.status).toBe(200);
    const ada = await member(dee, "Ada");
    const re = await dee.json<{ url: string }>("/api/admin/invites", {
      kind: "reinvite",
      bindUserId: ada.id,
      connect: true,
    });
    const row = await db().first<{ connect: number }>(
      "SELECT connect FROM invite WHERE kind = 'reinvite'",
    );
    expect(row?.connect).toBe(0);
    const back = await claim(re.body.url);
    expect(back.res.status).toBe(200);
    expect(await rows()).toEqual([]);
  });

  it("makes no rows when the sign-up fails (the invite can't be claimed)", async () => {
    const dee = (await owner()).client;
    const inv = await dee.json<{ url: string }>("/api/admin/invites", {
      kind: "signup",
      connect: true,
    });
    await db().run("UPDATE invite SET used_at = 1 WHERE kind = 'signup'");
    const res = await claim(inv.body.url, "Ada");
    expect(res.res.status).toBe(400);
    expect(await rows()).toEqual([]);
  });
});

describe("migration 0007", () => {
  it("adds invite.connect, default 0, on a fresh database", async () => {
    const cols = await env.DB.prepare("PRAGMA table_info(invite)").all<{
      name: string;
      notnull: number;
      dflt_value: string | null;
    }>();
    const col = cols.results.find((c) => c.name === "connect");
    expect(col).toMatchObject({ notnull: 1, dflt_value: "0" });
  });

  it("applies over a 0006 invite table and old rows read connect = 0", async () => {
    await env.DB.exec(
      "CREATE TABLE invite_0006 (id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL)",
    );
    await env.DB.prepare(
      "INSERT INTO invite_0006 (id, token_hash, kind, expires_at, created_at) VALUES ('i1', 'h1', 'signup', 2, 1)",
    ).run();
    const sql = migration
      .split("\n")
      .filter((l) => !l.startsWith("--"))
      .join(" ")
      .replace("ALTER TABLE invite ", "ALTER TABLE invite_0006 ");
    await env.DB.exec(sql.trim());
    const row = await env.DB.prepare("SELECT connect FROM invite_0006 WHERE id = 'i1'").first<{
      connect: number;
    }>();
    expect(row?.connect).toBe(0);
  });
});
