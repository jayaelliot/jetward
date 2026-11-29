import { bestTime } from "@jetward/core";
import { newApp } from "../app.ts";
import { me, requireUser } from "../auth/session.ts";
import { nowSec } from "../lib/util.ts";
import {
  activeLink,
  createLink,
  type LinkRow,
  RESTORE_WINDOW,
  sharedFlight,
  urlFor,
} from "../share/links.ts";

/**
 * Share links, owner side. The public page is `/s/:token`
 * (routes/share-page.ts). One live link per (user, flight): creating again returns the same URL;
 * turning it off makes the next create a new link with a new URL.
 */
export const shareLinks = newApp();
shareLinks.use("/share-links", requireUser);
shareLinks.use("/share-links/*", requireUser);
shareLinks.use("/flights/:id/share-link", requireUser);

/** 503 body when SHARE_LINK_SECRET isn't set. */
const OFF = { error: "share_unavailable" } as const;

shareLinks.post("/flights/:id/share-link", async (c) => {
  if (!c.env.SHARE_LINK_SECRET) return c.json(OFF, 503);
  const db = c.var.db;
  const user = me(c);
  const flightId = c.req.param("id");
  const now = nowSec();
  const mine = await db.first<{ role: "traveller" | "follower" }>(
    "SELECT role FROM user_flight WHERE user_id = ? AND flight_id = ?",
    user.id,
    flightId,
  );
  if (!mine) return c.json({ error: "not_found" }, 404);
  // Only the traveller shares; someone who follows the flight can't.
  if (mine.role !== "traveller") return c.json({ error: "forbidden" }, 403);
  const shared = await sharedFlight(db, { id: "", user_id: user.id, flight_id: flightId }, now);
  if (!shared) return c.json({ error: "not_found" }, 404);
  if (shared.endsAt != null && shared.endsAt <= now) return c.json({ error: "flight_ended" }, 409);

  const existing = await activeLink(db, user.id, flightId);
  if (existing) {
    return c.json({ url: await urlFor(c.env, existing.id), linkId: existing.id });
  }
  const made = await createLink(db, c.env, user.id, flightId, now);
  if (!made) return c.json(OFF, 503);
  return c.json({ url: made.url, linkId: made.id });
});

/** The flight's live link, for "Copy share link" on the detail. */
shareLinks.get("/flights/:id/share-link", async (c) => {
  if (!c.env.SHARE_LINK_SECRET) return c.json({ shareLink: null });
  const link = await activeLink(c.var.db, me(c).id, c.req.param("id"));
  if (!link) return c.json({ shareLink: null });
  return c.json({ shareLink: { url: await urlFor(c.env, link.id), linkId: link.id } });
});

shareLinks.get("/share-links", async (c) => {
  const db = c.var.db;
  const user = me(c);
  const now = nowSec();
  const rows = await db.all<LinkRow>(
    "SELECT * FROM share_link WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 50",
    user.id,
  );
  const links = [];
  for (const row of rows) {
    const s = await sharedFlight(db, row, now);
    if (!s || (s.endsAt != null && s.endsAt <= now)) continue;
    const { pf } = s;
    links.push({
      linkId: row.id,
      flightId: row.flight_id,
      label: pf.flightNumber,
      origin: pf.origin.iata,
      dest: pf.dest.iata,
      originTz: pf.origin.tz,
      destTz: pf.dest.tz,
      dep: bestTime(pf.times.gateDep),
      endsAt: s.endsAt,
      url: await urlFor(c.env, row.id),
    });
  }
  links.sort((a, b) => (a.dep ?? Number.MAX_SAFE_INTEGER) - (b.dep ?? Number.MAX_SAFE_INTEGER));
  return c.json({ links });
});

shareLinks.delete("/share-links/:linkId", async (c) => {
  const db = c.var.db;
  const user = me(c);
  const id = c.req.param("linkId");
  const own = await db.first<{ id: string }>(
    "SELECT id FROM share_link WHERE id = ? AND user_id = ?",
    id,
    user.id,
  );
  if (!own) return c.json({ error: "not_found" }, 404);
  await db.run(
    "UPDATE share_link SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL",
    nowSec(),
    id,
  );
  return c.json({ ok: true });
});

/** Undo for "Turn off": within 10 minutes, and only while the flight has no newer link. */
shareLinks.post("/share-links/:linkId/restore", async (c) => {
  const db = c.var.db;
  const user = me(c);
  const now = nowSec();
  const link = await db.first<LinkRow>(
    "SELECT * FROM share_link WHERE id = ? AND user_id = ?",
    c.req.param("linkId"),
    user.id,
  );
  if (!link) return c.json({ error: "not_found" }, 404);
  if (link.revoked_at == null) {
    return c.json({ url: await urlFor(c.env, link.id), linkId: link.id });
  }
  if (now - link.revoked_at > RESTORE_WINDOW) return c.json({ error: "too_late" }, 409);
  if (await activeLink(db, user.id, link.flight_id)) return c.json({ error: "replaced" }, 409);
  const shared = await sharedFlight(db, link, now);
  if (!shared || (shared.endsAt != null && shared.endsAt <= now)) {
    return c.json({ error: "flight_ended" }, 409);
  }
  await db.run("UPDATE share_link SET revoked_at = NULL WHERE id = ?", link.id);
  return c.json({ url: await urlFor(c.env, link.id), linkId: link.id });
});
