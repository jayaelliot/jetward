import {
  FRIEND_LIST_HOLD,
  FRIEND_OPEN_HOLD,
  type FriendAlertLevel,
  type FriendFlight,
  friendFlightEnd,
  publicFlight,
} from "@jetward/core";
import { z } from "zod";
import { newApp } from "../app.ts";
import { me, requireUser } from "../auth/session.ts";
import type { Db } from "../lib/db.ts";
import { nowSec } from "../lib/util.ts";
import { viewsFor } from "./flights.ts";

/**
 * Friends' flights and the traveller's "Hide from friends".
 *
 * Privacy: another person's flight leaves this file only through `publicFlight` (core), which
 * copies an allowed list of fields. Never put a `FlightView` or a `user_flight` row in a response
 * here. Everything that may not be seen answers one and the same 404, so a flight's existence
 * doesn't leak (hidden, `can_see` off, not a friend, not a traveller row, someone else's id).
 *
 * Who sees what: the friend row `(user_id = F, friend_user_id = me, can_see = 1)` lets me see F's
 * traveller flights, unless F hid the flight (`user_flight.share_override = 'hidden'`). Upcoming,
 * live and landed until 6 h after landing for the list; 7 days when opened by id (push, alert log).
 * A flight I have my own `user_flight` row for (followed or travelled) is never listed: mine wins.
 * Manual flights (a private row, never polled, can't be followed) are never shared with friends.
 */
export const friendFlights = newApp();
friendFlights.use("/friend-flights", requireUser);
friendFlights.use("/friend-flights/*", requireUser);
friendFlights.use("/flights/:id/share", requireUser);

const NOT_FOUND = { error: "not_found" } as const;
const DAY = 86_400;

interface CandidateRow {
  friend_id: string;
  friend_name: string;
  flight_id: string;
  changed_at: number;
  checked_at: number | null;
  my_level: string | null;
  default_level: FriendAlertLevel;
}

/**
 * Rows a friend's flight could come from: friends who let me see them, their traveller rows that
 * aren't hidden. `?1` is me. `extra` narrows to one flight; `dropMine` removes flights I have a
 * row for. The departure-date floor keeps old flights out before any view is built (a flight is
 * never over a week after its local departure date plus the 7-day hold).
 */
function candidates(
  db: Db,
  meId: string,
  opts: { dropMine: boolean; floor: string; friendId?: string; flightId?: string },
): Promise<CandidateRow[]> {
  const args: (string | number)[] = [meId, opts.floor];
  let extra = "";
  if (opts.friendId !== undefined) {
    args.push(opts.friendId);
    extra += `AND fr.user_id = ?${args.length} `;
  }
  if (opts.flightId !== undefined) {
    args.push(opts.flightId);
    extra += `AND uf.flight_id = ?${args.length} `;
  }
  return db.all<CandidateRow>(
    `SELECT fr.user_id AS friend_id, u.first_name AS friend_name, uf.flight_id AS flight_id,
            f.updated_at AS changed_at, f.last_polled_at AS checked_at, fa.alert_level AS my_level, fr.alert_level AS default_level
     FROM friend fr
     JOIN user u ON u.id = fr.user_id AND u.deleted_at IS NULL
     JOIN user_flight uf ON uf.user_id = fr.user_id AND uf.role = 'traveller'
          AND uf.share_override IS NOT 'hidden'
     JOIN flight f ON f.id = uf.flight_id
     LEFT JOIN friend_flight_alert fa
          ON fa.user_id = ?1 AND fa.flight_id = uf.flight_id AND fa.friend_user_id = fr.user_id
     WHERE fr.friend_user_id = ?1 AND fr.can_see = 1 AND f.dep_date >= ?2
       AND f.manual_owner_id IS NULL ${extra}
       ${opts.dropMine ? "AND NOT EXISTS (SELECT 1 FROM user_flight mine WHERE mine.user_id = ?1 AND mine.flight_id = uf.flight_id)" : ""}
     ORDER BY f.dep_date, uf.flight_id
     LIMIT 300`,
    ...args,
  );
}

const isoDay = (epoch: number) => new Date(epoch * 1000).toISOString().slice(0, 10);

/** Builds the response items through `publicFlight` and applies the "after landing" window. */
async function build(
  db: Db,
  rows: CandidateRow[],
  now: number,
  hold: number,
): Promise<FriendFlight[]> {
  const byFriend = new Map<string, CandidateRow[]>();
  for (const r of rows) byFriend.set(r.friend_id, [...(byFriend.get(r.friend_id) ?? []), r]);
  const out: FriendFlight[] = [];
  for (const [friendId, list] of byFriend) {
    const views = await viewsFor(
      db,
      friendId,
      list.map((r) => r.flight_id),
    );
    for (const r of list) {
      const view = views.find((v) => v.id === r.flight_id);
      if (!view) continue;
      if (view.role !== "traveller") continue;
      const pf = publicFlight(view, r.friend_name);
      const end = friendFlightEnd(pf, now, r.changed_at, hold);
      if (end != null && end <= now) continue;
      out.push({
        friendId,
        friendName: r.friend_name,
        flightId: r.flight_id,
        flight: pf,
        changedAt: r.changed_at,
        checkedAt: r.checked_at,
        myLevel: (r.my_level as FriendAlertLevel | null) ?? null,
        friendDefaultLevel: r.default_level,
      });
    }
  }
  return out;
}

