import { beforeEach, describe, expect, it } from "vitest";
import { sha256 } from "../src/lib/util.ts";
import { tokenFor } from "../src/share/links.ts";
import { Client, claim, db, owner, resetDb } from "./helpers.ts";

const now = () => Math.floor(Date.now() / 1000);
const H = 3600;

async function seed(
  userId: string,
  id: string,
  dep: number,
  arr: number,
  role = "traveller",
  extra = "",
) {
  await db().run(
    `INSERT INTO flight (id, canonical_key, operating_carrier, flight_number, dep_date, origin_iata, dest_iata,
       origin_tz, dest_tz, dep_gate_sched, arr_gate_sched, created_at, updated_at ${extra ? ", status, arr_rwy_act" : ""})
     VALUES (?, ?, 'KL', '1521', '2027-01-15', 'AMS', 'BCN', 'Europe/Amsterdam', 'Europe/Madrid', ?, ?, 1, ? ${extra ? ", 'arrived', ?" : ""})`,
    id,
    id,
    dep,
    arr,
    now(),
    ...(extra ? [arr] : []),
  );
  await db().run(
    "INSERT INTO user_flight (id, user_id, flight_id, role, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)",
    `uf-${id}`,
    userId,
    id,
    role,
  );
}

async function member(admin: Client, name: string) {
  const inv = await admin.json<{ url: string }>("/api/admin/invites", { kind: "signup" });
  return (await claim(inv.body.url, name)).client;
}

type Link = { url: string; linkId: string };

