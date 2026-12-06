import { FRIEND_DEFAULTS, normalizeEmail } from "@jetward/core";
import { b64uDecode, b64uEncode } from "@jetward/push";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type { Context } from "hono";
import { z } from "zod";
import { type AppEnv, newApp } from "../app.ts";
import {
  clearSessionCookie,
  createSession,
  me,
  requireUser,
  setSessionCookie,
} from "../auth/session.ts";
import type { Db } from "../lib/db.ts";
import { logError } from "../lib/errors.ts";
import { allow, clientIp } from "../lib/ratelimit.ts";
import { newId, nowSec, randomToken } from "../lib/util.ts";
import { findInvite, type InviteKind, usable } from "./invites.ts";

const CHALLENGE_TTL = 300;

function rp(c: Context<AppEnv>) {
  const origin = c.env.APP_ORIGIN;
  return { origin, rpID: new URL(origin).hostname, rpName: "Jetward" };
}

async function limited(c: Context<AppEnv>, bucket: string, limit: number, windowSec: number) {
  return !(await allow(c.var.db, clientIp(c.req.raw), bucket, limit, windowSec, nowSec()));
}

const tooMany = (c: Context<AppEnv>) => c.json({ error: "rate_limited" }, 429);

async function takeChallenge(db: Db, id: string, purpose: "register" | "login", now: number) {
  return db.first<{ challenge: string; user_id: string | null; invite_id: string | null }>(
    "DELETE FROM auth_challenge WHERE id = ? AND purpose = ? AND expires_at > ? RETURNING challenge, user_id, invite_id",
    id,
    purpose,
    now,
  );
}

/** True if another live account already has this (normalised) address. */
async function emailTaken(db: Db, email: string, exceptUserId?: string) {
  const row = await db.first(
    "SELECT id FROM user WHERE lower(email) = ? AND deleted_at IS NULL AND id <> ?",
    email,
    exceptUserId ?? "",
  );
  return row != null;
}

/** The SQLite error for a collision on the unique email index. */
function isEmailCollision(err: unknown): boolean {
  const cause = (err as { cause?: unknown } | null)?.cause;
  return /user_email_unique/i.test(`${err instanceof Error ? err.message : err} ${cause ?? ""}`);
}

export const webauthn = newApp();

// ---- Registration: claiming an invite, or adding a passkey while signed in ----

const regOptionsBody = z.object({
  inviteToken: z.string().optional(),
  firstName: z.string().trim().min(1).max(40).optional(),
  email: z.string().max(400).optional(),
});

webauthn.post("/auth/register/options", async (c) => {
  if (await limited(c, "auth", 30, 600)) return tooMany(c);
  const parsed = regOptionsBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "bad_request" }, 400);
  const { inviteToken, firstName } = parsed.data;
  const db = c.var.db;
  const now = nowSec();

  let userId: string;
  let userName: string;
  let displayName: string;
  let inviteId: string | null = null;
  const signedIn = c.var.user;
  if (inviteToken) {
    const inv = await findInvite(db, inviteToken);
    if (!usable(inv, now)) return c.json({ error: "invite_invalid" }, 400);
    inviteId = inv.id;
    if (inv.kind === "reinvite" && inv.bind_user_id) {
      userId = inv.bind_user_id;
      displayName = inv.bind_name ?? "Jetward";
      userName = inv.bind_email ?? displayName;
    } else {
      if (!firstName) return c.json({ error: "first_name_required" }, 400);
      // A new account needs an email; it names the passkey in the Passwords app.
      const em = normalizeEmail(parsed.data.email);
      if (!em.ok) return c.json({ error: em.error }, 400);
      if (await emailTaken(db, em.email)) return c.json({ error: "email_taken" }, 409);
      userId = newId();
      displayName = firstName;
      userName = em.email;
    }
  } else if (signedIn) {
    userId = signedIn.id;
    displayName = signedIn.firstName;
    userName = signedIn.email ?? signedIn.firstName;
  } else {
    return c.json({ error: "signed_out" }, 401);
  }

  const existing = await db.all<{ id: string; transports: string | null }>(
    "SELECT id, transports FROM credential WHERE user_id = ?",
    userId,
  );
  const { rpID, rpName } = rp(c);
  const options = await generateRegistrationOptions({
    rpName,
    rpID,
    userName,
    userDisplayName: displayName,
    userID: new TextEncoder().encode(userId) as Uint8Array<ArrayBuffer>,
    attestationType: "none",
    authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
    excludeCredentials: existing.map((e) => ({
      id: e.id,
      ...(e.transports ? { transports: JSON.parse(e.transports) } : {}),
    })),
  });
  const challengeId = randomToken(16);
  await db.run(
    "INSERT INTO auth_challenge (id, challenge, purpose, user_id, invite_id, expires_at) VALUES (?, ?, 'register', ?, ?, ?)",
    challengeId,
    options.challenge,
    userId,
    inviteId,
    now + CHALLENGE_TTL,
  );
  return c.json({ challengeId, options });
});

