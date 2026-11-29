import { env } from "cloudflare:workers";
import { type Change, CONFIG } from "@jetward/core";
import { b64uEncode, generateVapidKeys } from "@jetward/push";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dispatchChanges } from "../src/alerts/dispatch.ts";
import { setTestDeps } from "../src/deps.ts";
import type { Env } from "../src/env.ts";
import type { FlightRow } from "../src/flights/service.ts";
import { tick } from "../src/poll/tick.ts";
import { FakeAdsb, FakeProvider, klState, T0 } from "./fakes.ts";
import { db, owner, resetDb } from "./helpers.ts";

/** Every push the dispatcher makes: where it went, the decrypted payload and the urgency. */
const pushes: { endpoint: string; payload: string; urgency: string | undefined }[] = [];

/** The receiving end of each test device: its own keys, so the test can read what was sent. */
const keys = new Map<string, { priv: CryptoKey; pub: Uint8Array; auth: Uint8Array }>();

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(
    await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, bytes * 8),
  );
}

const cat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const text = (s: string) => new TextEncoder().encode(s);

/** RFC 8291 decryption of one aes128gcm push body for the device `to`. */
async function decrypt(
  body: Uint8Array,
  to: { priv: CryptoKey; pub: Uint8Array; auth: Uint8Array },
) {
  const salt = body.slice(0, 16);
  const idlen = body[20] ?? 0;
  const asPub = body.slice(21, 21 + idlen);
  const cipher = body.slice(21 + idlen);
  const asKey = await crypto.subtle.importKey(
    "raw",
    asPub,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const secret = new Uint8Array(
    await crypto.subtle.deriveBits(
      // workerd takes `public`; the DOM-less type names it `$public`.
      { name: "ECDH", public: asKey } as unknown as SubtleCryptoDeriveKeyAlgorithm,
      to.priv,
      256,
    ),
  );
  const ikm = await hkdf(to.auth, secret, cat(text("WebPush: info\0"), to.pub, asPub), 32);
  const cek = await hkdf(salt, ikm, text("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, text("Content-Encoding: nonce\0"), 12);
  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
  const plain = new Uint8Array(
    await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, aes, cipher),
  );
  return new TextDecoder().decode(plain.slice(0, plain.lastIndexOf(2)));
}

beforeEach(() => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const endpoint = String(input instanceof Request ? input.url : input);
    const who = endpoint.split("/").pop() ?? "";
    const to = keys.get(who);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    pushes.push({
      endpoint,
      payload: to ? await decrypt(init?.body as Uint8Array, to) : "",
      urgency: headers.Urgency,
    });
    return new Response(null, { status: 201 });
  });
});
afterEach(() => vi.restoreAllMocks());

const NOW = 1_800_000_000; // 2027-01-15T08:00:00Z

const AIRPORTS = [
  ["AMS", "Schiphol", "Amsterdam", "NL", "Europe/Amsterdam", 52.31, 4.76],
  ["BCN", "El Prat", "Barcelona", "ES", "Europe/Madrid", 41.3, 2.08],
  ["JFK", "JFK", "New York", "US", "America/New_York", 40.64, -73.78],
];

const ch = {
  delay: (): Change => ({
    kind: "delay",
    text: "delayed, departs 14:35 AMS (+25 min)",
    urgent: false,
  }),
  took_off: (): Change => ({ kind: "took_off", text: "took off 14:58 AMS", urgent: false }),
  landed: (): Change => ({ kind: "landed", text: "landed 15:00 BCN", urgent: false }),
  gate: (): Change => ({ kind: "gate", text: "terminal 2, gate D7 AMS", urgent: false }),
  cancelled: (): Change => ({ kind: "cancelled", text: "cancelled", urgent: true }),
  diverted: (): Change => ({ kind: "diverted", text: "diverted to MAD", urgent: true }),
};

async function user(id: string, name: string, settings: object = {}, deleted = false) {
  await db().run(
    "INSERT INTO user (id, first_name, role, settings_json, deleted_at, created_at) VALUES (?, ?, 'member', ?, ?, 1)",
    id,
    name,
    JSON.stringify(settings),
    deleted ? 1 : null,
  );
}

