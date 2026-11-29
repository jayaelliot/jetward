import type { Db } from "./db.ts";
import { sha256 } from "./util.ts";

/**
 * Fixed-window per-IP limit. Returns true if the request is allowed.
 * The key is hashed so raw IPs are never stored.
 */
export async function allow(
  db: Db,
  ip: string,
  bucket: string,
  limit: number,
  windowSec: number,
  now: number,
): Promise<boolean> {
  const key = (await sha256(`${bucket}|${ip}`)).slice(0, 22);
  const windowStart = now - (now % windowSec);
  const row = await db.first<{ count: number }>(
    `INSERT INTO rate_limit (key, window_start, count) VALUES (?, ?, 1)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN rate_limit.window_start = excluded.window_start THEN rate_limit.count + 1 ELSE 1 END,
       window_start = excluded.window_start
     RETURNING count`,
    key,
    windowStart,
  );
  return (row?.count ?? 0) <= limit;
}

export const clientIp = (req: Request) =>
  req.headers.get("CF-Connecting-IP") ?? req.headers.get("X-Forwarded-For") ?? "unknown";