const regVerifyBody = z.object({
  challengeId: z.string(),
  response: z.record(z.string(), z.unknown()),
  firstName: z.string().trim().min(1).max(40).optional(),
  email: z.string().max(400).optional(),
  label: z.string().trim().max(40).optional(),
});

webauthn.post("/auth/register/verify", async (c) => {
  if (await limited(c, "auth", 30, 600)) return tooMany(c);
  const parsed = regVerifyBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "bad_request" }, 400);
  const b = parsed.data;
  const db = c.var.db;
  const now = nowSec();
  const ch = await takeChallenge(db, b.challengeId, "register", now);
  if (!ch?.user_id) return c.json({ error: "challenge_expired" }, 400);
  // Without an invite, this only adds a passkey to the signed-in user's own account.
  if (!ch.invite_id && c.var.user?.id !== ch.user_id) return c.json({ error: "signed_out" }, 401);

  const { origin, rpID } = rp(c);
  let v: Awaited<ReturnType<typeof verifyRegistrationResponse>>;
  try {
    v = await verifyRegistrationResponse({
      response: b.response as never,
      expectedChallenge: ch.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: false,
    });
  } catch (err) {
    await logError(db, "webauthn.register", err);
    return c.json({ error: "not_verified" }, 400);
  }
  if (!v.verified) return c.json({ error: "not_verified" }, 400);

  // One batch (a D1 transaction): the invite is spent only if the account is made, and the
  // account only if this request spent the invite. The claim is conditional (unused, unexpired,
  // and for an owner invite: no owner yet); the credential's user_id comes from the claimed row,
  // so a claim that matched nothing leaves it NULL and the NOT NULL constraint rolls it all back.
  const stmts: D1PreparedStatement[] = [];
  const cred = v.registrationInfo.credential;
  const credArgs = [
    cred.id,
    b64uEncode(cred.publicKey),
    cred.counter,
    JSON.stringify(cred.transports ?? []),
    v.registrationInfo.credentialBackedUp ? 1 : 0,
    b.label ?? null,
    now,
  ] as const;
  let newEmail: string | null = null;
  /** The inviter's first name when this sign-up also connected the two as friends. */
  let connectedWith: string | null = null;
  if (ch.invite_id) {
    const pending = await db.first<{
      kind: InviteKind;
      connect: number;
      inviter: string | null;
    }>(
      `SELECT i.kind, i.connect, c.first_name AS inviter FROM invite i
       LEFT JOIN user c ON c.id = i.created_by AND c.deleted_at IS NULL WHERE i.id = ?`,
      ch.invite_id,
    );
    if (!pending) return c.json({ error: "invite_invalid" }, 400);
    const creates = pending.kind === "owner" || pending.kind === "signup";
    if (creates && !b.firstName) return c.json({ error: "first_name_required" }, 400);
    const em = creates ? normalizeEmail(b.email) : null;
    if (em && !em.ok) return c.json({ error: em.error }, 400);
    newEmail = em?.ok ? em.email : null;
    if (creates) {
      stmts.push(
        db.stmt(
          "INSERT INTO user (id, first_name, email, role, created_at) VALUES (?, ?, ?, ?, ?)",
          ch.user_id,
          b.firstName ?? "",
          newEmail,
          pending.kind === "owner" ? "owner" : "member",
          now,
        ),
      );
    }
    stmts.push(
      db.stmt(
        `UPDATE invite SET used_at = ?1, used_by = ?2 WHERE id = ?3 AND used_at IS NULL AND expires_at > ?1
           AND (kind <> 'owner' OR NOT EXISTS (SELECT 1 FROM user WHERE role = 'owner' AND id <> ?2))`,
        now,
        ch.user_id,
        ch.invite_id,
      ),
      db.stmt(
        `INSERT INTO credential (id, user_id, public_key, counter, transports, backed_up, label, created_at)
         VALUES (?1, (SELECT used_by FROM invite WHERE id = ?8 AND used_by = ?9 AND used_at = ?7 AND changes() = 1),
           ?2, ?3, ?4, ?5, ?6, ?7)`,
        ...credArgs,
        ch.invite_id,
        ch.user_id,
      ),
    );
    // "Connect us as friends": a friend row each way at the defaults, in this same batch,
    // so they exist only if the account does. The credential insert above must stay the first
    // statement after the claim (it reads changes()).
    if (pending.kind === "signup" && pending.connect === 1 && pending.inviter != null) {
      const row = (self: boolean) =>
        db.stmt(
          `INSERT OR IGNORE INTO friend (user_id, friend_user_id, can_see, alert_level, created_at)
           SELECT ${self ? "?1, i.created_by" : "i.created_by, ?1"}, ?2, ?3, ?4
           FROM invite i JOIN user c ON c.id = i.created_by AND c.deleted_at IS NULL WHERE i.id = ?5`,
          ch.user_id,
          FRIEND_DEFAULTS.canSee ? 1 : 0,
          FRIEND_DEFAULTS.alertLevel,
          now,
          ch.invite_id,
        );
      stmts.push(row(true), row(false));
      connectedWith = pending.inviter;
    }
  } else {
    stmts.push(
      db.stmt(
        `INSERT INTO credential (id, user_id, public_key, counter, transports, backed_up, label, created_at)
         VALUES (?1, ?8, ?2, ?3, ?4, ?5, ?6, ?7)`,
        ...credArgs,
        ch.user_id,
      ),
    );
  }
  const session = await createSession(db, ch.user_id, now);
  stmts.push(...session.stmts);
  try {
    await db.batch(stmts);
  } catch (err) {
    // Rolled back. If the invite can't be claimed (used, expired, owner exists) that's the reason.
    if (ch.invite_id) {
      const inv = await db.first<{ used_at: number | null; expires_at: number; kind: InviteKind }>(
        "SELECT used_at, expires_at, kind FROM invite WHERE id = ?",
        ch.invite_id,
      );
      const ownerTaken =
        inv?.kind === "owner" && (await db.first("SELECT id FROM user WHERE role = 'owner'"));
      if (!inv || inv.used_at != null || inv.expires_at <= now || ownerTaken) {
        return c.json({ error: "invite_invalid" }, 400);
      }
      // Someone took this address between options and verify (the unique index caught it).
      if (newEmail && (isEmailCollision(err) || (await emailTaken(db, newEmail)))) {
        return c.json({ error: "email_taken" }, 409);
      }
    }
    throw err;
  }
  setSessionCookie(c, session.token);
  return c.json({ ok: true, ...(connectedWith ? { connectedWith } : {}) });
});

