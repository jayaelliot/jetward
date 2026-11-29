import { MAX_PASSPORTS, normalizeEmail, readSettings } from "@jetward/core";
import type { Context } from "hono";
import { z } from "zod";
import { pushToUser } from "../alerts/dispatch.ts";
import { type AppEnv, newApp } from "../app.ts";
import { clearSessionCookie, me, requireUser } from "../auth/session.ts";
import { isPassportCountry } from "../lib/country-codes.ts";
import type { Db } from "../lib/db.ts";
import { allow, clientIp } from "../lib/ratelimit.ts";
import { newId, nowSec, parseJson } from "../lib/util.ts";

/** Devices, settings, passports and account deletion. */
export const meRoutes = newApp();
meRoutes.use("/me/*", requireUser);
meRoutes.use("/devices", requireUser);
meRoutes.use("/devices/*", requireUser);

/** Public settings the app reads on start. Satellite imagery is off unless the config says "on". */
export const satelliteImageryOn = (env: { SATELLITE_IMAGERY?: string }) =>
  env.SATELLITE_IMAGERY?.trim().toLowerCase() === "on";

meRoutes.get("/config", (c) =>
  c.json({ vapidPublicKey: c.env.VAPID_PUBLIC_KEY, satelliteImagery: satelliteImageryOn(c.env) }),
);

const subBody = z.object({
  endpoint: z.string().url().max(1000),
  keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
  label: z.string().max(40).optional(),
});

/**
 * Register or renew this device's push subscription. Called on every app open: the
 * endpoint is the identity, so a renewed subscription replaces the old row's keys, clears its
 * failure flags, and moves it to whoever is signed in now.
 */
meRoutes.post("/devices", async (c) => {
  const p = subBody.safeParse(await c.req.json().catch(() => null));
  if (!p.success || !p.data.endpoint.startsWith("https://"))
    return c.json({ error: "bad_request" }, 400);
  const db = c.var.db;
  const user = me(c);
  const now = nowSec();
  const ua = (c.req.header("User-Agent") ?? "").slice(0, 200);
  const row = await db.first<{ id: string }>(
    `INSERT INTO device (id, user_id, label, endpoint, p256dh, auth, last_seen_at, created_at, user_agent)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh,
       auth = excluded.auth, last_seen_at = excluded.last_seen_at, user_agent = excluded.user_agent,
       last_410_at = NULL, fail_count = 0, last_error = NULL,
       label = COALESCE(excluded.label, device.label)
     RETURNING id`,
    newId(),
    user.id,
    p.data.label ?? null,
    p.data.endpoint,
    p.data.keys.p256dh,
    p.data.keys.auth,
    now,
    now,
    ua,
  );
  return c.json({ id: row?.id });
});

meRoutes.get("/devices", async (c) => {
  const rows = await c.var.db.all(
    `SELECT id, label, muted, user_agent AS userAgent, last_seen_at AS lastSeenAt, last_ok_at AS lastOkAt,
       last_410_at AS last410At, fail_count AS failCount, created_at AS createdAt
     FROM device WHERE user_id = ? ORDER BY created_at`,
    me(c).id,
  );
  return c.json({ devices: rows });
});

const devPatch = z.object({ label: z.string().max(40).optional(), muted: z.boolean().optional() });

meRoutes.patch("/devices/:id", async (c) => {
  const p = devPatch.safeParse(await c.req.json().catch(() => null));
  if (!p.success) return c.json({ error: "bad_request" }, 400);
  await c.var.db.run(
    "UPDATE device SET label = COALESCE(?, label), muted = COALESCE(?, muted) WHERE id = ? AND user_id = ?",
    p.data.label ?? null,
    p.data.muted === undefined ? null : p.data.muted ? 1 : 0,
    c.req.param("id"),
    me(c).id,
  );
  return c.json({ ok: true });
});

meRoutes.delete("/devices/:id", async (c) => {
  await c.var.db.run(
    "DELETE FROM device WHERE id = ? AND user_id = ?",
    c.req.param("id"),
    me(c).id,
  );
  return c.json({ ok: true });
});

/** Sends a test push to all of the user's devices (Settings → Devices). */
meRoutes.post("/devices/test", async (c) => {
  const status = await pushToUser(
    c.env,
    c.var.db,
    me(c).id,
    {
      title: "Jetward",
      body: "Test alert: notifications work on this device.",
      url: `${c.env.APP_ORIGIN}/settings/notifications`,
      tag: "test",
      ttl: 600,
      urgent: false,
    },
    nowSec(),
  );
  return c.json({ status });
});

/** My passports, first one first. Private: only ever read for the signed-in user. */
export async function readPassports(db: Db, userId: string): Promise<string[]> {
  const rows = await db.all<{ country: string }>(
    "SELECT country FROM user_passport WHERE user_id = ? ORDER BY position",
    userId,
  );
  return rows.map((r) => r.country);
}

meRoutes.get("/me/passports", async (c) =>
  c.json({ countries: await readPassports(c.var.db, me(c).id) }),
);

const passportsBody = z.object({ countries: z.array(z.string().max(8)).max(30) });

/**
 * Replace my whole set of passports: 0..3 ISO alpha-2 codes, the order is kept.
 * Codes are uppercased and de-duplicated (first occurrence wins) BEFORE the count, so
 * ["us","US"] is one passport. An empty list removes all. One batch = atomic. The schema backs
 * the limit up (migration 0005: position 0..2, unique per user).
 */