async function flight(id: string, over: { manual?: string; origin?: string } = {}) {
  const manual = over.manual != null;
  await db().run(
    `INSERT INTO flight (id, canonical_key, operating_carrier, flight_number, dep_date, origin_iata, dest_iata,
       origin_tz, dest_tz, status, dep_gate_sched, arr_gate_sched, arr_rwy_act, dep_gate_act, tail, icao24,
       manual_owner_id, created_at, updated_at)
     VALUES (?, ?, 'KL', '1521', '2027-01-15', ?, 'BCN', 'Europe/Amsterdam', 'Europe/Madrid', 'arrived',
       ?, ?, ?, ?, 'PH-SECRET', 'abc123', ?, 1, 1)`,
    id,
    manual ? `manual:${id}` : id,
    over.origin ?? "AMS",
    NOW - 4 * 3600,
    NOW - 2 * 3600,
    NOW - 2 * 3600,
    NOW - 4 * 3600,
    over.manual ?? null,
  );
}

async function link(
  userId: string,
  flightId: string,
  role = "traveller",
  extra: Record<string, string | null> = {},
) {
  await db().run(
    `INSERT INTO user_flight (id, user_id, flight_id, role, share_override, seat, cabin, reason, notes, pnr, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)`,
    `uf-${userId}-${flightId}`,
    userId,
    flightId,
    role,
    extra.override ?? null,
    extra.seat ?? null,
    extra.cabin ?? null,
    extra.reason ?? null,
    extra.notes ?? null,
    extra.pnr ?? null,
  );
}

/** `from` lets `to` see their flights, with `to`'s default alert level for `from`. */
const connect = (from: string, to: string, level = "landed", canSee = 1) =>
  db().run(
    "INSERT INTO friend (user_id, friend_user_id, can_see, alert_level, created_at) VALUES (?, ?, ?, ?, 1)",
    from,
    to,
    canSee,
    level,
  );

const override = (receiver: string, flightId: string, friend: string, level: string) =>
  db().run(
    "INSERT INTO friend_flight_alert (user_id, flight_id, friend_user_id, alert_level, created_at) VALUES (?, ?, ?, ?, 1)",
    receiver,
    flightId,
    friend,
    level,
  );

async function device(userId: string) {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ])) as CryptoKeyPair;
  const pub = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  const auth = crypto.getRandomValues(new Uint8Array(16));
  keys.set(userId, { priv: pair.privateKey, pub, auth });
  await db().run(
    "INSERT INTO device (id, user_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?, 1)",
    `d-${userId}`,
    userId,
    `https://push.example/${userId}`,
    b64uEncode(pub),
    b64uEncode(auth),
  );
}

interface LogRow {
  user_id: string;
  kind: string;
  summary: string;
  push_status: string;
  pushed_at: number | null;
  data_json: string;
}

const logOf = (userId: string) =>
  db().all<LogRow>(
    "SELECT user_id, kind, summary, push_status, pushed_at, data_json FROM flight_event WHERE user_id = ? ORDER BY id",
    userId,
  );

let testEnv: Env;

/** One dispatch for flight `id`; returns the pushes it made and clears them. */
async function fire(id: string, changes: Change[], now = NOW) {
  const row = await db().first<FlightRow>("SELECT * FROM flight WHERE id = ?", id);
  if (!row) throw new Error("no flight");
  const out = await dispatchChanges(testEnv, db(), row, changes, now, { mayDefer: false });
  const sent = pushes.splice(0);
  return { out, sent };
}

const titleOf = (p: { payload: string }) =>
  (JSON.parse(p.payload) as { notification: { title: string; body: string; navigate: string } })
    .notification;