/** The list: upcoming, live and recently landed flights of friends. */
friendFlights.get("/friend-flights", async (c) => {
  const now = nowSec();
  // A flight's local date is within a day of its UTC date; the hold is a few hours.
  const rows = await candidates(c.var.db, me(c).id, {
    dropMine: true,
    floor: isoDay(now - 2 * DAY),
  });
  return c.json({ flights: await build(c.var.db, rows, now, FRIEND_LIST_HOLD) });
});

/**
 * May I see this flight as a friend's (any friend who lets me, not hidden, not manual, inside the
 * 7-day open window)? The live endpoint's access check: the same candidate rows as the
 * read-only friend detail, without building the view.
 */
export async function friendCanSee(db: Db, meId: string, flightId: string): Promise<boolean> {
  const now = nowSec();
  const rows = await candidates(db, meId, {
    dropMine: false,
    floor: isoDay(now - (FRIEND_OPEN_HOLD + 2 * DAY)),
    flightId,
  });
  return rows.length > 0;
}

/** One flight, for opening from a push or the alert log: 7 days after landing. */
async function visible(db: Db, meId: string, friendId: string, flightId: string) {
  const now = nowSec();
  const rows = await candidates(db, meId, {
    dropMine: false,
    floor: isoDay(now - (FRIEND_OPEN_HOLD + 2 * DAY)),
    friendId,
    flightId,
  });
  return (await build(db, rows, now, FRIEND_OPEN_HOLD))[0] ?? null;
}

friendFlights.get("/friend-flights/:friendId/:flightId", async (c) => {
  const item = await visible(c.var.db, me(c).id, c.req.param("friendId"), c.req.param("flightId"));
  if (!item) return c.json(NOT_FOUND, 404);
  return c.json(item);
});

const alertBody = z.object({
  level: z.enum(["none", "landed", "basics", "everything"]).nullable(),
});

/** My level for one friend's flight; null goes back to the friend's default. */
friendFlights.put("/friend-flights/:friendId/:flightId/alert", async (c) => {
  const parsed = alertBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "bad_request" }, 400);
  const db = c.var.db;
  const user = me(c);
  const friendId = c.req.param("friendId");
  const flightId = c.req.param("flightId");
  const item = await visible(db, user.id, friendId, flightId);
  if (!item) return c.json(NOT_FOUND, 404);
  const { level } = parsed.data;
  if (level === null) {
    await db.run(
      "DELETE FROM friend_flight_alert WHERE user_id = ? AND flight_id = ?",
      user.id,
      flightId,
    );
  } else {
    await db.run(
      `INSERT INTO friend_flight_alert (user_id, flight_id, friend_user_id, alert_level, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (user_id, flight_id) DO UPDATE SET
         alert_level = excluded.alert_level, friend_user_id = excluded.friend_user_id`,
      user.id,
      flightId,
      friendId,
      level,
      nowSec(),
    );
  }
  return c.json({ myLevel: level, friendDefaultLevel: item.friendDefaultLevel });
});

// ---- The traveller's side: Hide from friends ----

const shareRow = (db: Db, userId: string, flightId: string) =>
  db.first<{ role: "traveller" | "follower"; share_override: string | null }>(
    "SELECT role, share_override FROM user_flight WHERE user_id = ? AND flight_id = ?",
    userId,
    flightId,
  );

friendFlights.get("/flights/:id/share", async (c) => {
  const row = await shareRow(c.var.db, me(c).id, c.req.param("id"));
  if (!row) return c.json(NOT_FOUND, 404);
  return c.json({ hidden: row.share_override === "hidden" });
});

const shareBody = z.object({ hidden: z.boolean() });

/**
 * Hide or show one flight for friends. Hiding writes `'hidden'`; showing clears it, but only when
 * it is `'hidden'` (any other value in the column is left as it is). Only the traveller.
 */
friendFlights.put("/flights/:id/share", async (c) => {
  const parsed = shareBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "bad_request" }, 400);
  const db = c.var.db;
  const user = me(c);
  const id = c.req.param("id");
  const row = await shareRow(db, user.id, id);
  if (!row) return c.json(NOT_FOUND, 404);
  if (row.role !== "traveller") return c.json({ error: "forbidden" }, 403);
  if (parsed.data.hidden) {
    await db.run(
      "UPDATE user_flight SET share_override = 'hidden' WHERE user_id = ? AND flight_id = ?",
      user.id,
      id,
    );
  } else {
    await db.run(
      "UPDATE user_flight SET share_override = NULL WHERE user_id = ? AND flight_id = ? AND share_override = 'hidden'",
      user.id,
      id,
    );
  }
  return c.json({ hidden: parsed.data.hidden });
});
