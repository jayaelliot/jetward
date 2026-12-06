import type { Db } from "../lib/db.ts";
import { logError } from "../lib/errors.ts";

/**
 * Daily maintenance, run by the cron once a day (03:17 UTC). Retention purge.
 * Every DELETE is bounded to BATCH rows (via a rowid subquery) so a tick stays cheap; whatever is
 * left over is picked up by the next day's run.
 */
export const PURGE_BATCH = 5000;

interface PurgeRule {
  /** Key in the returned counts. */
  name: string;
  table: string;
  /** WHERE clause; `?1` is `now`. */
  where: string;
  /** Why the rule exists. */
  source: string;
  /** Count with RETURNING: D1's change count also includes rows touched by triggers. */
  exactCount?: boolean;
}

const PURGE_RULES: readonly PurgeRule[] = [
  {
    name: "providerRaw",
    table: "provider_raw",
    where: "fetched_at < ?1 - 7 * 86400",
    source: "raw provider responses deleted after 7 days (AeroDataBox terms)",
  },
  {
    // Deleting the flight cascades to user_flight/share_link and fires the orphan trigger, which
    // stamps the flight's alert-log rows so they are purged 90 days later (next rule).
    name: "flights",
    table: "flight",
    where: `manual_owner_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM user_flight uf WHERE uf.flight_id = flight.id)
      AND COALESCE(last_follower_left_at, created_at) < ?1 - 7 * 86400`,
    source: "shared flight rows purged 7 days after the last follower leaves",
    exactCount: true,
  },
  {
    name: "flightEvents",
    table: "flight_event",
    // Owner notices (flight_id 'admin') have no flight row to orphan them, so they age out by date.
    where: `(orphaned_at IS NOT NULL AND orphaned_at < ?1 - 90 * 86400)
      OR (flight_id = 'admin' AND created_at < ?1 - 90 * 86400)`,
    source: "alert log kept for the life of the flight row plus 90 days",
  },
  {
    name: "errorLog",
    table: "error_log",
    where: "at < ?1 - 30 * 86400",
    source: "error table kept 30 days",
  },
  {
    name: "pollLog",
    table: "poll_log",
    where: "at < ?1 - 30 * 86400",
    source: "poll log for the admin page, kept 30 days",
  },
  {
    name: "syncChange",
    table: "sync_change",
    where: "at < ?1 - 90 * 86400",
    source: "sync feed purged after 90 days; older cursors resync fully",
  },
  {
    name: "authChallenges",
    table: "auth_challenge",
    where: "expires_at < ?1",
    source: "challenges are single use and live 5 minutes",
  },
  {
    name: "sessions",
    table: "session",
    where: "expires_at < ?1",
    source: "sessions expire after 90 days sliding",
  },
  {
    name: "rateLimits",
    table: "rate_limit",
    where: "window_start < ?1 - 86400",
    source: "fixed windows are at most an hour; keep one day for debugging",
  },
  {
    name: "invites",
    table: "invite",
    where: "used_at IS NULL AND expires_at < ?1 - 30 * 86400",
    source: "unused invites are dropped 30 days after they expire",
  },
  {
    name: "shareLinks",
    table: "share_link",
    where: `(expires_at IS NOT NULL AND expires_at < ?1)
      OR (revoked_at IS NOT NULL AND revoked_at < ?1 - 30 * 86400)`,
    source: "expired share links; revoked ones after 30 days",
  },
];

export type PurgeCounts = Record<string, number>;

/** Deletes up to PURGE_BATCH rows matching one rule; returns how many went. */
async function purge(db: Db, rule: PurgeRule, now: number): Promise<number> {
  // The WHERE clauses are fixed strings above, never user input.
  const sql = `DELETE FROM ${rule.table} WHERE rowid IN (
       SELECT rowid FROM ${rule.table} WHERE ${rule.where} LIMIT ${PURGE_BATCH})`;
  if (rule.exactCount) return (await db.all(`${sql} RETURNING 1`, now)).length;
  return (await db.run(sql, now)).meta.changes ?? 0;
}

export async function runDaily(db: Db, now: number): Promise<PurgeCounts> {
  const counts: PurgeCounts = {};
  for (const rule of PURGE_RULES) {
    // One DELETE, plus an error row if it fails, must fit the invocation's subrequest meter
    // (lib/meter.ts); a rule that doesn't fit waits for tomorrow (11 rules = at most 22 today).
    if (!db.meter.fits(2)) break;
    try {
      counts[rule.name] = await purge(db, rule, now);
    } catch (err) {
      // One failing rule must not stop the others.
      counts[rule.name] = 0;
      await logError(db, `daily.${rule.name}`, err);
    }
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  if (total > 0) console.log(JSON.stringify({ daily: counts }));
  return counts;
}