describe("friend alerts: fan-out", () => {
  beforeEach(async () => {
    await resetDb();
    pushes.length = 0;
    const vapid = await generateVapidKeys();
    testEnv = {
      ...env,
      VAPID_PUBLIC_KEY: vapid.publicKey,
      VAPID_PRIVATE_KEY: vapid.privateKey,
      ASSETS: { fetch: async () => Response.json(AIRPORTS) } as unknown as Fetcher,
    };
    await user("ada", "Ada");
    await user("dee", "Dee");
    await flight("x");
    await link("ada", "x");
    await device("dee");
    await device("ada");
  });
  afterEach(() => {
    setTestDeps({});
  });

  /** Which kinds Dee is told about at a level, firing each alone. */
  async function told(level: string) {
    await connect("ada", "dee", level);
    const got: string[] = [];
    for (const k of ["delay", "took_off", "landed", "gate"] as const) {
      const { sent } = await fire("x", [ch[k]()]);
      const mine = sent.filter((p) => p.endpoint.endsWith("/dee"));
      expect(mine.length).toBeLessThanOrEqual(1);
      if (mine.length) got.push(k);
    }
    return got;
  }

  it("Landed: one push on landing with the friend's first name, none for a delay", async () => {
    await connect("ada", "dee", "landed");
    const delay = await fire("x", [ch.delay()]);
    expect(delay.sent.filter((p) => p.endpoint.endsWith("/dee"))).toHaveLength(0);
    const landed = await fire("x", [ch.landed()]);
    const mine = landed.sent.filter((p) => p.endpoint.endsWith("/dee"));
    expect(mine).toHaveLength(1);
    const n = titleOf(mine[0] as { payload: string });
    expect(n.title).toBe("Ada: KL 1521");
    expect(n.body).toBe("Landed 15:00 BCN");
    expect(n.navigate).toBe(`${env.APP_ORIGIN}/f/x/from/ada`);
    expect(JSON.parse((mine[0] as { payload: string }).payload).notification.tag).toBe("f-x");
    const log = await logOf("dee");
    expect(log.map((l) => [l.kind, l.summary, l.push_status])).toEqual([
      ["landed", "Landed 15:00 BCN", "sent"],
    ]);
    expect(JSON.parse(log[0]?.data_json ?? "{}")).toEqual({
      kinds: ["landed"],
      friendId: "ada",
      friendName: "Ada",
    });
  });

  it("each level lets through its kinds, and None nothing", async () => {
    expect(await told("none")).toEqual([]);
    await resetAlerts();
    expect(await told("landed")).toEqual(["landed"]);
  });

  it("Basics adds the delay and take-off; Everything adds the gate", async () => {
    expect(await told("basics")).toEqual(["delay", "took_off", "landed"]);
  });

  it("Everything gets the gate too", async () => {
    expect(await told("everything")).toEqual(["delay", "took_off", "landed", "gate"]);
  });

  async function resetAlerts() {
    await db().run("DELETE FROM flight_event");
    await db().run("DELETE FROM friend");
    pushes.length = 0;
  }

  it("a per-flight level beats the friend's default, both ways", async () => {
    await connect("ada", "dee", "landed");
    await override("dee", "x", "ada", "everything");
    expect(
      (await fire("x", [ch.gate()])).sent.filter((p) => p.endpoint.endsWith("/dee")),
    ).toHaveLength(1);
    await db().run("DELETE FROM friend_flight_alert");
    await db().run("UPDATE friend SET alert_level = 'everything'");
    await override("dee", "x", "ada", "landed");
    expect(
      (await fire("x", [ch.delay()])).sent.filter((p) => p.endpoint.endsWith("/dee")),
    ).toHaveLength(0);
    expect(
      (await fire("x", [ch.landed()])).sent.filter((p) => p.endpoint.endsWith("/dee")),
    ).toHaveLength(1);
    await db().run("DELETE FROM friend_flight_alert");
    await override("dee", "x", "ada", "none");
    expect(
      (await fire("x", [ch.landed()])).sent.filter((p) => p.endpoint.endsWith("/dee")),
    ).toHaveLength(0);
  });

  it("nothing for a hidden flight, can_see off, a removed or deleted friend, or a manual flight", async () => {
    const deeGets = async (id = "x") =>
      (await fire(id, [ch.landed()])).sent.filter((p) => p.endpoint.endsWith("/dee")).length;
    // hidden by the traveller
    await connect("ada", "dee");
    await db().run("UPDATE user_flight SET share_override = 'hidden'");
    expect(await deeGets()).toBe(0);
    await db().run("UPDATE user_flight SET share_override = NULL");
    expect(await deeGets()).toBe(1);
    // can_see off
    await db().run("UPDATE friend SET can_see = 0");
    expect(await deeGets()).toBe(0);
    // removed
    await db().run("DELETE FROM friend");
    expect(await deeGets()).toBe(0);
    // the other direction only (Dee lets Ada see their flights; Ada didn't let Dee see hers)
    await connect("dee", "ada");
    expect(await deeGets()).toBe(0);
    await db().run("DELETE FROM friend");
    // deleted traveller, deleted receiver
    await connect("ada", "dee");
    await db().run("UPDATE user SET deleted_at = 5 WHERE id = 'ada'");
    expect(await deeGets()).toBe(0);
    await db().run("UPDATE user SET deleted_at = NULL WHERE id = 'ada'");
    await db().run("UPDATE user SET deleted_at = 5 WHERE id = 'dee'");
    expect(await deeGets()).toBe(0);
    await db().run("UPDATE user SET deleted_at = NULL WHERE id = 'dee'");
    // a follower row of Ada's is not a traveller
    await flight("fol");
    await link("ada", "fol", "follower");
    expect(await deeGets("fol")).toBe(0);
    // a manual flight is private
    await flight("man", { manual: "ada" });
    await link("ada", "man");
    expect(await deeGets("man")).toBe(0);
    expect(await logOf("dee")).toHaveLength(1); // only the one at the start
  });

  it("a friend who follows the flight too gets one alert, by their own switches, no prefix", async () => {
    await connect("ada", "dee", "everything");
    await link("dee", "x", "follower");
    const { sent } = await fire("x", [ch.delay(), ch.gate()]);
    const mine = sent.filter((p) => p.endpoint.endsWith("/dee"));
    expect(mine).toHaveLength(1);
    const n = titleOf(mine[0] as { payload: string });
    expect(n.title).toBe("KL 1521");
    expect(n.navigate).toBe(`${env.APP_ORIGIN}/f/x`);
    const log = await logOf("dee");
    expect(log).toHaveLength(1);
    expect(JSON.parse(log[0]?.data_json ?? "{}")).toEqual({ kinds: ["delay", "gate"] });
    // Their own switches apply: gate (extras) off means no gate in their alert.
    await db().run("DELETE FROM flight_event");
    await db().run(
      "UPDATE user SET settings_json = ? WHERE id = 'dee'",
      JSON.stringify({ alertGroups: { extras: false } }),
    );
    const again = await fire("x", [ch.delay(), ch.gate()]);
    expect(
      titleOf(again.sent.find((p) => p.endpoint.endsWith("/dee")) as { payload: string }).body,
    ).toBe("Delayed, departs 14:35 AMS (+25 min)");
  });

  it("the receiver's own alert switches don't apply to a friend's flight", async () => {
    await db().run(
      "UPDATE user SET settings_json = ? WHERE id = 'dee'",
      JSON.stringify({ alertGroups: { basics: false, arrival: false, extras: false } }),
    );
    await connect("ada", "dee", "landed");
    const { sent } = await fire("x", [ch.landed()]);
    expect(sent.filter((p) => p.endpoint.endsWith("/dee"))).toHaveLength(1);
  });

  it("two friends on one flight make one alert, 'Ada & Bob', at the higher level", async () => {
    await user("bob", "Bob");
    await flight("y");
    await link("bob", "y");
    // Bob is also on x as a second traveller (a shared flight row, two travellers).
    await link("bob", "x");
    await connect("ada", "dee", "landed");
    await connect("bob", "dee", "basics");
    // Delay: only Bob's level lets it through, so the alert is Bob's.
    const delay = await fire("x", [ch.delay()]);
    const d = delay.sent.filter((p) => p.endpoint.endsWith("/dee"));
    expect(d).toHaveLength(1);
    expect(titleOf(d[0] as { payload: string }).title).toBe("Bob: KL 1521");
    // Landed: both, once, alphabetical.
    const landed = await fire("x", [ch.landed()]);
    const l = landed.sent.filter((p) => p.endpoint.endsWith("/dee"));
    expect(l).toHaveLength(1);
    expect(titleOf(l[0] as { payload: string }).title).toBe("Ada & Bob: KL 1521");
    expect(titleOf(l[0] as { payload: string }).navigate).toBe(`${env.APP_ORIGIN}/f/x/from/ada`);
    const log = await logOf("dee");
    expect(log).toHaveLength(2);
    expect(JSON.parse(log[1]?.data_json ?? "{}")).toMatchObject({
      friendName: "Ada & Bob",
      friendId: "ada",
    });
    // A level override for one friend moves only that friend.
    await override("dee", "x", "ada", "everything");
    const gate = await fire("x", [ch.gate()]);
    const g = gate.sent.filter((p) => p.endpoint.endsWith("/dee"));
    expect(g).toHaveLength(1);
    expect(titleOf(g[0] as { payload: string }).title).toBe("Ada: KL 1521");
  });

  it("leaks nothing from the traveller's booking into the push or the log", async () => {
    await db().run(
      `UPDATE user_flight SET seat = '14C', cabin = 'business', reason = 'work', notes = 'Secret note', pnr = 'ZQXJKV'
        WHERE user_id = 'ada'`,
    );
    await db().run("UPDATE user SET email = 'ada@secret.example' WHERE id = 'ada'");
    await connect("ada", "dee", "everything");
    // A landing in a new country would earn Ada a Passport stamp; her friend never hears of it.
    const { sent } = await fire("x", [ch.delay(), ch.took_off(), ch.landed(), ch.gate()]);
    const mine = sent.filter((p) => p.endpoint.endsWith("/dee"));
    expect(mine).toHaveLength(1);
    const log = await logOf("dee");
    const everything = JSON.stringify([mine, log]);
    for (const secret of [
      "14C",
      "business",
      "Secret note",
      "ZQXJKV",
      "PH-SECRET",
      "abc123",
      "ada@secret",
      "stamp",
      "uf-ada",
      "work",
    ]) {
      expect(everything.toLowerCase()).not.toContain(secret.toLowerCase());
    }
    // And Ada's own landing alert is a separate row of hers.
    expect((await logOf("ada")).length).toBe(1);
  });

  it("counts toward the receiver's daily cap, except cancelled and diverted", async () => {
    await connect("ada", "dee", "everything");
    for (let i = 0; i < CONFIG.alerts.maxPushesPerFlightPerDay; i++) {
      await db().run(
        "INSERT INTO flight_event (flight_id, flight_label, user_id, kind, summary, pushed_at, push_status, created_at) VALUES ('x', 'KL', 'dee', 'delay', 's', ?, 'sent', ?)",
        NOW - 100 - i,
        NOW - 100 - i,
      );
    }
    const delay = await fire("x", [ch.delay()]);
    expect(delay.sent.filter((p) => p.endpoint.endsWith("/dee"))).toHaveLength(0);
    const log = await logOf("dee");
    expect(log[log.length - 1]).toMatchObject({ kind: "delay", push_status: "capped" });
    const cancel = await fire("x", [ch.cancelled()]);
    expect(cancel.sent.filter((p) => p.endpoint.endsWith("/dee"))).toHaveLength(1);
    expect(cancel.sent.find((p) => p.endpoint.endsWith("/dee"))?.urgency).toBe("high");
  });

  it("a friend alert is a real alert-log row for the receiver, none for no device", async () => {
    await db().run("DELETE FROM device WHERE user_id = 'dee'");
    await connect("ada", "dee");
    await fire("x", [ch.landed()]);
    expect((await logOf("dee")).map((l) => l.push_status)).toEqual(["no_device"]);
  });
});

