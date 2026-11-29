import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import type { AppEnv, SessionUser } from "../app.ts";
import type { Db } from "../lib/db.ts";
import { DAY, nowSec, randomToken, sha256 } from "../lib/util.ts";

export const SESSION_COOKIE = "lf_session";
/** 90 days, sliding. */
export const SESSION_TTL = 90 * DAY;
/** Refresh the sliding expiry at most once a day, to keep D1 writes low. */
const TOUCH_EVERY = DAY;

export async function createSession(db: Db, userId: string, now = nowSec()) {
  const token = randomToken(32);
  const stmts = [
    db.stmt(
      "INSERT INTO session (id, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)",
      await sha256(token),
      userId,
      now,
      now + SESSION_TTL,
      now,
    ),
    // A sign-in counts as being seen (admin "Last seen"); otherwise it waits for the daily touch.
    db.stmt("UPDATE user SET last_seen_at = ? WHERE id = ?", now, userId),
  ];
  return { token, stmts };
}

export function setSessionCookie(c: Context<AppEnv>, token: string) {
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: c.env.ENVIRONMENT !== "local",
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_TTL,
  });
}

export function clearSessionCookie(c: Context<AppEnv>) {
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

/** Loads the session user (or null) into c.var.user. */
export const sessionMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  c.set("user", null);
  const token = getCookie(c, SESSION_COOKIE);
  if (token) {
    const db = c.var.db;
    const now = nowSec();
    const id = await sha256(token);
    const row = await db.first<{
      user_id: string;
      first_name: string;
      email: string | null;
      role: "owner" | "member";
      last_seen_at: number;
    }>(
      `SELECT s.user_id, u.first_name, u.email, u.role, s.last_seen_at FROM session s
       JOIN user u ON u.id = s.user_id
       WHERE s.id = ? AND s.expires_at > ? AND u.deleted_at IS NULL`,
      id,
      now,
    );
    if (row) {
      const user: SessionUser = {
        id: row.user_id,
        firstName: row.first_name,
        email: row.email,
        role: row.role,
        sessionId: id,
      };
      c.set("user", user);
      if (now - row.last_seen_at >= TOUCH_EVERY) {
        await db.batch([
          db.stmt(
            "UPDATE session SET last_seen_at = ?, expires_at = ? WHERE id = ?",
            now,
            now + SESSION_TTL,
            id,
          ),
          db.stmt("UPDATE user SET last_seen_at = ? WHERE id = ?", now, row.user_id),
        ]);
        setSessionCookie(c, token);
      }
    }
  }
  await next();
});

export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.var.user) return c.json({ error: "signed_out" }, 401);
  await next();
});

export const requireOwner = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.var.user) return c.json({ error: "signed_out" }, 401);
  if (c.var.user.role !== "owner") return c.json({ error: "forbidden" }, 403);
  await next();
});

/** The signed-in user. Only call behind requireUser/requireOwner. */
export function me(c: Context<AppEnv>): SessionUser {
  const u = c.var.user;
  if (!u) throw new Error("no user");
  return u;
}

/**
 * CSRF guard for state-changing API calls: JSON body and our own Origin (SameSite=Lax cookies
 * already block cross-site POSTs; this is the second lock).
 */
export const sameOrigin = createMiddleware<AppEnv>(async (c, next) => {
  const m = c.req.method;
  if (m !== "GET" && m !== "HEAD" && m !== "OPTIONS") {
    const origin = c.req.header("Origin");
    if (origin && origin !== c.env.APP_ORIGIN) return c.json({ error: "bad_origin" }, 403);
  }
  await next();
});
