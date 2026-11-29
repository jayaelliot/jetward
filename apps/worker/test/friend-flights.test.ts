import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import migration from "../migrations/0008_friend_flight_alert.sql?raw";
import { Client, claim, db, owner, resetDb } from "./helpers.ts";

const now = () => Math.floor(Date.now() / 1000);
const H = 3600;
const DAY = 86_400;
const isoDay = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);

interface Seed {
  dep: number;
  arr: number;
  status?: string;
  /** Actual landing time (sets status "arrived" when no status is given). */
  landed?: number;
  /** flight.updated_at (the last change; the clock for cancelled and diverted flights). */
  updatedAt?: number;
  role?: string;
  override?: string | null;
  extra?: Record<string, string>;
}

/** A shared flight row and a user's link to it. */
async function seed(userId: string, id: string, s: Seed) {
  const status = s.status ?? (s.landed != null ? "arrived" : "scheduled");
  await db().run(
    `INSERT INTO flight (id, canonical_key, operating_carrier, flight_number, dep_date, origin_iata, dest_iata,
       origin_tz, dest_tz, status, dep_gate_sched, arr_gate_sched, arr_rwy_act, dep_gate_act, tail, icao24,
       created_at, updated_at)
     VALUES (?, ?, 'KL', '1521', ?, 'AMS', 'BCN', 'Europe/Amsterdam', 'Europe/Madrid', ?, ?, ?, ?, ?, 'PH-SECRET', 'abc123', 1, ?)`,
    id,
    id,
    isoDay(s.dep),
    status,
    s.dep,
    s.arr,
    s.landed ?? null,
    s.landed != null || status === "departed" ? s.dep : null,
    s.updatedAt ?? now(),
  );
  await link(userId, id, s.role ?? "traveller", s.override ?? null, s.extra);
}

async function link(
  userId: string,
  flightId: string,
  role = "traveller",
  override: string | null = null,
  extra?: Record<string, string>,
) {
  await db().run(
    `INSERT INTO user_flight (id, user_id, flight_id, role, share_override, seat, cabin, reason, notes, pnr, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)`,
    `uf-${userId}-${flightId}`,
    userId,
    flightId,
    role,
    override,
    extra?.seat ?? null,
    extra?.cabin ?? null,
    extra?.reason ?? null,
    extra?.notes ?? null,
    extra?.pnr ?? null,
  );
}

/** `from` lets `to` see their flights (the row `(user_id = from, friend_user_id = to)`). */
const connect = (from: string, to: string, canSee = 1, level = "landed") =>
  db().run(
    "INSERT INTO friend (user_id, friend_user_id, can_see, alert_level, created_at) VALUES (?, ?, ?, ?, 1)",
    from,
    to,
    canSee,
    level,
  );

async function member(admin: Client, name: string) {
  const inv = await admin.json<{ url: string }>("/api/admin/invites", { kind: "signup" });
  const made = await claim(inv.body.url, name);
  const mine = await made.client.json<{ id: string }>("/api/me");
  return { client: made.client, id: mine.body.id };
}

interface Item {
  friendId: string;
  friendName: string;
  flightId: string;
  flight: Record<string, unknown>;
  changedAt: number;
  myLevel: string | null;
  friendDefaultLevel: string;
}
const list = async (c: Client) =>
  (await c.json<{ flights: Item[] }>("/api/friend-flights")).body.flights;
const ids = async (c: Client) => (await list(c)).map((i) => i.flightId).sort();
const detail = (c: Client, friend: string, flight: string) =>
  c.json<Item | { error: string }>(`/api/friend-flights/${friend}/${flight}`);