describe("friend alerts: quiet hours", () => {
  // 2027-01-15 in Amsterdam is UTC+1. 03:00Z = 04:00 local (quiet); 12:00Z = 13:00 (not).
  const QUIET_AT = Date.parse("2027-01-15T03:00:00Z") / 1000;
  const DAY_AT = Date.parse("2027-01-15T12:00:00Z") / 1000;
  const quiet = (over: object = {}) => ({
    homeAirport: "AMS",
    quietHours: { on: true, from: "23:00", to: "07:00" },
    ...over,
  });

  async function setup(settings: object) {
    await resetDb();
    pushes.length = 0;
    const vapid = await generateVapidKeys();
    testEnv = {
      ...env,
      VAPID_PUBLIC_KEY: vapid.publicKey,
      VAPID_PRIVATE_KEY: vapid.privateKey,
      ASSETS: { fetch: async () => Response.json(AIRPORTS) } as unknown as Fetcher,
    };
    await user("ada", "Ada");
    await user("dee", "Dee", settings);
    await flight("x");
    await link("ada", "x");
    await device("dee");
    await connect("ada", "dee", "everything");
  }
  const deePushes = <T extends { endpoint: string }>(sent: T[]) =>
    sent.filter((p) => p.endpoint.endsWith("/dee"));

  it("drops a delay at night, logs it as quiet with the summary unchanged", async () => {
    await setup(quiet());
    const { sent } = await fire("x", [ch.delay()], QUIET_AT);
    expect(deePushes(sent)).toHaveLength(0);
    const log = await logOf("dee");
    expect(log.map((l) => [l.kind, l.summary, l.push_status, l.pushed_at])).toEqual([
      ["delay", "Delayed, departs 14:35 AMS (+25 min)", "quiet", null],
    ]);
    expect(JSON.parse(log[0]?.data_json ?? "{}")).toMatchObject({ friendName: "Ada" });
  });

  it("drops gate and take-off too, but lets landed, cancelled and diverted through", async () => {
    await setup(quiet());
    for (const k of ["gate", "took_off"] as const) {
      expect(deePushes((await fire("x", [ch[k]()], QUIET_AT)).sent)).toHaveLength(0);
    }
    for (const k of ["landed", "cancelled", "diverted"] as const) {
      expect(deePushes((await fire("x", [ch[k]()], QUIET_AT)).sent)).toHaveLength(1);
    }
    expect((await logOf("dee")).map((l) => l.push_status)).toEqual([
      "quiet",
      "quiet",
      "sent",
      "sent",
      "sent",
    ]);
  });

  it("a landing with a delay in one dispatch pushes the landing and logs the delay as quiet", async () => {
    await setup(quiet());
    const { sent } = await fire("x", [ch.delay(), ch.landed()], QUIET_AT);
    expect(deePushes(sent)).toHaveLength(1);
    expect(titleOf(deePushes(sent)[0] as { payload: string }).body).toBe("Landed 15:00 BCN");
    expect((await logOf("dee")).map((l) => [l.kind, l.push_status])).toEqual([
      ["landed", "sent"],
      ["delay", "quiet"],
    ]);
  });

  it("sends everything by day", async () => {
    await setup(quiet());
    expect(deePushes((await fire("x", [ch.delay()], DAY_AT)).sent)).toHaveLength(1);
  });

  it("the window may cross midnight; the end is out, the start is in", async () => {
    await setup(quiet());
    const at = (iso: string) => Date.parse(iso) / 1000;
    const status = async (iso: string) => {
      await db().run("DELETE FROM flight_event");
      return deePushes((await fire("x", [ch.delay()], at(iso))).sent).length;
    };
    expect(await status("2027-01-15T21:59:00Z")).toBe(1); // 22:59
    expect(await status("2027-01-15T22:00:00Z")).toBe(0); // 23:00
    expect(await status("2027-01-15T23:30:00Z")).toBe(0); // 00:30
    expect(await status("2027-01-16T05:59:00Z")).toBe(0); // 06:59
    expect(await status("2027-01-16T06:00:00Z")).toBe(1); // 07:00
  });

  it("from == to means off", async () => {
    await setup(quiet({ quietHours: { on: true, from: "07:00", to: "07:00" } }));
    expect(deePushes((await fire("x", [ch.delay()], QUIET_AT)).sent)).toHaveLength(1);
  });

  it("off by default", async () => {
    await setup({ homeAirport: "AMS" });
    expect(deePushes((await fire("x", [ch.delay()], QUIET_AT)).sent)).toHaveLength(1);
  });

  it("follows the wall clock on a spring-forward day (Amsterdam, 29 March 2027)", async () => {
    await setup(quiet());
    const at = (iso: string) => Date.parse(iso) / 1000;
    const sentAt = async (iso: string) => {
      await db().run("DELETE FROM flight_event");
      return deePushes((await fire("x", [ch.delay()], at(iso))).sent).length;
    };
    expect(await sentAt("2027-03-29T04:59:00Z")).toBe(0); // 06:59 CEST: still quiet
    expect(await sentAt("2027-03-29T05:00:00Z")).toBe(1); // 07:00 CEST
  });

  it("no home zone known: quiet hours are off", async () => {
    await setup(quiet({ homeAirport: null }));
    expect(deePushes((await fire("x", [ch.delay()], QUIET_AT)).sent)).toHaveLength(1);
  });

  it("an automatic home airport (most departures) gives the zone", async () => {
    await setup(quiet({ homeAirport: null }));
    // Dee's own landed flights (two departures from one airport): the Passport's automatic choice.
    for (const id of ["h1", "h2"]) {
      await flight(id);
      await link("dee", id);
    }
    await db().run(
      "UPDATE flight SET origin_lat = 52.31, origin_lon = 4.76, dest_lat = 41.3, dest_lon = 2.08, distance_km = 1240",
    );
    expect(deePushes((await fire("x", [ch.delay()], QUIET_AT)).sent)).toHaveLength(0);
  });

  it("an unknown pinned airport falls back to the automatic choice (none: off)", async () => {
    await setup(quiet({ homeAirport: "ZZZ" }));
    expect(deePushes((await fire("x", [ch.delay()], QUIET_AT)).sent)).toHaveLength(1);
  });

  it("does not touch alerts about the receiver's own flights", async () => {
    await setup(quiet());
    await flight("mine");
    await link("dee", "mine", "follower");
    const { sent } = await fire("mine", [ch.delay(), ch.gate()], QUIET_AT);
    expect(deePushes(sent)).toHaveLength(1);
    expect((await logOf("dee")).map((l) => l.push_status)).toEqual(["sent"]);
  });
});

