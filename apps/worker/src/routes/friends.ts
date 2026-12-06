import { FRIEND_DEFAULTS } from "@jetward/core";
import { z } from "zod";
import { newApp } from "../app.ts";
import { me, requireUser } from "../auth/session.ts";
import type { Db } from "../lib/db.ts";
import { nowSec } from "../lib/util.ts";
import { RESTORE_WINDOW, tokenFor } from "../share/links.ts";
import { createInvite, INVITE_TTL } from "./invites.ts";

/**
 * Friends. `friend` is directional: the row `(user_id = A, friend_user_id
 * = B)` lets B see A's flights (`can_see`, set by A, the traveller) at `alert_level` (set by B, who
 * receives the alerts). Each side only ever touches its own direction. Connecting makes both rows
 * (routes/invites.ts `connect`, routes/webauthn.ts for a sign-up invite); removing deletes both.
 * Responses name people by first name only, never an email.
 */
export const friends = newApp();
friends.use("/friend-invites", requireUser);
friends.use("/friend-invites/*", requireUser);
friends.use("/friends", requireUser);
friends.use("/friends/*", requireUser);

/** 503 body when SHARE_LINK_SECRET isn't set (friend invite tokens are derived with it). */
const OFF = { error: "friend_invites_unavailable" } as const;

// ---- Friend invites ----

/**
 * The token is base64url(HMAC-SHA256(SHARE_LINK_SECRET, "friend-invite:" + invite id)), the same
 * scheme as share links (share/links.ts) with its own prefix: the maker can open the sheet again
 * and get the same URL, yet only the hash is stored. No new secret.
 */
const friendToken = (secret: string) => (id: string) => tokenFor(secret, `friend-invite:${id}`);

interface FriendInviteRow {
  id: string;
  created_at: number;
  expires_at: number;
  used_at: number | null;
}

const urlOf = async (origin: string, secret: string, id: string) =>
  `${origin}/invite/${await friendToken(secret)(id)}`;

const openInvite = (db: Db, userId: string, now: number) =>
  db.first<FriendInviteRow>(
    `SELECT id, created_at, expires_at, used_at FROM invite
     WHERE kind = 'friend' AND created_by = ? AND used_at IS NULL AND expires_at > ?
     ORDER BY created_at DESC LIMIT 1`,
    userId,
    now,
  );

/** Opening the sheet: the open invite, or a new one (7 days, single use). */
friends.post("/friend-invites", async (c) => {
  const secret = c.env.SHARE_LINK_SECRET;
  if (!secret) return c.json(OFF, 503);
  const db = c.var.db;
  const user = me(c);
  const now = nowSec();
  const open = await openInvite(db, user.id, now);
  if (open) {
    return c.json({
      id: open.id,
      url: await urlOf(c.env.APP_ORIGIN, secret, open.id),
      expiresAt: open.expires_at,
    });
  }
  const made = await createInvite(
    db,
    c.env.APP_ORIGIN,
    { kind: "friend", createdBy: user.id, token: friendToken(secret) },
    now,
  );
  return c.json(made);
});

/** Your open invites (not used, not expired), for the Friends screen. */
friends.get("/friend-invites", async (c) => {
  const secret = c.env.SHARE_LINK_SECRET;
  if (!secret) return c.json({ invites: [] });
  const rows = await c.var.db.all<FriendInviteRow>(
    `SELECT id, created_at, expires_at, used_at FROM invite
     WHERE kind = 'friend' AND created_by = ? AND used_at IS NULL AND expires_at > ?
     ORDER BY created_at DESC LIMIT 20`,
    me(c).id,
    nowSec(),
  );
  const invites = [];
  for (const r of rows) {
    invites.push({
      id: r.id,
      url: await urlOf(c.env.APP_ORIGIN, secret, r.id),
      expiresAt: r.expires_at,
    });
  }
  return c.json({ invites });
});

const ownInvite = (db: Db, userId: string, id: string) =>
  db.first<FriendInviteRow>(
    "SELECT id, created_at, expires_at, used_at FROM invite WHERE id = ? AND kind = 'friend' AND created_by = ?",
    id,
    userId,
  );

/** Cancel: the link stops working at once. Undo can bring it back (below). */
friends.delete("/friend-invites/:id", async (c) => {
  const db = c.var.db;
  const own = await ownInvite(db, me(c).id, c.req.param("id"));
  if (!own) return c.json({ error: "not_found" }, 404);
  const now = nowSec();
  await db.run(
    "UPDATE invite SET expires_at = ? WHERE id = ? AND used_at IS NULL AND expires_at > ?",
    now,
    own.id,
    now,
  );
  return c.json({ ok: true });
});

/**
 * Undo for Cancel: within 10 minutes (as for share links), only while the invite was cancelled
 * (not left to run out or spent) and no newer open invite has taken its place. A cancelled invite
 * has `expires_at` set to the moment of cancelling, before its natural `created_at + 7 days`.
 */
