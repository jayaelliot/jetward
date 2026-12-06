import type { AlertEntry, SyncResponse } from "@jetward/core";
import { newApp } from "../app.ts";
import { me, requireUser } from "../auth/session.ts";
import type { Db } from "../lib/db.ts";
import { viewsFor } from "./flights.ts";

/**
 * Sync feed. The client keeps a cursor (the last `sync_change.seq` it saw);
 * triggers write every change, so the feed can't miss one. A cursor older than the retained
 * log (90 days) or 0 gets a full resync. `If-None-Match: "<cursor>"` → 304 when nothing changed,
 * which keeps the 30–60 s foreground poll near free.
 */
export const sync = newApp();
sync.use("/sync", requireUser);
sync.use("/alerts", requireUser);

/**
 * Friend alerts carry `friendId` and `friendName` (first name) in `data_json`.
 * `friendOpen`: whether the friend's flight can still be opened from the log: the friend still
 * lets this user see it (not removed, not switched off, not hidden, not deleted, not manual) and
 * its departure date is within 9 days (the 7-day hold after landing, with a day or two of slack).
 */
const ALERT_COLS = `id, flight_id AS flightId, flight_label AS label, kind, summary, push_status AS pushStatus, created_at AS at,
  json_extract(data_json, '$.friendId') AS friendId, json_extract(data_json, '$.friendName') AS friendName,
  CASE WHEN json_extract(data_json, '$.friendId') IS NULL THEN NULL ELSE EXISTS (
    SELECT 1 FROM friend fr
      JOIN user tu ON tu.id = fr.user_id AND tu.deleted_at IS NULL
      JOIN user_flight tuf ON tuf.user_id = fr.user_id AND tuf.role = 'traveller' AND tuf.share_override IS NOT 'hidden'
      JOIN flight tf ON tf.id = tuf.flight_id AND tf.manual_owner_id IS NULL AND tf.dep_date >= date('now', '-9 days')
     WHERE fr.user_id = json_extract(flight_event.data_json, '$.friendId')
       AND fr.friend_user_id = flight_event.user_id AND fr.can_see = 1
       AND tuf.flight_id = flight_event.flight_id) END AS friendOpen`;

type AlertRow = Omit<AlertEntry, "friendId" | "friendName" | "friendOpen"> & {
  friendId: string | null;
  friendName: string | null;
  friendOpen: number | null;
};

/** The alert-log rows, with the friend fields only on a friend's alert. */
async function alertRows(db: Db, sql: string, ...args: (string | number)[]): Promise<AlertEntry[]> {
  const rows = await db.all<AlertRow>(sql, ...args);
  return rows.map(({ friendId, friendName, friendOpen, ...rest }) =>
    friendId
      ? { ...rest, friendId, friendName: friendName ?? "", friendOpen: friendOpen === 1 }
      : rest,
  );
}

/** D1 allows 100 bound parameters per statement; `viewsFor` uses one per id plus the user id. */
const MAX_INCREMENTAL_IDS = 90;

async function headSeq(db: Db) {
  const r = await db.first<{ max: number | null; min: number | null }>(
    "SELECT (SELECT MAX(seq) FROM sync_change) AS max, (SELECT MIN(seq) FROM sync_change) AS min",
  );
  return { max: r?.max ?? 0, min: r?.min ?? 0 };
}

sync.get("/sync", async (c) => {
  const db = c.var.db;
  const user = me(c);
  const cursor = Number(c.req.query("cursor") ?? 0) || 0;
  const head = await headSeq(db);
  const etag = `"${head.max}"`;
  if (cursor > 0 && c.req.header("If-None-Match") === etag) return c.body(null, 304);

  const fullBody = async (): Promise<SyncResponse> => ({
    cursor: head.max,
    full: true,
    flights: await viewsFor(db, user.id),
    removed: [],
    alerts: await alertRows(
      db,
      `SELECT ${ALERT_COLS} FROM flight_event WHERE user_id = ? ORDER BY id DESC LIMIT 200`,
      user.id,
    ),
  });

  let body: SyncResponse;
  if (cursor <= 0 || cursor < head.min - 1 || cursor > head.max) {
    body = await fullBody();
  } else {
    // Changes that concern this user: their own links/alerts, and shared rows of their flights.
    const changed = await db.all<{ flight_id: string; kind: string }>(
      `SELECT DISTINCT flight_id, kind FROM sync_change WHERE seq > ?1 AND seq <= ?2 AND (
         user_id = ?3 OR (user_id IS NULL AND flight_id IN (SELECT flight_id FROM user_flight WHERE user_id = ?3)))`,
      cursor,
      head.max,
      user.id,
    );
    const ids = [...new Set(changed.filter((r) => r.kind !== "alert").map((r) => r.flight_id))];
    // viewsFor binds one parameter per id and D1 allows 100: past 90 changed flights, resync fully.
    if (ids.length > MAX_INCREMENTAL_IDS) {
      body = await fullBody();
    } else {
      const views = await viewsFor(db, user.id, ids);
      const present = new Set(views.map((v) => v.id));
      const alertAfter = Number(c.req.query("alertAfter") ?? 0) || 0;
      body = {
        cursor: head.max,
        full: false,
        flights: views,
        removed: ids.filter((id) => !present.has(id)),
        // New alert-log entries after the client's last seen alert id (`alertAfter`).
        alerts: changed.some((r) => r.kind === "alert")
          ? await alertRows(
              db,
              `SELECT ${ALERT_COLS} FROM flight_event WHERE user_id = ? AND id > ? ORDER BY id DESC LIMIT 200`,
              user.id,
              alertAfter,
            )
          : [],
      };
    }
  }
  c.header("ETag", etag);
  return c.json(body);
});

/** Alert log: everything we told this user, newest first, paged by id. */
sync.get("/alerts", async (c) => {
  const before = Number(c.req.query("before") ?? 0) || Number.MAX_SAFE_INTEGER;
  const flightId = c.req.query("flight");
  const rows = await alertRows(
    c.var.db,
    `SELECT ${ALERT_COLS} FROM flight_event WHERE user_id = ? AND id < ? ${flightId ? "AND flight_id = ?" : ""}
     ORDER BY id DESC LIMIT 100`,
    me(c).id,
    before,
    ...(flightId ? [flightId] : []),
  );
  return c.json({ alerts: rows });
});

/** Per-flight update history (shared change log) for a flight the user has. */
sync.get("/flights/:id/history", requireUser, async (c) => {
  const db = c.var.db;
  const link = await db.first(
    "SELECT 1 FROM user_flight WHERE user_id = ? AND flight_id = ?",
    me(c).id,
    c.req.param("id"),
  );
  if (!link) return c.json({ error: "not_found" }, 404);
  const rows = await alertRows(
    db,
    `SELECT ${ALERT_COLS} FROM flight_event WHERE flight_id = ? AND user_id IS NULL ORDER BY id DESC LIMIT 100`,
    c.req.param("id"),
  );
  return c.json({ history: rows });
});
