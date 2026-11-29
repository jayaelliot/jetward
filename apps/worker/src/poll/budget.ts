import type { Db } from "../lib/db.ts";
import { getState } from "../lib/state.ts";
import { periodOf } from "../lib/util.ts";
import type { BudgetMode } from "./schedule.ts";

/**
 * AeroDataBox unit budget. Free Basic plan: 400 units a month
 * (https://aerodatabox.com/pricing/, read 2026-11-07). The limit is configurable on the admin page
 * (app_state "budget") for when the owner moves to a paid plan.
 */
const DEFAULT_MONTHLY_UNITS = 400;

export interface Budget {
  period: string;
  used: number;
  limit: number;
  pct: number;
  mode: BudgetMode;
}

export function modeFor(used: number, limit: number): BudgetMode {
  if (limit <= 0 || used >= limit) return "emergency";
  if (used >= 0.9 * limit) return "lean";
  return "normal";
}

/** The account total for the month (usage_counter row '*'); for reading inside a batch. */
export const USAGE_SQL = "SELECT units FROM usage_counter WHERE period = ? AND user_id = '*'";

/** The budget from this month's account total and the app_state "budget" config. */
export function budgetOf(period: string, used: number, cfg: { limit?: number }): Budget {
  const limit = cfg.limit ?? DEFAULT_MONTHLY_UNITS;
  return { period, used, limit, pct: limit > 0 ? used / limit : 1, mode: modeFor(used, limit) };
}

export async function readBudget(db: Db, now: number): Promise<Budget> {
  const period = periodOf(now);
  const [row, cfg] = await Promise.all([
    db.first<{ units: number }>(USAGE_SQL, period),
    getState<{ limit?: number }>(db, "budget", {}),
  ]);
  return budgetOf(period, row?.units ?? 0, cfg);
}

/** Why a call is being made: decides what survives the lean steps (never-cut list). */
export type CallPurpose =
  | "add" // never cut
  | "check_now"
  | "t24" // never cut
  | "status"
  | "last_hour" // never cut
  | "inbound"; // never cut

/**
 * May this call be made now? In lean mode the schedule itself is already thinned (schedule.ts);
 * here only the hard limit matters: past the monthly limit nothing but flights departing within
 * 3 h is polled (emergency), and a call that would overshoot the limit is refused.
 */
export function mayCall(
  b: Budget,
  cost: number,
  purpose: CallPurpose,
  secondsToDeparture: number | null,
): boolean {
  if (b.used + cost > b.limit) return false;
  if (b.mode === "emergency") {
    return secondsToDeparture != null && secondsToDeparture <= 3 * 3600 && secondsToDeparture > 0;
  }
  if (b.mode === "lean" && purpose === "check_now") return false;
  return true;
}

const ADD_USAGE =
  "ON CONFLICT(period, user_id) DO UPDATE SET units = units + excluded.units, calls = calls + 1";

/**
 * Statements that add units to the account total and to the user who caused the call: that is
 * `userId` when given, else the flight's first linked user (looked up inside the statement, so a
 * poller call costs no extra query).
 */
export function usageStmts(
  db: Db,
  period: string,
  units: number,
  who: { userId: string } | { flightId: string } | null,
) {
  const up = (uid: string) =>
    db.stmt(
      `INSERT INTO usage_counter (period, user_id, units, calls) VALUES (?, ?, ?, 1) ${ADD_USAGE}`,
      period,
      uid,
      units,
    );
  const stmts = [up("*")];
  if (who && "userId" in who) stmts.push(up(who.userId));
  else if (who) {
    // INSERT … SELECT with an upsert needs the WHERE clause (SQLite parsing rule), which it has.
    stmts.push(
      db.stmt(
        `INSERT INTO usage_counter (period, user_id, units, calls)
         SELECT ?, user_id, ?, 1 FROM user_flight WHERE flight_id = ? ORDER BY created_at LIMIT 1
         ${ADD_USAGE}`,
        period,
        units,
        who.flightId,
      ),
    );
  }
  return stmts;
}