friends.post("/friend-invites/:id/restore", async (c) => {
  const secret = c.env.SHARE_LINK_SECRET;
  if (!secret) return c.json(OFF, 503);
  const db = c.var.db;
  const user = me(c);
  const now = nowSec();
  const inv = await ownInvite(db, user.id, c.req.param("id"));
  if (!inv) return c.json({ error: "not_found" }, 404);
  const url = await urlOf(c.env.APP_ORIGIN, secret, inv.id);
  if (inv.used_at != null) return c.json({ error: "used" }, 409);
  if (inv.expires_at > now) return c.json({ id: inv.id, url, expiresAt: inv.expires_at });
  const natural = inv.created_at + INVITE_TTL;
  if (inv.expires_at >= natural || now - inv.expires_at > RESTORE_WINDOW || natural <= now) {
    return c.json({ error: "too_late" }, 409);
  }
  if (await openInvite(db, user.id, now)) return c.json({ error: "replaced" }, 409);
  await db.run(
    "UPDATE invite SET expires_at = ? WHERE id = ? AND used_at IS NULL",
    natural,
    inv.id,
  );
  return c.json({ id: inv.id, url, expiresAt: natural });
});

// ---- Friends ----

interface FriendRow {
  id: string;
  name: string;
  since: number;
  they_see_me: number | null;
  my_level: string | null;
  i_see_them: number | null;
}

/** Everyone with a `friend` row to or from `userId` who still has an account. */
const FRIEND_SQL = `
  SELECT u.id, u.first_name AS name,
    (SELECT MIN(f.created_at) FROM friend f
       WHERE (f.user_id = ?1 AND f.friend_user_id = u.id) OR (f.user_id = u.id AND f.friend_user_id = ?1)) AS since,
    (SELECT f.can_see FROM friend f WHERE f.user_id = ?1 AND f.friend_user_id = u.id) AS they_see_me,
    (SELECT f.alert_level FROM friend f WHERE f.user_id = u.id AND f.friend_user_id = ?1) AS my_level,
    (SELECT f.can_see FROM friend f WHERE f.user_id = u.id AND f.friend_user_id = ?1) AS i_see_them
  FROM user u
  WHERE u.deleted_at IS NULL AND u.id <> ?1 AND EXISTS (
    SELECT 1 FROM friend f
    WHERE (f.user_id = ?1 AND f.friend_user_id = u.id) OR (f.user_id = u.id AND f.friend_user_id = ?1))`;

/**
 * One friend as the API shows them. `theyCanSeeMe` is my row (they see my flights), `alertLevel`
 * and `canSee` are their row (I see their flights, at my alert level). A missing half reads as
 * the defaults.
 */
function present(r: FriendRow) {
  return {
    id: r.id,
    name: r.name,
    sinceMs: r.since * 1000,
    theyCanSeeMe: (r.they_see_me ?? (FRIEND_DEFAULTS.canSee ? 1 : 0)) === 1,
    alertLevel: r.my_level ?? FRIEND_DEFAULTS.alertLevel,
    canSee: (r.i_see_them ?? (FRIEND_DEFAULTS.canSee ? 1 : 0)) === 1,
  };
}

async function oneFriend(db: Db, userId: string, otherId: string) {
  const row = await db.first<FriendRow>(`${FRIEND_SQL} AND u.id = ?2`, userId, otherId);
  return row ? present(row) : null;
}

friends.get("/friends", async (c) => {
  const rows = await c.var.db.all<FriendRow>(
    `${FRIEND_SQL} ORDER BY u.first_name COLLATE NOCASE, u.id`,
    me(c).id,
  );
  return c.json({ friends: rows.map(present) });
});

const patchBody = z
  .object({
    canSeeMe: z.boolean().optional(),
    alertLevel: z.enum(["none", "landed", "basics", "everything"]).optional(),
  })
  .refine((b) => b.canSeeMe !== undefined || b.alertLevel !== undefined);

/**
 * Each side changes only its own direction: the traveller whether the friend can see their
 * flights, the receiver the alert level for the friend's flights. The friend is named by user id,
 * and only people with a row to or from you can be found, so someone else's friend id is a 404.
 */
friends.patch("/friends/:id", async (c) => {
  const parsed = patchBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "bad_request" }, 400);
  const db = c.var.db;
  const user = me(c);
  const other = c.req.param("id");
  if (!(await oneFriend(db, user.id, other))) return c.json({ error: "not_found" }, 404);
  const b = parsed.data;
  const stmts = [];
  if (b.canSeeMe !== undefined) {
    stmts.push(
      db.stmt(
        "UPDATE friend SET can_see = ? WHERE user_id = ? AND friend_user_id = ?",
        b.canSeeMe ? 1 : 0,
        user.id,
        other,
      ),
    );
  }
  if (b.alertLevel !== undefined) {
    stmts.push(
      db.stmt(
        "UPDATE friend SET alert_level = ? WHERE user_id = ? AND friend_user_id = ?",
        b.alertLevel,
        other,
        user.id,
      ),
    );
  }
  await db.batch(stmts);
  return c.json(await oneFriend(db, user.id, other));
});

/** Remove: both rows go, and the other person isn't told. */
friends.delete("/friends/:id", async (c) => {
  const db = c.var.db;
  const user = me(c);
  const other = c.req.param("id");
  if (!(await oneFriend(db, user.id, other))) return c.json({ error: "not_found" }, 404);
  await db.batch([
    db.stmt(
      `DELETE FROM friend WHERE (user_id = ?1 AND friend_user_id = ?2) OR (user_id = ?2 AND friend_user_id = ?1)`,
      user.id,
      other,
    ),
    // The per-flight alert levels either of you set for the other's flights go too.
    db.stmt(
      `DELETE FROM friend_flight_alert
       WHERE (user_id = ?1 AND friend_user_id = ?2) OR (user_id = ?2 AND friend_user_id = ?1)`,
      user.id,
      other,
    ),
  ]);
  return c.json({ ok: true });
});