describe("friend alerts through the poller", () => {
  let provider: FakeProvider;
  let adsb: FakeAdsb;
  beforeEach(async () => {
    await resetDb();
    pushes.length = 0;
    provider = new FakeProvider();
    adsb = new FakeAdsb();
    setTestDeps({ provider, adsb: adsb.fn });
    const vapid = await generateVapidKeys();
    testEnv = {
      ...env,
      VAPID_PUBLIC_KEY: vapid.publicKey,
      VAPID_PRIVATE_KEY: vapid.privateKey,
    };
  });
  afterEach(() => setTestDeps({}));

  /** Dee (the owner) travels KL 1521; `withFriend` makes Dee their friend, with a device. */
  async function run(withFriend: boolean) {
    provider.state = klState();
    const { client } = await owner();
    const dee = (await client.json<{ id: string }>("/api/me")).body.id;
    const look = await client.json<{ candidates: { id: string }[] }>("/api/flights/lookup", {
      query: "KL1521",
      date: "2026-12-03",
    });
    await client.json("/api/flights", { flightId: look.body.candidates[0]?.id, role: "traveller" });
    if (withFriend) {
      await user("dee", "Dee");
      await device("dee");
      await connect(dee, "dee", "basics");
    }
    const before = provider.calls.length;
    provider.state.times.gateDep.estimated = T0 + 25 * 60;
    provider.state.times.gateArr.estimated = T0 + 5100 + 25 * 60;
    provider.state.times.rwyDep.estimated = T0 + 40 * 60;
    provider.state.times.rwyArr.estimated = T0 + 4500 + 25 * 60;
    const report = await tick(testEnv, db(), { now: T0 - 3 * 3600, provider, adsb: adsb.fn });
    return { report, calls: provider.calls.length - before };
  }

  it("a friend's alert costs no provider call and one push fetch", async () => {
    const alone = await run(false);
    await resetDb();
    pushes.length = 0;
    provider.calls = [];
    const withFriend = await run(true);
    expect(withFriend.calls).toBe(alone.calls);
    expect(withFriend.report.providerCalls).toBe(alone.report.providerCalls);
    expect(withFriend.report.subrequests - alone.report.subrequests).toBe(1); // the one push
    const dee = await logOf("dee");
    expect(dee.map((l) => [l.kind, l.push_status])).toEqual([["delay", "sent"]]);
    expect(dee[0]?.summary).toBe("Delayed, departs 14:45 AMS (+25 min)");
    expect(pushes.map((p) => p.endpoint)).toEqual(["https://push.example/dee"]);
    expect(titleOf(pushes[0] as { payload: string }).title).toBe("Dee: KL 1521");
  });

  it("the recipients come from one query", async () => {
    const { Db } = await import("../src/lib/db.ts");
    const { recipients } = await import("../src/alerts/recipients.ts");
    await user("ada", "Ada");
    await user("dee", "Dee");
    await flight("x");
    await link("ada", "x");
    await connect("ada", "dee");
    const d = new Db(env.DB);
    const rows = await recipients(d, "x", 0);
    expect(d.meter.used).toBe(1);
    expect(rows.map((r) => [r.user_id, r.role, r.friend_id, r.level])).toEqual([
      ["ada", "traveller", null, null],
      ["dee", "friend", "ada", "landed"],
    ]);
  });
});

