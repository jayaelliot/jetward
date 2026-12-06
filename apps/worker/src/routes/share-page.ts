import type { Context } from "hono";
import { newApp } from "../app.ts";
import { Db } from "../lib/db.ts";
import { nowSec, sha256 } from "../lib/util.ts";
import { loadCities } from "../share/cities.ts";
import { type LinkRow, sharedFlight } from "../share/links.ts";
import { contentSecurityPolicy, renderEndedPage, renderSharePage } from "../share/page.ts";

/**
 * `GET /s/:token`, the public share page. Plain HTML, no session, no cookies.
 * A link that is unknown, turned off, or past its end shows the ended page with HTTP 410 and no
 * flight data, so the page never tells those cases apart.
 */
export const sharePage = newApp();

async function html(c: Context, body: string, status: 200 | 410) {
  c.header("Content-Type", "text/html; charset=utf-8");
  c.header("Content-Security-Policy", await contentSecurityPolicy());
  c.header("Cache-Control", "no-store");
  c.header("Referrer-Policy", "no-referrer");
  c.header("X-Robots-Tag", "noindex, nosnippet, noarchive");
  c.header("X-Content-Type-Options", "nosniff");
  return c.body(body, status);
}

sharePage.get("/:token", async (c) => {
  const token = c.req.param("token");
  const ended = () => html(c, renderEndedPage(), 410);
  // Tokens are 43 characters; anything else can't be one, so skip the database.
  if (!c.env.SHARE_LINK_SECRET || token.length < 20 || token.length > 100) return ended();
  const db = new Db(c.env.DB);
  const now = nowSec();
  const link = await db.first<LinkRow>(
    "SELECT * FROM share_link WHERE token_hash = ?",
    await sha256(token),
  );
  if (!link || link.revoked_at != null) return ended();
  const cities = await loadCities(c.env);
  const shared = await sharedFlight(db, link, now, cities);
  if (!shared || (shared.endsAt != null && shared.endsAt <= now)) return ended();
  return html(c, renderSharePage(shared.pf, now), 200);
});