describe("share links API", () => {
  let c: Client;
  let uid: string;
  beforeEach(async () => {
    await resetDb();
    c = (await owner()).client;
    uid = (await c.json<{ id: string }>("/api/me")).body.id;
  });

  it("creates one link per flight and returns the same URL every time", async () => {
    await seed(uid, "f1", now() + 5 * H, now() + 7 * H);
    const a = await c.json<Link>("/api/flights/f1/share-link", {});
    const b = await c.json<Link>("/api/flights/f1/share-link", {});
    expect(a.status).toBe(200);
    expect(a.body.url).toMatch(/\/s\/[A-Za-z0-9_-]{43}$/);
    expect(b.body).toEqual(a.body);
    const n = await db().first<{ n: number }>("SELECT COUNT(*) AS n FROM share_link");
    expect(n?.n).toBe(1);
  });

  it("stores only the hash of the token, and the token is the HMAC of the link id", async () => {
    await seed(uid, "f1", now() + 5 * H, now() + 7 * H);
    const a = await c.json<Link>("/api/flights/f1/share-link", {});
    const token = a.body.url.split("/s/")[1] ?? "";
    expect(token).toBe(await tokenFor("test-share-secret", a.body.linkId));
    const row = await db().first<{ token_hash: string }>("SELECT token_hash FROM share_link");
    expect(row?.token_hash).toBe(await sha256(token));
    expect(JSON.stringify(row)).not.toContain(token);
  });

  it("refuses anyone but the traveller", async () => {
    await seed(uid, "f1", now() + 5 * H, now() + 7 * H, "follower");
    expect((await c.json("/api/flights/f1/share-link", {})).status).toBe(403);
    const other = await member(c, "Ada");
    expect((await other.json("/api/flights/f1/share-link", {})).status).toBe(404);
    expect((await other.json("/api/flights/nope/share-link", {})).status).toBe(404);
    const n = await db().first<{ n: number }>("SELECT COUNT(*) AS n FROM share_link");
    expect(n?.n).toBe(0);
  });

  it("needs a session", async () => {
    expect((await new Client().json("/api/flights/f1/share-link", {})).status).toBe(401);
    expect((await new Client().json("/api/share-links")).status).toBe(401);
  });

  it("refuses a flight that ended more than 24 h ago", async () => {
    await seed(uid, "old", now() - 30 * H, now() - 28 * H, "traveller", "x");
    expect((await c.json("/api/flights/old/share-link", {})).status).toBe(409);
    await seed(uid, "new", now() - 3 * H, now() - 1 * H, "traveller", "x");
    expect((await c.json("/api/flights/new/share-link", {})).status).toBe(200);
  });

  it("turning a link off ends it; the next link has a new URL", async () => {
    await seed(uid, "f1", now() + 5 * H, now() + 7 * H);
    const a = await c.json<Link>("/api/flights/f1/share-link", {});
    expect((await c.json(`/api/share-links/${a.body.linkId}`, undefined, "DELETE")).status).toBe(
      200,
    );
    expect(
      (await c.json<{ shareLink: unknown }>("/api/flights/f1/share-link")).body.shareLink,
    ).toBeNull();
    const b = await c.json<Link>("/api/flights/f1/share-link", {});
    expect(b.body.linkId).not.toBe(a.body.linkId);
    expect(b.body.url).not.toBe(a.body.url);
  });

  it("only the owner of a link can turn it off", async () => {
    await seed(uid, "f1", now() + 5 * H, now() + 7 * H);
    const a = await c.json<Link>("/api/flights/f1/share-link", {});
    const other = await member(c, "Ada");
    expect(
      (await other.json(`/api/share-links/${a.body.linkId}`, undefined, "DELETE")).status,
    ).toBe(404);
    expect((await other.json(`/api/share-links/${a.body.linkId}/restore`, {})).status).toBe(404);
    const row = await db().first<{ revoked_at: number | null }>(
      "SELECT revoked_at FROM share_link",
    );
    expect(row?.revoked_at).toBeNull();
  });

  it("Undo restores the same link within 10 minutes", async () => {
    await seed(uid, "f1", now() + 5 * H, now() + 7 * H);
    const a = await c.json<Link>("/api/flights/f1/share-link", {});
    await c.json(`/api/share-links/${a.body.linkId}`, undefined, "DELETE");
    const r = await c.json<Link>(`/api/share-links/${a.body.linkId}/restore`, {});
    expect(r.status).toBe(200);
    expect(r.body).toEqual(a.body);
    expect(
      (await c.json<{ shareLink: Link }>("/api/flights/f1/share-link")).body.shareLink,
    ).toEqual(a.body);
  });

  it("Undo is refused after 10 minutes, and once a newer link exists", async () => {
    await seed(uid, "f1", now() + 5 * H, now() + 7 * H);
    const a = await c.json<Link>("/api/flights/f1/share-link", {});
    await c.json(`/api/share-links/${a.body.linkId}`, undefined, "DELETE");
    await db().run(
      "UPDATE share_link SET revoked_at = ? WHERE id = ?",
      now() - 11 * 60,
      a.body.linkId,
    );
    const late = await c.json<{ error: string }>(`/api/share-links/${a.body.linkId}/restore`, {});
    expect(late.status).toBe(409);
    expect(late.body.error).toBe("too_late");

    await db().run("UPDATE share_link SET revoked_at = ? WHERE id = ?", now() - 60, a.body.linkId);
    await c.json("/api/flights/f1/share-link", {}); // a newer link
    const replaced = await c.json<{ error: string }>(
      `/api/share-links/${a.body.linkId}/restore`,
      {},
    );
    expect(replaced.status).toBe(409);
    expect(replaced.body.error).toBe("replaced");
  });

  it("lists active links, soonest first, not revoked or ended", async () => {
    await seed(uid, "later", now() + 50 * H, now() + 52 * H);
    await seed(uid, "soon", now() + 5 * H, now() + 7 * H);
    await seed(uid, "off", now() + 6 * H, now() + 8 * H);
    await seed(uid, "gone", now() + 9 * H, now() + 10 * H);
    const ids: Record<string, Link> = {};
    for (const f of ["later", "soon", "off", "gone"]) {
      ids[f] = (await c.json<Link>(`/api/flights/${f}/share-link`, {})).body;
    }
    await c.json(`/api/share-links/${ids.off?.linkId}`, undefined, "DELETE");
    // "gone" lands, and a day passes.
    await db().run(
      "UPDATE flight SET status = 'arrived', arr_rwy_act = ? WHERE id = 'gone'",
      now() - 25 * H,
    );
    const list = await c.json<{
      links: {
        flightId: string;
        label: string;
        origin: string;
        dest: string;
        endsAt: number | null;
        url: string;
      }[];
    }>("/api/share-links");
    expect(list.body.links.map((l) => l.flightId)).toEqual(["soon", "later"]);
    expect(list.body.links[0]).toMatchObject({
      label: "KL 1521",
      origin: "AMS",
      dest: "BCN",
      endsAt: null,
    });
    expect(list.body.links[0]?.url).toBe(ids.soon?.url);
  });

  it("does not list another person's links", async () => {
    await seed(uid, "f1", now() + 5 * H, now() + 7 * H);
    await c.json("/api/flights/f1/share-link", {});
    const other = await member(c, "Ada");
    expect((await other.json<{ links: unknown[] }>("/api/share-links")).body.links).toEqual([]);
  });
});