describe("the alert log API for friend rows", () => {
  it("carries friendId, friendName and friendOpen on friend rows only", async () => {
    await resetDb();
    const { client } = await owner();
    const me = (await client.json<{ id: string }>("/api/me")).body.id;
    await user("ada", "Ada");
    await flight("x");
    await link("ada", "x");
    await connect("ada", me);
    await flight("mine");
    await link(me, "mine", "follower");
    const row = (flightId: string, data: object, status: string) =>
      db().run(
        "INSERT INTO flight_event (flight_id, flight_label, user_id, kind, summary, data_json, push_status, created_at) VALUES (?, 'KL 1521', ?, 'delay', 's', ?, ?, 5)",
        flightId,
        me,
        JSON.stringify(data),
        status,
      );
    await row("mine", { kinds: ["delay"] }, "sent");
    await row("x", { kinds: ["delay"], friendId: "ada", friendName: "Ada" }, "quiet");
    const get = async () =>
      (await client.json<{ alerts: Record<string, unknown>[] }>("/api/alerts")).body.alerts;
    // Newest first: the friend row, then the plain one (which has no friend keys at all).
    let rows = await get();
    expect(rows[1]).not.toHaveProperty("friendId");
    expect(rows[1]).not.toHaveProperty("friendOpen");
    expect(rows[0]).toMatchObject({
      flightId: "x",
      pushStatus: "quiet",
      friendId: "ada",
      friendName: "Ada",
      friendOpen: true,
    });
    // The same rows come with the sync feed.
    const sync = (await client.json<{ alerts: Record<string, unknown>[] }>("/api/sync")).body
      .alerts;
    expect(sync[0]).toMatchObject({ friendId: "ada", friendOpen: true });
    // Hidden, switched off, removed, or too old: shown, not openable.
    await db().run("UPDATE user_flight SET share_override = 'hidden' WHERE user_id = 'ada'");
    expect((await get())[0]).toMatchObject({ friendOpen: false });
    await db().run("UPDATE user_flight SET share_override = NULL WHERE user_id = 'ada'");
    expect((await get())[0]).toMatchObject({ friendOpen: true });
    await db().run("UPDATE flight SET dep_date = '2020-01-01' WHERE id = 'x'");
    expect((await get())[0]).toMatchObject({ friendOpen: false });
    await db().run("UPDATE flight SET dep_date = date('now') WHERE id = 'x'");
    await db().run("UPDATE friend SET can_see = 0");
    expect((await get())[0]).toMatchObject({ friendOpen: false });
    await db().run("DELETE FROM friend");
    rows = await get();
    expect(rows[0]).toMatchObject({ friendId: "ada", friendOpen: false });
  });
});
