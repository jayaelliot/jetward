import type { Db } from "./db.ts";
import { nowSec } from "./util.ts";

/** The error_log row, as a statement for a caller's batch. */
export function errorStmt(db: Db, source: string, err: unknown, detail?: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return db.stmt(
    "INSERT INTO error_log (at, source, message, detail_json) VALUES (?, ?, ?, ?)",
    nowSec(),
    source,
    message.slice(0, 500),
    detail === undefined ? null : JSON.stringify(detail).slice(0, 2000),
  );
}

/** Owner-only error table, kept 30 days. Never throws. */
export async function logError(db: Db, source: string, err: unknown, detail?: unknown) {
  try {
    await db.batch([errorStmt(db, source, err, detail)]);
  } catch {
    // Logging must never break the caller.
  }
}
