import { beforeEach, describe, expect, it } from "vitest";
import { periodOf } from "../src/lib/util.ts";
import { Client, claim, db, owner, resetDb } from "./helpers.ts";

const now = () => Math.floor(Date.now() / 1000);

interface Overview {
  budget: { used: number; left: number; limit: number; period: string; mode: string };
  perUser: { firstName: string; units: number }[];
  adsb: { fallback: boolean; failures: number };
  pollingPaused: boolean;
  polls: { kind: string; flight: string | null }[];
  failing: { key: string; failCount: number; lastError: string | null }[];
  devices: { firstName: string; last410At: number | null; failCount: number }[];
  users: { firstName: string; role: string; flightCount: number }[];
  errors: { message: string }[];
  notices: { summary: string }[];
}

async function member(name = "Bo") {
  const o = await owner();
  const inv = await o.client.json<{ url: string }>("/api/admin/invites", { kind: "signup" });
  const m = await claim(inv.body.url, name);
  return { owner: o.client, member: m.client };
}

describe("admin API", () => {
  beforeEach(resetDb);

  it("is closed to signed-out visitors and members, open to the owner", async () => {
    const { owner: o, member: m } = await member();
    const anon = new Client();
    for (const [path, body] of [
      ["/api/admin/overview", undefined],
      ["/api/admin/polling", { paused: true }],
      ["/api/admin/budget", { limit: 500 }],
      ["/api/admin/adsb/reset", {}],
    ] as const) {
      expect((await anon.call(path, body)).status).toBe(401);
      expect((await m.call(path, body)).status).toBe(403);
    }
    expect((await o.call("/api/admin/overview")).status).toBe(200);
    // A refused member call changed nothing.
    expect((await o.json<Overview>("/api/admin/overview")).body.pollingPaused).toBe(false);
  });

  it("round-trips the polling kill switch", async () => {
    const { client } = await owner();
    expect((await client.json<Overview>("/api/admin/overview")).body.pollingPaused).toBe(false);
    expect((await client.json("/api/admin/polling", { paused: true })).body).toEqual({
      paused: true,
    });
    expect((await client.json<Overview>("/api/admin/overview")).body.pollingPaused).toBe(true);
    await client.json("/api/admin/polling", { paused: false });
    expect((await client.json<Overview>("/api/admin/overview")).body.pollingPaused).toBe(false);
    expect((await client.call("/api/admin/polling", { paused: "yes" })).status).toBe(400);
  });

  it("sets the budget limit and reports units used, left and per user", async () => {
    const { client } = await owner();
    const period = periodOf(now());
    const u = await db().first<{ id: string }>("SELECT id FROM user WHERE first_name = 'Dee'");
    await db().run(
      "INSERT INTO usage_counter (period, user_id, units, calls) VALUES (?, '*', 120, 40), (?, ?, 90, 30)",
      period,
      period,
      u?.id ?? "",
    );
    let o = (await client.json<Overview>("/api/admin/overview")).body;
    expect(o.budget).toMatchObject({ used: 120, left: 280, limit: 400, period, mode: "normal" });
    expect(o.perUser).toEqual([expect.objectContaining({ firstName: "Dee", units: 90 })]);

    const r = await client.json<{ limit: number; mode: string }>("/api/admin/budget", {
      limit: 130,
    });
    expect(r.body).toMatchObject({ limit: 130, mode: "lean" });
    o = (await client.json<Overview>("/api/admin/overview")).body;
    expect(o.budget).toMatchObject({ limit: 130, left: 10 });
    expect((await client.call("/api/admin/budget", { limit: -1 })).status).toBe(400);
    expect((await client.call("/api/admin/budget", { limit: 1.5 })).status).toBe(400);
  });

  it("clears the ADS-B fallback", async () => {
    const { client } = await owner();
    await db().run(
      "INSERT INTO app_state (key, value, updated_at) VALUES ('adsb', ?, 1)",
      JSON.stringify({
        failures: 9,
        firstFailureAt: 1,
        lastOkAt: null,
        backoffUntil: null,
        fallback: true,
        fallbackSince: 1,
        lastProbeAt: null,
      }),
    );
    expect((await client.json<Overview>("/api/admin/overview")).body.adsb).toMatchObject({
      fallback: true,
      failures: 9,
    });
    expect((await client.call("/api/admin/adsb/reset", {})).status).toBe(200);
    expect((await client.json<Overview>("/api/admin/overview")).body.adsb).toMatchObject({
      fallback: false,
      failures: 0,
    });
  });

  it("lists poll log, failing flights, device push health, users, errors and owner notices", async () => {
    const { owner: o, member: m } = await member("Bo");
    const bo = await db().first<{ id: string }>("SELECT id FROM user WHERE first_name = 'Bo'");
    const t = now();
    const mk = (id: string, extra = "") =>
      db().run(
        `INSERT INTO flight (id, canonical_key, operating_carrier, flight_number, dep_date, origin_iata,
           dest_iata, origin_tz, dest_tz, dep_gate_sched, created_at, updated_at ${extra ? ", poll_fail_count, last_error" : ""})
         VALUES (?, ?, 'KL', '1', '2026-11-05', 'AMS', 'LHR', 'Europe/Amsterdam', 'Europe/London', ?, ?, ? ${extra ? ", 3, 'HTTP 502'" : ""})`,
        id,
        id,
        t + 3600,
        t,
        t,
      );
    await mk("KL1-fail", "x");
    await mk("KL1-fine");
    await db().batch([
      db().stmt(
        "INSERT INTO user_flight (id, user_id, flight_id, role, created_at, updated_at) VALUES ('l1', ?, 'KL1-fine', 'traveller', 1, 1)",
        bo?.id ?? "",
      ),
      db().stmt(
        "INSERT INTO poll_log (at, flight_id, kind, units, http_status) VALUES (?, 'KL1-fail', 'status', 1, 502)",
        t,
      ),
      db().stmt(
        `INSERT INTO device (id, user_id, label, endpoint, p256dh, auth, last_410_at, fail_count, last_error, created_at)
         VALUES ('d1', ?, 'iPhone', 'https://push.example/1', 'p', 'a', ?, 4, 'gone', 1)`,
        bo?.id ?? "",
        t - 60,
      ),
      db().stmt("INSERT INTO error_log (at, source, message) VALUES (?, 'cron.tick', 'boom')", t),
      db().stmt(
        "INSERT INTO flight_event (flight_id, flight_label, user_id, kind, summary, created_at) VALUES ('admin','Admin', ?, 'admin', 'Push stopped working on a device of Bo', ?)",
        bo?.id ?? "",
        t,
      ),
    ]);
    const res = (await o.json<Overview>("/api/admin/overview")).body;
    expect(res.polls).toEqual([expect.objectContaining({ kind: "status", flight: "KL1-fail" })]);
    expect(res.failing).toEqual([
      expect.objectContaining({ key: "KL1-fail", failCount: 3, lastError: "HTTP 502" }),
    ]);
    expect(res.devices).toEqual([expect.objectContaining({ firstName: "Bo", failCount: 4 })]);
    expect(res.devices[0]?.last410At).toBe(t - 60);
    expect(res.users.map((u) => [u.firstName, u.role, u.flightCount])).toEqual([
      ["Dee", "owner", 0],
      ["Bo", "member", 1],
    ]);
    expect(res.errors[0]?.message).toBe("boom");
    expect(res.notices[0]?.summary).toContain("Push stopped");
    // Members never see any of it.
    expect((await m.call("/api/admin/overview")).status).toBe(403);
  });

  it("keeps the invite endpoints working next to the admin routes", async () => {
    const { client } = await owner();
    const made = await client.json<{ url: string; expiresAt: number }>("/api/admin/invites", {
      kind: "signup",
      label: "Cy",
    });
    expect(made.status).toBe(200);
    const list = await client.json<{ invites: unknown[] }>("/api/admin/invites");
    expect(list.body.invites.length).toBeGreaterThan(0);
  });
});
