import { beforeEach, describe, expect, it } from "vitest";
import { db, owner, resetDb } from "./helpers.ts";

const manualFlight = {
  carrier: "KL",
  number: "1521",
  date: "2026-12-03",
  origin: { iata: "AMS", tz: "Europe/Amsterdam", lat: 52.31, lon: 4.76 },
  dest: { iata: "LHR", tz: "Europe/London", lat: 51.47, lon: -0.46 },
  dep: 1_796_300_000,
  arr: 1_796_304_000,
  depLocal: "14:00",
  aircraftType: "E190",
  tail: "PH-EZL",
};

function expectPrivateApi(res: Response) {
  expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  expect(res.headers.get("X-Robots-Tag")).toBe("noindex");
}

describe("route characterization before worker splits", () => {
  beforeEach(resetDb);

  it("POST /api/flights/manual returns the existing private flight view", async () => {
    const { client } = await owner();
    const res = await client.call("/api/flights/manual", manualFlight);
    expectPrivateApi(res);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { flight: Record<string, unknown> };
    expect(body.flight).toMatchObject({
      label: "KL 1521",
      carrier: "KL",
      number: "1521",
      depDate: "2026-12-03",
      origin: { iata: "AMS", tz: "Europe/Amsterdam" },
      dest: { iata: "LHR", tz: "Europe/London" },
      manual: true,
      role: "traveller",
      booking: { seat: null, cabin: null, reason: null, notes: null, pnr: null },
    });
    expect(Object.keys(body.flight).sort()).toEqual(
      [
        "id",
        "etag",
        "label",
        "marketing",
        "carrier",
        "number",
        "depDate",
        "origin",
        "dest",
        "state",
        "divertedTo",
        "distanceKm",
        "inbound",
        "adsb",
        "lastCheckedAt",
        "checkNowAt",
        "manual",
        "role",
        "booking",
        "fieldTimes",
        "createdAt",
      ].sort(),
    );
  });

  it("GET /api/flights/:id/history returns only the linked flight's shared history", async () => {
    const { client } = await owner();
    const created = await client.json<{ flight: { id: string } }>(
      "/api/flights/manual",
      manualFlight,
    );
    const id = created.body.flight.id;
    await db().run(
      "INSERT INTO flight_event (flight_id, flight_label, user_id, kind, summary, created_at) VALUES (?, 'KL 1521', NULL, 'gate', 'Gate D7 AMS', 1)",
      id,
    );
    await db().run(
      "INSERT INTO flight_event (flight_id, user_id, kind, summary, created_at) VALUES (?, ?, 'gate', 'Private alert', 2)",
      id,
      (await client.json<{ id: string }>("/api/me")).body.id,
    );
    const res = await client.call(`/api/flights/${id}/history`);
    expectPrivateApi(res);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      history: [
        {
          id: 1,
          flightId: id,
          label: "KL 1521",
          kind: "gate",
          summary: "Gate D7 AMS",
          pushStatus: null,
          at: 1,
        },
      ],
    });
  });

  it("GET /api/alerts returns the signed-in user's alert log", async () => {
    const { client } = await owner();
    const created = await client.json<{ flight: { id: string; label: string } }>(
      "/api/flights/manual",
      manualFlight,
    );
    const userId = (await client.json<{ id: string }>("/api/me")).body.id;
    await db().run(
      "INSERT INTO flight_event (flight_id, flight_label, user_id, kind, summary, push_status, created_at) VALUES (?, ?, ?, 'landed', 'Landed at LHR', 'no_key', 123)",
      created.body.flight.id,
      created.body.flight.label,
      userId,
    );
    const alert = await db().first<{ id: number }>(
      "SELECT id FROM flight_event WHERE summary = 'Landed at LHR'",
    );
    const res = await client.call("/api/alerts");
    expectPrivateApi(res);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      alerts: [
        {
          id: alert?.id,
          flightId: created.body.flight.id,
          label: "KL 1521",
          kind: "landed",
          summary: "Landed at LHR",
          pushStatus: "no_key",
          at: 123,
        },
      ],
    });
  });

  it("PATCH /api/me/settings merges settings and normalizes the home airport", async () => {
    const { client } = await owner();
    const res = await client.call(
      "/api/me/settings",
      { theme: "dark", homeAirport: " ams " },
      "PATCH",
    );
    expectPrivateApi(res);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      settings: { theme: "dark", homeAirport: "AMS", speed: "kmh", timeMode: "airport" },
    });
  });

  it("device routes register, list, patch, test-push and delete with existing shapes", async () => {
    const { client } = await owner();
    const subscription = {
      endpoint: "https://push.example/characterization-device",
      keys: { p256dh: "public-key", auth: "auth-key" },
      label: "Mac",
    };
    const registered = await client.json<{ id: string }>("/api/devices", subscription);
    expect(registered.status).toBe(200);
    expect(registered.body.id).toBeTypeOf("string");

    const listed = await client.json<{ devices: { id: string; label: string; muted: number }[] }>(
      "/api/devices",
    );
    expect(listed.status).toBe(200);
    expect(listed.body.devices).toHaveLength(1);
    expect(listed.body.devices[0]).toMatchObject({
      id: registered.body.id,
      label: "Mac",
      muted: 0,
    });

    const patched = await client.json(
      `/api/devices/${registered.body.id}`,
      { label: "iPhone", muted: true },
      "PATCH",
    );
    expect(patched).toEqual({ status: 200, body: { ok: true } });
    expect(
      (await client.json<{ devices: { label: string; muted: number }[] }>("/api/devices")).body
        .devices[0],
    ).toMatchObject({ label: "iPhone", muted: 1 });

    const testPush = await client.json("/api/devices/test", {});
    expect(testPush.status).toBe(200);
    expect(testPush.body).toEqual({ status: "no_key" });

    const deleted = await client.json(`/api/devices/${registered.body.id}`, undefined, "DELETE");
    expect(deleted).toEqual({ status: 200, body: { ok: true } });
    expect((await client.json<{ devices: unknown[] }>("/api/devices")).body.devices).toEqual([]);
  });

  it("DELETE /api/me removes the sole account and clears its session cookie", async () => {
    const { client } = await owner();
    const res = await client.call("/api/me", undefined, "DELETE");
    expectPrivateApi(res);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get("Set-Cookie")).toMatch(/lf_session=;/);
    expect((await client.call("/api/me")).status).toBe(401);
    expect(await db().first("SELECT id FROM user")).toBeNull();
  });
});