// ---- Sign-in ----

webauthn.post("/auth/login/options", async (c) => {
  if (await limited(c, "auth", 30, 600)) return tooMany(c);
  const { rpID } = rp(c);
  const options = await generateAuthenticationOptions({ rpID, userVerification: "preferred" });
  const challengeId = randomToken(16);
  await c.var.db.run(
    "INSERT INTO auth_challenge (id, challenge, purpose, expires_at) VALUES (?, ?, 'login', ?)",
    challengeId,
    options.challenge,
    nowSec() + CHALLENGE_TTL,
  );
  return c.json({ challengeId, options });
});

const loginBody = z.object({
  challengeId: z.string(),
  response: z.object({ id: z.string() }).passthrough(),
});

webauthn.post("/auth/login/verify", async (c) => {
  if (await limited(c, "auth", 30, 600)) return tooMany(c);
  const parsed = loginBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "bad_request" }, 400);
  const db = c.var.db;
  const now = nowSec();
  const ch = await takeChallenge(db, parsed.data.challengeId, "login", now);
  if (!ch) return c.json({ error: "challenge_expired" }, 400);
  const cred = await db.first<{
    id: string;
    user_id: string;
    public_key: string;
    counter: number;
    transports: string | null;
  }>(
    `SELECT c.id, c.user_id, c.public_key, c.counter, c.transports FROM credential c
     JOIN user u ON u.id = c.user_id WHERE c.id = ? AND u.deleted_at IS NULL`,
    parsed.data.response.id,
  );
  if (!cred) return c.json({ error: "unknown_passkey" }, 400);
  const { origin, rpID } = rp(c);
  try {
    const v = await verifyAuthenticationResponse({
      response: parsed.data.response as never,
      expectedChallenge: ch.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      credential: {
        id: cred.id,
        publicKey: b64uDecode(cred.public_key),
        counter: cred.counter,
        ...(cred.transports ? { transports: JSON.parse(cred.transports) } : {}),
      },
      requireUserVerification: false,
    });
    if (!v.verified) return c.json({ error: "not_verified" }, 400);
    const session = await createSession(db, cred.user_id, now);
    await db.batch([
      db.stmt(
        "UPDATE credential SET counter = ?, last_used_at = ? WHERE id = ?",
        v.authenticationInfo.newCounter,
        now,
        cred.id,
      ),
      ...session.stmts,
    ]);
    setSessionCookie(c, session.token);
    return c.json({ ok: true });
  } catch (err) {
    await logError(db, "webauthn.login", err);
    return c.json({ error: "not_verified" }, 400);
  }
});

webauthn.post("/auth/logout", requireUser, async (c) => {
  await c.var.db.run("DELETE FROM session WHERE id = ?", me(c).sessionId);
  clearSessionCookie(c);
  return c.json({ ok: true });
});
