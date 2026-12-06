import { type PublicFlight, publicFlight, shareLinkEnd } from "@jetward/core";
import { b64uEncode } from "@jetward/push";
import type { Env } from "../env.ts";
import type { Db } from "../lib/db.ts";
import { newId, sha256 } from "../lib/util.ts";
import { viewsFor } from "../routes/flights.ts";
import type { CityLookup } from "./cities.ts";

/*
 * Share links. The token is base64url(HMAC-SHA256(SHARE_LINK_SECRET, link
 * id)): it can be handed out again whenever the owner copies the link (one link per flight, same
 * URL every time), yet only its hash is stored (`share_link.token_hash`), so a copy of the database
 * can't be turned into working URLs without the secret. Revoking sets `revoked_at`; the next link
 * for that flight gets a new id and so a new URL.
 */

export interface LinkRow {
  id: string;
  token_hash: string;
  user_id: string;
  flight_id: string;
  created_at: number;
  revoked_at: number | null;
}

/** How long Undo may bring a turned-off link back. */
export const RESTORE_WINDOW = 10 * 60;

export async function tokenFor(secret: string, linkId: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(linkId));
  return b64uEncode(new Uint8Array(mac));
}

export const shareUrl = (env: Env, token: string) => `${env.APP_ORIGIN}/s/${token}`;

/** The link's public URL, or null when the secret isn't set. */
export async function urlFor(env: Env, linkId: string): Promise<string | null> {
  if (!env.SHARE_LINK_SECRET) return null;
  return shareUrl(env, await tokenFor(env.SHARE_LINK_SECRET, linkId));
}

/** The user's live link for a flight, if any. */
export function activeLink(db: Db, userId: string, flightId: string): Promise<LinkRow | null> {
  return db.first<LinkRow>(
    `SELECT * FROM share_link WHERE user_id = ? AND flight_id = ? AND revoked_at IS NULL
     ORDER BY created_at DESC LIMIT 1`,
    userId,
    flightId,
  );
}

/** Creates a link for the flight. Callers check traveller role and the end time first. */
export async function createLink(
  db: Db,
  env: Env,
  userId: string,
  flightId: string,
  now: number,
): Promise<{ id: string; url: string } | null> {
  const secret = env.SHARE_LINK_SECRET;
  if (!secret) return null;
  const id = newId();
  const token = await tokenFor(secret, id);
  await db.run(
    "INSERT INTO share_link (id, token_hash, user_id, flight_id, created_at) VALUES (?, ?, ?, ?, ?)",
    id,
    await sha256(token),
    userId,
    flightId,
    now,
  );
  return { id, url: shareUrl(env, token) };
}

export interface SharedFlight {
  pf: PublicFlight;
  /** When the flight row last changed (the end of a cancelled flight's link). */
  changedAt: number;
  /** Epoch s the link ends, or null while the flight is still to land. */
  endsAt: number | null;
  linkId: string;
}

/**
 * The public view of the flight behind one link, as the sharer sees it: null when the sharer no
 * longer travels on it (removed it, switched to following, deleted their account).
 */
export async function sharedFlight(
  db: Db,
  link: Pick<LinkRow, "id" | "user_id" | "flight_id">,
  now: number,
  cities?: CityLookup,
): Promise<SharedFlight | null> {
  const who = await db.first<{ first_name: string; updated_at: number }>(
    `SELECT u.first_name, f.updated_at FROM user u, flight f
     WHERE u.id = ? AND u.deleted_at IS NULL AND f.id = ?`,
    link.user_id,
    link.flight_id,
  );
  if (!who) return null;
  const [view] = await viewsFor(db, link.user_id, [link.flight_id]);
  if (view?.role !== "traveller") return null;
  const pf = publicFlight(view, who.first_name, cities ? { cityOf: cities } : {});
  return {
    pf,
    changedAt: who.updated_at,
    endsAt: shareLinkEnd(pf, now, who.updated_at),
    linkId: link.id,
  };
}
