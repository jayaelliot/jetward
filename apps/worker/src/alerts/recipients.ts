import type { FriendAlertLevel } from "@jetward/core";
import type { Db } from "../lib/db.ts";

/**
 * Who a flight's alerts go to, and why. `traveller` and `follower` are the flight's own links.
 * `friend` is a person who can see a traveller's flight: one row per (receiver, friend),
 * so a receiver with two friends on the flight comes back twice (the caller merges them).
 */
export interface Recipient {
  user_id: string;
  role: "traveller" | "follower" | "friend";
  first_name: string;
  settings_json: string;
  /** Pushes about this flight sent to the user since `pushedSince` (the daily cap). */
  pushed: number;
  /** Friend rows only: whose flight it is (id, first name) and the receiver's level for it. */
  friend_id: string | null;
  friend_name: string | null;
  level: FriendAlertLevel | null;
}

const PUSHED = `(SELECT COUNT(*) FROM flight_event e WHERE e.user_id = %U AND e.flight_id = ?2
          AND e.pushed_at IS NOT NULL AND e.pushed_at > ?1 AND e.push_status IN ('sent','partial'))`;

/**
 * One query: the recipients and how many pushes each already had (no query per recipient). The
 * second half of the UNION ALL is the friends: people with a `friend` row that lets them
 * see a traveller's flight, unless the traveller hid it, it is a manual flight, either person is
 * deleted, or the friend has a `user_flight` row of their own for it (that row wins: no double
 * alerts). The level is the receiver's per-flight override for that friend, else the friend default.
 */
export function recipients(db: Db, flightId: string, pushedSince: number) {
  return db.all<Recipient>(
    `SELECT uf.user_id, uf.role, u.first_name, u.settings_json, ${PUSHED.replace("%U", "uf.user_id")} AS pushed,
       NULL AS friend_id, NULL AS friend_name, NULL AS level
      FROM user_flight uf JOIN user u ON u.id = uf.user_id
     WHERE uf.flight_id = ?2 AND u.deleted_at IS NULL
     UNION ALL
     SELECT fr.friend_user_id AS user_id, 'friend' AS role, ru.first_name, ru.settings_json,
       ${PUSHED.replace("%U", "fr.friend_user_id")} AS pushed,
       fr.user_id AS friend_id, tu.first_name AS friend_name,
       COALESCE(fa.alert_level, fr.alert_level) AS level
      FROM user_flight tuf
      JOIN flight fl ON fl.id = tuf.flight_id AND fl.manual_owner_id IS NULL
      JOIN user tu ON tu.id = tuf.user_id AND tu.deleted_at IS NULL
      JOIN friend fr ON fr.user_id = tuf.user_id AND fr.can_see = 1
      JOIN user ru ON ru.id = fr.friend_user_id AND ru.deleted_at IS NULL
      LEFT JOIN friend_flight_alert fa
           ON fa.user_id = fr.friend_user_id AND fa.flight_id = tuf.flight_id AND fa.friend_user_id = fr.user_id
     WHERE tuf.flight_id = ?2 AND tuf.role = 'traveller' AND tuf.share_override IS NOT 'hidden'
       AND NOT EXISTS (SELECT 1 FROM user_flight own WHERE own.user_id = fr.friend_user_id AND own.flight_id = tuf.flight_id)`,
    pushedSince,
    flightId,
  );
}
