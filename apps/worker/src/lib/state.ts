import type { Db } from "./db.ts";
import { parseJson } from "./util.ts";

/** Global key/value state (app_state). */
export async function getState<T>(db: Db, key: string, fallback: T): Promise<T> {
  const row = await db.first<{ value: string }>("SELECT value FROM app_state WHERE key = ?", key);
  return parseJson(row?.value, fallback);
}

export function setStateStmt(db: Db, key: string, value: unknown, now: number) {
  return db.stmt(
    `INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    key,
    JSON.stringify(value),
    now,
  );
}

export async function setState(db: Db, key: string, value: unknown, now: number) {
  await db.batch([setStateStmt(db, key, value, now)]); // counted by the meter
}
