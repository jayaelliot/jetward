import { FRIEND_DEFAULTS } from "@jetward/core";
import type { Context } from "hono";
import { z } from "zod";
import { type AppEnv, newApp } from "../app.ts";
import { me, requireOwner, requireUser } from "../auth/session.ts";
import type { Db } from "../lib/db.ts";
import { allow, clientIp } from "../lib/ratelimit.ts";
import { DAY, newId, nowSec, randomToken, sha256 } from "../lib/util.ts";

export const INVITE_TTL = 7 * DAY;

export type InviteKind = "owner" | "signup" | "reinvite" | "friend";
export interface InviteRow {
  id: string;
  kind: InviteKind;
  bind_user_id: string | null;
  label: string | null;
  expires_at: number;
  used_at: number | null;
  bind_name: string | null;
  bind_email: string | null;
  created_by: string | null;
  /** Sign-up invite: connect the new account and the inviter as friends. */
  connect: number;
  created_at: number;
  /** The inviter's first name (never the email) while the account exists. */
  creator_name: string | null;
}

export async function findInvite(db: Db, token: string): Promise<InviteRow | null> {
  return db.first<InviteRow>(
    `SELECT i.id, i.kind, i.bind_user_id, i.label, i.expires_at, i.used_at, i.created_by, i.connect, i.created_at,
       u.first_name AS bind_name, u.email AS bind_email,
       (SELECT c.first_name FROM user c WHERE c.id = i.created_by AND c.deleted_at IS NULL) AS creator_name
     FROM invite i LEFT JOIN user u ON u.id = i.bind_user_id WHERE i.token_hash = ?`,
    await sha256(token),
  );
}

/** An unspent sign-up or re-invite (a friend invite is claimed by an existing account instead). */
export const usable = (i: InviteRow | null, now: number): i is InviteRow =>
  !!i && i.used_at == null && i.expires_at > now && i.kind !== "friend";

/** An unspent, unexpired friend invite whose inviter still has an account. */
export const friendUsable = (i: InviteRow | null, now: number): i is InviteRow =>
  !!i &&
  i.kind === "friend" &&
  i.used_at == null &&
  i.expires_at > now &&
  i.created_by != null &&
  i.creator_name != null;

/** True when the two accounts are already friends (a row either way). */
export async function connected(db: Db, a: string, b: string): Promise<boolean> {
  const row = await db.first(
    "SELECT 1 FROM friend WHERE (user_id = ?1 AND friend_user_id = ?2) OR (user_id = ?2 AND friend_user_id = ?1)",
    a,
    b,
  );
  return row != null;
}

const limited = async (c: Context<AppEnv>, bucket: string, limit: number, windowSec: number) =>
  !(await allow(c.var.db, clientIp(c.req.raw), bucket, limit, windowSec, nowSec()));
const tooMany = (c: Context<AppEnv>) => c.json({ error: "rate_limited" }, 429);