meRoutes.put("/me/passports", async (c) => {
  const p = passportsBody.safeParse(await c.req.json().catch(() => null));
  if (!p.success) return c.json({ error: "bad_request" }, 400);
  const countries = [...new Set(p.data.countries.map((x) => x.trim().toUpperCase()))];
  if (!countries.every(isPassportCountry)) return c.json({ error: "bad_country" }, 400);
  if (countries.length > MAX_PASSPORTS) return c.json({ error: "too_many_passports" }, 400);
  const db = c.var.db;
  const user = me(c);
  const now = nowSec();
  await db.batch([
    db.stmt("DELETE FROM user_passport WHERE user_id = ?", user.id),
    ...countries.map((country, i) =>
      db.stmt(
        "INSERT INTO user_passport (user_id, country, position, created_at) VALUES (?, ?, ?, ?)",
        user.id,
        country,
        i,
        now,
      ),
    ),
  ]);
  return c.json({ countries });
});

meRoutes.patch("/me/settings", async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body !== "object") return c.json({ error: "bad_request" }, 400);
  const db = c.var.db;
  const user = me(c);
  const row = await db.first<{ settings_json: string }>(
    "SELECT settings_json FROM user WHERE id = ?",
    user.id,
  );
  const merged = readSettings({ ...parseJson(row?.settings_json, {}), ...(body as object) });
  const homeTz = (body as { homeTz?: unknown }).homeTz;
  await db.run(
    "UPDATE user SET settings_json = ?, home_tz = COALESCE(?, home_tz) WHERE id = ?",
    JSON.stringify(merged),
    typeof homeTz === "string" && homeTz.length < 64 ? homeTz : null,
    user.id,
  );
  return c.json({ settings: merged });
});

/**
 * Delete my account: hard-deletes the user's rows (cascades: credentials, sessions,
 * devices, links, alert log, share links, friends, imports) and their manual flights. Shared
 * flight rows stay for the purge job (7 days after the last follower leaves).
 */
meRoutes.delete("/me", async (c) => {
  const db = c.var.db;
  const user = me(c);
  if (user.role === "owner") {
    const others = await db.first<{ n: number }>(
      "SELECT COUNT(*) AS n FROM user WHERE id <> ?",
      user.id,
    );
    if ((others?.n ?? 0) > 0) return c.json({ error: "owner_has_members" }, 409);
  }
  await db.batch([
    db.stmt("DELETE FROM flight WHERE manual_owner_id = ?", user.id),
    db.stmt("DELETE FROM user WHERE id = ?", user.id),
  ]);
  clearSessionCookie(c);
  return c.json({ ok: true });
});

const emailBody = z.object({ email: z.unknown().optional() });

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

const limited = async (c: Context<AppEnv>, bucket: string, limit: number, windowSec: number) =>
  !(await allow(c.var.db, clientIp(c.req.raw), bucket, limit, windowSec, nowSec()));
const tooMany = (c: Context<AppEnv>) => c.json({ error: "rate_limited" }, 429);

// ---- Me, passkeys ----

meRoutes.get("/me", requireUser, async (c) => {
  const u = me(c);
  const db = c.var.db;
  const [row, creds, passports] = await Promise.all([
    db.first<{ settings_json: string; home_tz: string | null; email: string | null }>(
      "SELECT settings_json, home_tz, email FROM user WHERE id = ?",
      u.id,
    ),
    db.all<{
      id: string;
      label: string | null;
      created_at: number;
      last_used_at: number | null;
      backed_up: number;
    }>(
      "SELECT id, label, created_at, last_used_at, backed_up FROM credential WHERE user_id = ? ORDER BY created_at",
      u.id,
    ),
    readPassports(db, u.id),
  ]);
  return c.json({
    id: u.id,
    firstName: u.firstName,
    // Only ever shown to the account itself and to the owner (Admin); never to friends.
    email: row?.email ?? null,
    role: u.role,
    homeTz: row?.home_tz ?? null,
    settings: JSON.parse(row?.settings_json ?? "{}"),
    // My nationalities (ISO alpha-2, first first). Private: only this endpoint, only me.
    passports,
    passkeys: creds.map((p) => ({
      id: p.id,
      label: p.label,
      createdAt: p.created_at,
      lastUsedAt: p.last_used_at,
    })),
    // Nudge towards a second passkey only when losing a device would lock the account
    // out: exactly one passkey, and it isn't backed up. A synced (backed-up) passkey already
    // survives a lost device. Adding another stays available on the Passkeys page.
    suggestSecondPasskey: creds.length === 1 && !creds[0]?.backed_up,
  });
});

/** Sets or changes my email. Nothing is sent to it. */
meRoutes.put("/me/email", requireUser, async (c) => {
  if (await limited(c, "email", 20, 3600)) return tooMany(c);
  const parsed = emailBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "bad_request" }, 400);
  const em = normalizeEmail(parsed.data.email);
  if (!em.ok) return c.json({ error: em.error }, 400);
  const u = me(c);
  const db = c.var.db;
  if (await emailTaken(db, em.email, u.id)) return c.json({ error: "email_taken" }, 409);
  try {
    await db.run("UPDATE user SET email = ? WHERE id = ?", em.email, u.id);
  } catch (err) {
    if (isEmailCollision(err)) return c.json({ error: "email_taken" }, 409);
    throw err;
  }
  return c.json({ email: em.email });
});

meRoutes.delete("/me/passkeys/:id", requireUser, async (c) => {
  const u = me(c);
  const db = c.var.db;
  const n = await db.first<{ n: number }>(
    "SELECT COUNT(*) AS n FROM credential WHERE user_id = ?",
    u.id,
  );
  if ((n?.n ?? 0) <= 1) return c.json({ error: "last_passkey" }, 400);
  await db.run("DELETE FROM credential WHERE id = ? AND user_id = ?", c.req.param("id"), u.id);
  return c.json({ ok: true });
});