describe("friend flights", () => {
  let dee: Client;
  let deeId: string;
  let ada: { client: Client; id: string };
  let bob: { client: Client; id: string };
  beforeEach(async () => {
    await resetDb();
    dee = (await owner()).client;
    deeId = (await dee.json<{ id: string }>("/api/me")).body.id;
    ada = await member(dee, "Ada");
    bob = await member(dee, "Bob");
  });

  it("lists a friend's upcoming, live and just-landed flights, by the friend's first name", async () => {
    await connect(ada.id, deeId);
    await seed(ada.id, "up", { dep: now() + 5 * H, arr: now() + 7 * H });
    await seed(ada.id, "live", { dep: now() - H, arr: now() + H, status: "departed" });
    await seed(ada.id, "landed", { dep: now() - 4 * H, arr: now() - 2 * H, landed: now() - 2 * H });
    const items = await list(dee);
    expect(items.map((i) => i.flightId).sort()).toEqual(["landed", "live", "up"]);
    expect(items[0]).toMatchObject({ friendId: ada.id, friendName: "Ada", myLevel: null });
    expect(items[0]?.friendDefaultLevel).toBe("landed");
    expect((items[0] as Item).flight.firstName).toBe("Ada");
  });

  it("shows only traveller flights: a friend's followed flights never appear", async () => {
    await connect(ada.id, deeId);
    await seed(ada.id, "mine", { dep: now() + 5 * H, arr: now() + 7 * H });
    await seed(ada.id, "followed", { dep: now() + 5 * H, arr: now() + 7 * H, role: "follower" });
    expect(await ids(dee)).toEqual(["mine"]);
    expect((await detail(dee, ada.id, "followed")).status).toBe(404);
  });

  it("is directional: the friend row must let me see them, and can_see = 0 hides everything", async () => {
    await connect(deeId, ada.id); // Dee lets Ada see Dee, not the other way round
    await seed(ada.id, "f1", { dep: now() + 5 * H, arr: now() + 7 * H });
    expect(await ids(dee)).toEqual([]);
    await connect(ada.id, deeId, 0);
    expect(await ids(dee)).toEqual([]);
    expect((await detail(dee, ada.id, "f1")).status).toBe(404);
    await db().run("UPDATE friend SET can_see = 1 WHERE user_id = ?", ada.id);
    expect(await ids(dee)).toEqual(["f1"]);
    // Via the API, too: Ada turns "can see me" off.
    expect(
      (await ada.client.json(`/api/friends/${deeId}`, { canSeeMe: false }, "PATCH")).status,
    ).toBe(200);
    expect(await ids(dee)).toEqual([]);
  });

  it("never shares a manual flight, and never puts a friend's flight in your own sync feed", async () => {
    await connect(ada.id, deeId);
    await seed(ada.id, "tracked", { dep: now() + 5 * H, arr: now() + 7 * H });
    await seed(ada.id, "manual", { dep: now() + 5 * H, arr: now() + 7 * H });
    await db().run(
      "UPDATE flight SET canonical_key = 'manual:m1', manual_owner_id = ? WHERE id = 'manual'",
      ada.id,
    );
    expect(await ids(dee)).toEqual(["tracked"]);
    expect((await detail(dee, ada.id, "manual")).status).toBe(404);
    // Passport, stats and Records are built from the user's own synced flights only.
    const sync = await dee.json<{ flights: { id: string }[] }>("/api/sync");
    expect(sync.body.flights).toEqual([]);
  });

  it("a non-friend sees nothing", async () => {
    await connect(ada.id, deeId);
    await seed(ada.id, "f1", { dep: now() + 5 * H, arr: now() + 7 * H });
    expect(await ids(bob.client)).toEqual([]);
    expect((await detail(bob.client, ada.id, "f1")).status).toBe(404);
  });

  it("removing the friend hides everything and deletes the per-flight alert rows", async () => {
    await connect(ada.id, deeId);
    await connect(deeId, ada.id);
    await seed(ada.id, "f1", { dep: now() + 5 * H, arr: now() + 7 * H });
    await seed(deeId, "f2", { dep: now() + 5 * H, arr: now() + 7 * H });
    expect(
      (await dee.json(`/api/friend-flights/${ada.id}/f1/alert`, { level: "everything" }, "PUT"))
        .status,
    ).toBe(200);
    expect(
      (await ada.client.json(`/api/friend-flights/${deeId}/f2/alert`, { level: "none" }, "PUT"))
        .status,
    ).toBe(200);
    expect(
      (await db().first<{ n: number }>("SELECT COUNT(*) AS n FROM friend_flight_alert"))?.n,
    ).toBe(2);
    expect((await dee.json(`/api/friends/${ada.id}`, undefined, "DELETE")).status).toBe(200);
    expect(await ids(dee)).toEqual([]);
    expect((await detail(dee, ada.id, "f1")).status).toBe(404);
    expect(
      (await db().first<{ n: number }>("SELECT COUNT(*) AS n FROM friend_flight_alert"))?.n,
    ).toBe(0);
  });

  it("a flight the friend hides is gone from the list and from the detail fetch at once", async () => {
    await connect(ada.id, deeId);
    await seed(ada.id, "f1", { dep: now() + 5 * H, arr: now() + 7 * H });
    expect(await ids(dee)).toEqual(["f1"]);
    expect((await detail(dee, ada.id, "f1")).status).toBe(200);
    expect((await ada.client.json("/api/flights/f1/share", { hidden: true }, "PUT")).body).toEqual({
      hidden: true,
    });
    expect(await ids(dee)).toEqual([]);
    expect((await detail(dee, ada.id, "f1")).status).toBe(404);
    expect(
      (await dee.json(`/api/friend-flights/${ada.id}/f1/alert`, { level: "none" }, "PUT")).status,
    ).toBe(404);
    expect((await ada.client.json("/api/flights/f1/share", { hidden: false }, "PUT")).body).toEqual(
      {
        hidden: false,
      },
    );
    expect(await ids(dee)).toEqual(["f1"]);
    expect((await detail(dee, ada.id, "f1")).status).toBe(200);
  });

  it("your own row for the same flight suppresses the friend item", async () => {
    await connect(ada.id, deeId);
    await seed(ada.id, "f1", { dep: now() + 5 * H, arr: now() + 7 * H });
    await seed(ada.id, "f2", { dep: now() + 5 * H, arr: now() + 7 * H });
    await link(deeId, "f1", "follower");
    await link(deeId, "f2", "traveller");
    expect(await ids(dee)).toEqual([]);
    // Another friend's flight still shows.
    await connect(bob.id, deeId);
    await seed(bob.id, "f3", { dep: now() + 5 * H, arr: now() + 7 * H });
    expect(await ids(dee)).toEqual(["f3"]);
  });

  it("a deleted friend account yields nothing", async () => {
    await connect(ada.id, deeId);
    await seed(ada.id, "f1", { dep: now() + 5 * H, arr: now() + 7 * H });
    await db().run("UPDATE user SET deleted_at = ? WHERE id = ?", now(), ada.id);
    expect(await ids(dee)).toEqual([]);
    expect((await detail(dee, ada.id, "f1")).status).toBe(404);
  });

  describe("the time windows", () => {
    beforeEach(async () => {
      await connect(ada.id, deeId);
    });
    const landed = (id: string, ago: number) =>
      seed(ada.id, id, { dep: now() - ago - 2 * H, arr: now() - ago, landed: now() - ago });

    it("list: until 6 h after landing; the detail by id: 7 days", async () => {
      await landed("in", 6 * H - 120);
      await landed("out", 6 * H + 120);
      await landed("week-in", 7 * DAY - 120);
      await landed("week-out", 7 * DAY + 120);
      expect(await ids(dee)).toEqual(["in"]);
      expect((await detail(dee, ada.id, "in")).status).toBe(200);
      expect((await detail(dee, ada.id, "out")).status).toBe(200);
      expect((await detail(dee, ada.id, "week-in")).status).toBe(200);
      expect((await detail(dee, ada.id, "week-out")).status).toBe(404);
    });

    it("cancelled and diverted count from the last status change", async () => {
      const plan = { dep: now() - 3 * H, arr: now() - H };
      await seed(ada.id, "c-in", { ...plan, status: "cancelled", updatedAt: now() - 6 * H + 120 });
      await seed(ada.id, "c-out", { ...plan, status: "cancelled", updatedAt: now() - 6 * H - 120 });
      await seed(ada.id, "d-in", { ...plan, status: "diverted", updatedAt: now() - 6 * H + 120 });
      await seed(ada.id, "d-out", { ...plan, status: "diverted", updatedAt: now() - 6 * H - 120 });
      await seed(ada.id, "c-week-in", {
        ...plan,
        status: "cancelled",
        updatedAt: now() - 7 * DAY + 120,
      });
      await seed(ada.id, "c-week-out", {
        ...plan,
        status: "cancelled",
        updatedAt: now() - 7 * DAY - 120,
      });
      expect(await ids(dee)).toEqual(["c-in", "d-in"]);
      expect((await detail(dee, ada.id, "c-out")).status).toBe(200);
      expect((await detail(dee, ada.id, "d-out")).status).toBe(200);
      expect((await detail(dee, ada.id, "c-week-in")).status).toBe(200);
      expect((await detail(dee, ada.id, "c-week-out")).status).toBe(404);
    });
  });

  it("IDOR: someone else's friend id or flight id, or a non-friend's flight, are the same 404", async () => {
    await connect(ada.id, deeId);
    await seed(ada.id, "f1", { dep: now() + 5 * H, arr: now() + 7 * H });
    await seed(bob.id, "bobs", { dep: now() + 5 * H, arr: now() + 7 * H }); // Bob isn't Dee's friend
    const cases = [
      [bob.id, "f1"], // right flight, wrong friend
      [ada.id, "bobs"], // right friend, someone else's flight
      [bob.id, "bobs"], // a non-friend's flight
      [ada.id, "nope"],
      ["nope", "f1"],
    ] as const;
    const first = await detail(dee, ada.id, "nope");
    for (const [f, fl] of cases) {
      const r = await detail(dee, f, fl);
      expect(r.status).toBe(404);
      expect(r.body).toEqual(first.body);
      const a = await dee.json(`/api/friend-flights/${f}/${fl}/alert`, { level: "none" }, "PUT");
      expect(a.status).toBe(404);
      expect(a.body).toEqual(first.body);
    }
    expect((await detail(dee, deeId, "f1")).status).toBe(404);
  });

  it("sends exactly these keys, and a fully private-filled flight leaks none of it (item 1)", async () => {
    await connect(ada.id, deeId);
    const secrets = {
      seat: "14C-SEAT",
      cabin: "Business-CABIN",
      reason: "Work-REASON",
      notes: "Red-folder-NOTES",
      pnr: "XQ7B2L",
    };
    await seed(ada.id, "f1", { dep: now() + 5 * H, arr: now() + 7 * H, extra: secrets });
    await db().run(
      "UPDATE user_flight SET marketing_carrier = 'AF', marketing_number = '8231-MKT' WHERE flight_id = 'f1'",
    );
    await db().run(
      "INSERT INTO provider_raw (provider, flight_id, endpoint, status, body, fetched_at) VALUES ('aerodatabox', 'f1', '/x', 200, 'RAW-PROVIDER-BODY', 1)",
    );
    await db().run(
      "INSERT INTO flight_track (flight_id, t0, points, n, updated_at) VALUES ('f1', 1, '[[0,52.1234,4.5678,null]]', 1, 1)",
    );
    await db().run("UPDATE flight SET next_poll_at = 999, last_polled_at = 998 WHERE id = 'f1'");

    const listed = await list(dee);
    const one = (await detail(dee, ada.id, "f1")).body as Item;
    for (const item of [listed[0] as Item, one]) {
      expect(Object.keys(item).sort()).toEqual([
        "changedAt",
        "checkedAt",
        "flight",
        "flightId",
        "friendDefaultLevel",
        "friendId",
        "friendName",
        "myLevel",
      ]);
      // The same keys as `publicFlight` makes (core pins that list); here the ones this flight has.
      expect(Object.keys(item.flight).sort()).toEqual([
        "airline",
        "dest",
        "firstName",
        "flightNumber",
        "origin",
        "status",
        "times",
      ]);
    }
    const wire = JSON.stringify([listed, one]);
    for (const secret of [
      ...Object.values(secrets),
      "PH-SECRET",
      "abc123",
      "8231-MKT",
      "RAW-PROVIDER-BODY",
      "52.1234",
      "marketing",
      "booking",
      "notes",
      "pnr",
      "tail",
      "icao24",
      "adsb",
      "track",
      "email",
      "example.com",
    ]) {
      expect(wire, `leaked ${secret}`).not.toContain(secret);
    }
  });

  it("needs a session", async () => {
    expect((await new Client().call("/api/friend-flights")).status).toBe(401);
    expect((await new Client().call("/api/friend-flights/a/b")).status).toBe(401);
  });

  describe("the per-flight alert level", () => {
    beforeEach(async () => {
      await connect(ada.id, deeId, 1, "basics");
      await seed(ada.id, "f1", { dep: now() + 5 * H, arr: now() + 7 * H });
    });

    it("sets, shows in the list and detail, and null goes back to the friend's default", async () => {
      expect((await list(dee))[0]).toMatchObject({ myLevel: null, friendDefaultLevel: "basics" });
      const put = await dee.json(
        `/api/friend-flights/${ada.id}/f1/alert`,
        { level: "everything" },
        "PUT",
      );
      expect(put.body).toEqual({ myLevel: "everything", friendDefaultLevel: "basics" });
      expect((await list(dee))[0]?.myLevel).toBe("everything");
      expect(((await detail(dee, ada.id, "f1")).body as Item).myLevel).toBe("everything");
      await dee.json(`/api/friend-flights/${ada.id}/f1/alert`, { level: "none" }, "PUT");
      expect((await list(dee))[0]?.myLevel).toBe("none");
      const back = await dee.json(`/api/friend-flights/${ada.id}/f1/alert`, { level: null }, "PUT");
      expect(back.body).toMatchObject({ myLevel: null });
      expect((await list(dee))[0]?.myLevel).toBeNull();
      expect(
        (await db().first<{ n: number }>("SELECT COUNT(*) AS n FROM friend_flight_alert"))?.n,
      ).toBe(0);
    });

    it("only writes the caller's own row, and rejects other levels", async () => {
      await dee.json(`/api/friend-flights/${ada.id}/f1/alert`, { level: "none" }, "PUT");
      const row = await db().first<{ user_id: string; friend_user_id: string }>(
        "SELECT user_id, friend_user_id FROM friend_flight_alert",
      );
      expect(row).toEqual({ user_id: deeId, friend_user_id: ada.id });
      // Ada can't set a level on her own flight through this route (she is not her own friend).
      expect(
        (await ada.client.json(`/api/friend-flights/${ada.id}/f1/alert`, { level: "none" }, "PUT"))
          .status,
      ).toBe(404);
      expect(
        (await dee.json(`/api/friend-flights/${ada.id}/f1/alert`, { level: "loud" }, "PUT")).status,
      ).toBe(400);
      expect((await dee.json(`/api/friend-flights/${ada.id}/f1/alert`, {}, "PUT")).status).toBe(
        400,
      );
    });

    it("is deleted with the flight or the user (cascade)", async () => {
      await dee.json(`/api/friend-flights/${ada.id}/f1/alert`, { level: "none" }, "PUT");
      await db().run("DELETE FROM flight WHERE id = 'f1'");
      expect(
        (await db().first<{ n: number }>("SELECT COUNT(*) AS n FROM friend_flight_alert"))?.n,
      ).toBe(0);
    });
  });

  describe("Hide from friends (the traveller's side)", () => {
    it("only the traveller can hide; any other value in the column is left alone on show", async () => {
      await seed(deeId, "mine", { dep: now() + 5 * H, arr: now() + 7 * H });
      await seed(ada.id, "other", { dep: now() + 5 * H, arr: now() + 7 * H });
      await link(deeId, "other", "follower");
      expect((await dee.json("/api/flights/other/share", { hidden: true }, "PUT")).status).toBe(
        403,
      );
      expect((await dee.json("/api/flights/none/share", { hidden: true }, "PUT")).status).toBe(404);
      expect(
        (await bob.client.json("/api/flights/mine/share", { hidden: true }, "PUT")).status,
      ).toBe(404);
      expect((await dee.json("/api/flights/mine/share", { hidden: "yes" }, "PUT")).status).toBe(
        400,
      );
      expect((await dee.json<{ hidden: boolean }>("/api/flights/mine/share")).body).toEqual({
        hidden: false,
      });
      await dee.json("/api/flights/mine/share", { hidden: true }, "PUT");
      expect((await dee.json<{ hidden: boolean }>("/api/flights/mine/share")).body).toEqual({
        hidden: true,
      });
      await db().run(
        "UPDATE user_flight SET share_override = 'everything' WHERE flight_id = 'mine'",
      );
      await dee.json("/api/flights/mine/share", { hidden: false }, "PUT");
      const row = await db().first<{ share_override: string | null }>(
        "SELECT share_override FROM user_flight WHERE flight_id = 'mine'",
      );
      expect(row?.share_override).toBe("everything");
    });
  });
});

describe("migration 0008", () => {
  it("creates friend_flight_alert on a fresh database", async () => {
    const cols = await env.DB.prepare("PRAGMA table_info(friend_flight_alert)").all<{
      name: string;
    }>();
    expect(cols.results.map((c) => c.name)).toEqual([
      "user_id",
      "flight_id",
      "friend_user_id",
      "alert_level",
      "created_at",
    ]);
  });

  it("applies over a database at 0007 (the table was not there before)", async () => {
    await env.DB.exec("DROP TABLE friend_flight_alert");
    const before = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE name = 'friend_flight_alert'",
    ).first();
    expect(before).toBeNull();
    const sql = migration
      .split("\n")
      .filter((l) => !l.startsWith("--"))
      .join(" ");
    await env.DB.exec(sql.replace(/\s+/g, " ").trim());
    const after = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE name = 'friend_flight_alert'",
    ).first();
    expect(after).not.toBeNull();
  });
});