/** Creates an invite; returns the one-time link. The token itself is never stored. */
export async function createInvite(
  db: Db,
  origin: string,
  opts: {
    kind: InviteKind;
    createdBy: string | null;
    bindUserId?: string | null;
    label?: string | null;
    /** Sign-up invites: connect the new account and the inviter as friends. */
    connect?: boolean;
    /** A token that can be derived again (friend invites, friends/invites.ts); else random. */
    token?: (id: string) => Promise<string>;
  },
  now = nowSec(),
) {
  const id = newId();
  const token = opts.token ? await opts.token(id) : randomToken(16);
  await db.run(
    `INSERT INTO invite (id, token_hash, kind, created_by, bind_user_id, label, connect, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    await sha256(token),
    opts.kind,
    opts.createdBy,
    opts.bindUserId ?? null,
    opts.label ?? null,
    opts.connect ? 1 : 0,
    now + INVITE_TTL,
    now,
  );
  return { id, url: `${origin}/invite/${token}`, expiresAt: now + INVITE_TTL };
}

export const invites = newApp();

// ---- Invites ----

invites.get("/invite/:token", async (c) => {
  if (await limited(c, "invite", 30, 3600)) return tooMany(c);
  const inv = await findInvite(c.var.db, c.req.param("token"));
  const now = nowSec();
  if (inv?.kind === "friend") return friendPreview(c, inv, now);
  if (!usable(inv, now)) return c.json({ valid: false });
  return c.json({
    valid: true,
    kind: inv.kind,
    // A re-invite names the account it restores, so the user knows it's theirs.
    ...(inv.kind === "reinvite" ? { firstName: inv.bind_name } : {}),
  });
});

/**
 * What the accept screen needs. The inviter's first name, never the email, and one
 * state: "ready", "own" (you made it), or "connected" (you two already are, even once the link is
 * spent). A spent or expired link for anyone else is just `valid: false`.
 */
async function friendPreview(c: Context<AppEnv>, inv: InviteRow, now: number) {
  const viewer = c.var.user;
  // The kind alone says nothing private; it lets the screen skip "you're already signed in".
  const invalid = { valid: false, kind: "friend" } as const;
  if (!inv.created_by || inv.creator_name == null) return c.json(invalid);
  const base = { valid: true, kind: "friend", firstName: inv.creator_name } as const;
  if (
    viewer &&
    viewer.id !== inv.created_by &&
    (await connected(c.var.db, viewer.id, inv.created_by))
  ) {
    return c.json({ ...base, state: "connected" });
  }
  if (!friendUsable(inv, now)) return c.json(invalid);
  return c.json({ ...base, state: viewer?.id === inv.created_by ? "own" : "ready" });
}

/**
 * Claims a friend invite as the signed-in account: both `friend` rows at the defaults and the
 * invite spent, in one batch. Already connected is not an error and spends nothing.
 */
invites.post("/invite/:token/connect", requireUser, async (c) => {
  if (await limited(c, "invite", 30, 3600)) return tooMany(c);
  const db = c.var.db;
  const user = me(c);
  const now = nowSec();
  const inv = await findInvite(db, c.req.param("token"));
  if (inv?.kind !== "friend" || !inv.created_by || inv.creator_name == null) {
    return c.json({ error: "invite_invalid" }, 400);
  }
  if (inv.created_by === user.id) return c.json({ error: "own_invite" }, 400);
  const inviter = inv.created_by;
  const firstName = inv.creator_name;
  if (await connected(db, user.id, inviter)) {
    return c.json({ ok: true, already: true, firstName });
  }
  if (!friendUsable(inv, now)) return c.json({ error: "invite_invalid" }, 400);
  // The friend rows only go in if this request spent the invite (a second tap, or two people
  // racing for one link: only one claim matches).
  const row = (a: string, b: string) =>
    db.stmt(
      `INSERT OR IGNORE INTO friend (user_id, friend_user_id, can_see, alert_level, created_at)
       SELECT ?1, ?2, ?3, ?4, ?5
       WHERE EXISTS (SELECT 1 FROM invite WHERE id = ?6 AND used_by = ?7 AND used_at = ?5)`,
      a,
      b,
      FRIEND_DEFAULTS.canSee ? 1 : 0,
      FRIEND_DEFAULTS.alertLevel,
      now,
      inv.id,
      user.id,
    );
  await db.batch([
    db.stmt(
      "UPDATE invite SET used_at = ?1, used_by = ?2 WHERE id = ?3 AND used_at IS NULL AND expires_at > ?1",
      now,
      user.id,
      inv.id,
    ),
    row(user.id, inviter),
    row(inviter, user.id),
  ]);
  if (!(await connected(db, user.id, inviter))) return c.json({ error: "invite_invalid" }, 400);
  return c.json({ ok: true, already: false, firstName });
});

const inviteBody = z.object({
  kind: z.enum(["signup", "reinvite"]),
  /** Sign-up only. Missing = no (an older client); the Admin form sends true by default. */
  connect: z.boolean().optional(),
  bindUserId: z.string().optional(),
  label: z.string().max(80).optional(),
});

invites.post("/admin/invites", requireOwner, async (c) => {
  const parsed = inviteBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "bad_request" }, 400);
  const b = parsed.data;
  if (b.kind === "reinvite") {
    const u = b.bindUserId
      ? await c.var.db.first(
          "SELECT id FROM user WHERE id = ? AND deleted_at IS NULL",
          b.bindUserId,
        )
      : null;
    if (!u) return c.json({ error: "unknown_user" }, 400);
  }
  const inv = await createInvite(c.var.db, c.env.APP_ORIGIN, {
    kind: b.kind,
    createdBy: me(c).id,
    bindUserId: b.kind === "reinvite" ? (b.bindUserId ?? null) : null,
    label: b.label ?? null,
    connect: b.kind === "signup" && b.connect === true,
  });
  return c.json(inv);
});

// Friend invites belong to their makers (Settings › Friends), not to this list.
invites.get("/admin/invites", requireOwner, async (c) => {
  const rows = await c.var.db.all(
    `SELECT i.id, i.kind, i.label, i.connect, i.expires_at AS expiresAt, i.used_at AS usedAt,
       u.first_name AS usedBy, b.first_name AS bindName
     FROM invite i LEFT JOIN user u ON u.id = i.used_by LEFT JOIN user b ON b.id = i.bind_user_id
     WHERE i.kind <> 'friend'
     ORDER BY i.created_at DESC LIMIT 50`,
  );
  return c.json({ invites: rows });
});

invites.delete("/admin/invites/:id", requireOwner, async (c) => {
  await c.var.db.run(
    "UPDATE invite SET expires_at = ? WHERE id = ? AND used_at IS NULL AND kind <> 'friend'",
    nowSec(),
    c.req.param("id"),
  );
  return c.json({ ok: true });
});
